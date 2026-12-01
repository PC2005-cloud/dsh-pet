'use strict';
/**
 * Linux/X11：把棋宠窗口从窗口管理器的任务栏里摘掉（KWin 实测只认映射后的 EWMH 消息）。
 *
 * Electron 的 skipTaskbar 只在 Windows/macOS 生效，Linux 上必须自己走 X11 协议。两步缺一不可：
 * 映射前改 `_NET_WM_STATE` 属性（初始状态），映射后向根窗口发 `_NET_WM_STATE` ClientMessage（ADD）——
 * 只改属性的话 KWin 会按内部状态把它重写掉（实测），任务栏图标照旧。失败一律静默降级：摘不掉图标
 * 不值得让桌宠窗口起不来。连接与认证复用 x11-pointer.js，不引入原生模块与外部命令。
 * @module dsh-pet/runtime/electron-helper/x11-taskbar
 */
const { handshake } = require('./x11-pointer.js');

/** InternAtom 请求 opcode。 */
const INTERN_ATOM = 16;
/** ChangeProperty 请求 opcode。 */
const CHANGE_PROPERTY = 18;
/** GetProperty 请求 opcode。 */
const GET_PROPERTY = 20;
/** SendEvent 请求 opcode。 */
const SEND_EVENT = 25;
/** ATOM 属性类型编号。 */
const ATOM_TYPE = 4;
/** ChangeProperty 的 PropModeReplace。 */
const PROPERTY_REPLACE = 0;
/** _NET_WM_STATE 的 ADD 动作（EWMH 0 = remove，1 = add，2 = toggle）。 */
const STATE_ADD = 1;
/** ClientMessage 的 source indication：1 = 普通应用（0 legacy，2 pager）。 */
const SOURCE_NORMAL = 1;
/** ClientMessage 事件类型编号。 */
const CLIENT_MESSAGE = 33;
/** 发给根窗口的事件掩码：SubstructureRedirectMask | SubstructureNotifyMask。 */
const SUBSTRUCTURE_MASK = 0x00180000;
/** 每个 X11 应答的固定头长度（字节）。 */
const REPLY_HEADER_BYTES = 32;
/** 单次请求等待应答的上限；X 服务器就在本机，正常毫秒级。 */
const REQUEST_TIMEOUT_MS = 1000;

/** 窗口状态属性名（EWMH）。 */
const STATE_ATOM_NAME = '_NET_WM_STATE';
/** 「不进任务栏」状态的原子名。 */
const SKIP_TASKBAR_ATOM_NAME = '_NET_WM_STATE_SKIP_TASKBAR';

/** 4 字节对齐后的长度。 */
function paddedLength(bytes) {
  return (bytes + 3) & ~3;
}

/** 编码 InternAtom：只建原子，不查已有（only_if_exists = 0）。 */
function encodeInternAtomRequest(name) {
  const nameBytes = Buffer.from(name, 'latin1');
  const request = Buffer.alloc(8 + paddedLength(nameBytes.length));
  request[0] = INTERN_ATOM;
  request[1] = 0;
  request.writeUInt16LE(request.length / 4, 2);
  request.writeUInt16LE(nameBytes.length, 4);
  nameBytes.copy(request, 8);
  return request;
}

/** 编码 GetProperty：读 32 位列表，长度交给服务器按剩余空间填。 */
function encodeGetPropertyRequest(windowId, propertyAtom, type = ATOM_TYPE) {
  const request = Buffer.alloc(24);
  request[0] = GET_PROPERTY;
  request[1] = 0;
  request.writeUInt16LE(6, 2);
  request.writeUInt32LE(windowId, 4);
  request.writeUInt32LE(propertyAtom, 8);
  request.writeUInt32LE(type, 12);
  request.writeUInt32LE(0, 16);
  request.writeUInt32LE(0xffff, 20);
  return request;
}

/** 编码 ChangeProperty：整表替换原子列表（调用方负责先把旧值合并进来）。 */
function encodeChangePropertyRequest(windowId, propertyAtom, atoms) {
  const dataBytes = atoms.length * 4;
  const request = Buffer.alloc(24 + paddedLength(dataBytes));
  request[0] = CHANGE_PROPERTY;
  request[1] = PROPERTY_REPLACE;
  request.writeUInt16LE(6 + paddedLength(dataBytes) / 4, 2);
  request.writeUInt32LE(windowId, 4);
  request.writeUInt32LE(propertyAtom, 8);
  request.writeUInt32LE(ATOM_TYPE, 12);
  request.writeUInt32LE(32, 16);
  request.writeUInt32LE(atoms.length, 20);
  atoms.forEach((atom, index) => request.writeUInt32LE(atom, 24 + index * 4));
  return request;
}

/** 编码 _NET_WM_STATE ClientMessage（ADD SKIP_TASKBAR），发给根窗口由 WM 处理。 */
function encodeSkipTaskbarClientMessage(rootId, windowId, stateAtom, skipAtom) {
  const request = Buffer.alloc(44);
  request[0] = SEND_EVENT;
  request[1] = 0;
  request.writeUInt16LE(11, 2);
  request.writeUInt32LE(rootId, 4);
  request.writeUInt32LE(SUBSTRUCTURE_MASK, 8);
  const event = request.subarray(12);
  event[0] = CLIENT_MESSAGE;
  event[1] = 32;
  event.writeUInt32LE(windowId, 4);
  event.writeUInt32LE(stateAtom, 8);
  event.writeUInt32LE(STATE_ADD, 12);
  event.writeUInt32LE(skipAtom, 16);
  event.writeUInt32LE(0, 20);
  event.writeUInt32LE(SOURCE_NORMAL, 24);
  event.writeUInt32LE(0, 28);
  return request;
}

/**
 * 把 SKIP_TASKBAR 合并进现有状态列表。
 *
 * @param atoms - 现有 _NET_WM_STATE 原子 id 列表。
 * @param skipAtom - SKIP_TASKBAR 的原子 id。
 * @returns 保持原顺序、追加去重后的新列表；已存在时不重复追加。
 */
function mergeSkipAtom(atoms, skipAtom) {
  return atoms.includes(skipAtom) ? atoms.slice() : [...atoms, skipAtom];
}

/** 打开一条按顺序收发应答的 X11 连接。 */
function openClient(display) {
  return handshake(display).then(({ socket, root }) => {
    let buffered = Buffer.alloc(0);
    const waiters = [];
    let closed = false;

    /** 连接作废：所有等待者一起失败，绝不让调用方永久挂住。 */
    const fail = (error) => {
      if (closed) return;
      closed = true;
      for (const waiter of waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(error);
      }
      socket.destroy();
    };

    /** 按队首等待者声明的长度切应答；长度依赖应答头时由 need() 二次判定。 */
    const pump = () => {
      while (waiters.length > 0) {
        const waiter = waiters[0];
        const need = waiter.need(buffered);
        if (need === null || buffered.length < need) return;
        const reply = buffered.subarray(0, need);
        buffered = buffered.subarray(need);
        waiters.shift();
        clearTimeout(waiter.timer);
        waiter.resolve(reply);
      }
    };

    socket.on('data', (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      pump();
    });
    socket.on('error', fail);

    return {
      root,
      /** 发有应答的请求；need() 由调用方按协议给出。 */
      request(requestBytes, need) {
        return new Promise((resolve, reject) => {
          if (closed) {
            reject(new Error('X11 connection closed'));
            return;
          }
          const waiter = { need, resolve, reject, timer: null };
          waiter.timer = setTimeout(() => {
            fail(new Error('X11 request timeout'));
          }, REQUEST_TIMEOUT_MS);
          waiter.timer.unref?.();
          waiters.push(waiter);
          socket.write(requestBytes);
        });
      },
      /** 发无应答的请求；写完（进入内核缓冲）即返回。 */
      write(requestBytes) {
        return new Promise((resolve, reject) => {
          if (closed) {
            reject(new Error('X11 connection closed'));
            return;
          }
          socket.write(requestBytes, (error) => (error ? reject(error) : resolve()));
        });
      },
      close() {
        if (closed) return;
        closed = true;
        socket.destroy();
      },
    };
  });
}

/** InternAtom 应答：原子 id 在偏移 8。 */
function internAtom(client, name) {
  return client
    .request(encodeInternAtomRequest(name), () => REPLY_HEADER_BYTES)
    .then((reply) => {
      if (reply[0] !== 1) throw new Error('X11 InternAtom rejected');
      return reply.readUInt32LE(8);
    });
}

/**
 * 解析 GetProperty 应答里的原子列表。
 *
 * 应答布局：reply(1) / format(1) / sequence(2) / length(4) → 通用头；其后才是
 * type(4)、bytes_after(4)、value_len(4)，数据从 32 开始。把 type 当成偏移 4 会永远读成空表。
 * @param reply - 完整应答缓冲区。
 * @returns ATOM 列表；属性不存在或类型不符时为空数组。
 */
function decodePropertyAtoms(reply) {
  if (reply[0] !== 1) throw new Error('X11 GetProperty rejected');
  if (reply[1] !== 32 || reply.readUInt32LE(8) !== ATOM_TYPE) return [];
  const count = reply.readUInt32LE(16);
  const atoms = [];
  for (let index = 0; index < count; index += 1) atoms.push(reply.readUInt32LE(REPLY_HEADER_BYTES + index * 4));
  return atoms;
}

/** GetProperty 应答：先等 32 字节头，再按通用头里的 length 等数据。 */
function getPropertyAtoms(client, windowId, propertyAtom) {
  return client
    .request(encodeGetPropertyRequest(windowId, propertyAtom), (buffered) => {
      if (buffered.length < 8) return REPLY_HEADER_BYTES;
      return REPLY_HEADER_BYTES + buffered.readUInt32LE(4) * 4;
    })
    .then(decodePropertyAtoms);
}

/**
 * 让一个 X11 窗口不进任务栏。
 *
 * @param options.xid - 原生窗口句柄里的 X11 XID。
 * @param options.display - X display；缺省取 `DISPLAY`，没有则不做事。
 * @returns 两步都发出时为 true；无 DISPLAY、XID 非法或任何一步失败时为 false（不抛错）。
 */
async function applySkipTaskbar(options = {}) {
  const windowId = Number(options.xid);
  if (!Number.isInteger(windowId) || windowId <= 0) return false;
  const display = options.display !== undefined ? options.display : process.env.DISPLAY || ':0';
  if (!display) return false;

  let client = null;
  try {
    client = await openClient(display);
    const stateAtom = await internAtom(client, STATE_ATOM_NAME);
    const skipAtom = await internAtom(client, SKIP_TASKBAR_ATOM_NAME);
    const existing = await getPropertyAtoms(client, windowId, stateAtom);
    await client.write(encodeChangePropertyRequest(windowId, stateAtom, mergeSkipAtom(existing, skipAtom)));
    await client.write(encodeSkipTaskbarClientMessage(client.root, windowId, stateAtom, skipAtom));
    return true;
  } catch {
    return false;
  } finally {
    client?.close();
  }
}

module.exports = {
  applySkipTaskbar,
  decodePropertyAtoms,
  encodeChangePropertyRequest,
  encodeGetPropertyRequest,
  encodeInternAtomRequest,
  encodeSkipTaskbarClientMessage,
  internAtom,
  mergeSkipAtom,
  openClient,
};
