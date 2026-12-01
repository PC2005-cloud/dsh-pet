/**
 * x11-pointer 的单测 —— 只测不碰 X server 的部分：setup 应答解析，以及连不上时的超时。
 *
 * 为什么值得单测：这段是**手写的 X11 线协议**，偏移错一格就会把根窗口认成一个随机数，
 * 而真机 CI 没有 X11 可跑。这里用合成缓冲区把两种布局钉住：
 *   ① 标准布局（vendor 紧跟在 16 字节定长头之后）；
 *   ② 实测遇到的「多 16 字节前缀」布局（个别服务器，见 x11-pointer.js 的 parseRoot 注释）。
 * 超时用替身 socket 测：X 侧不回应时必须失败，不能把轮询永久挂住。
 *
 * 跑法：node --test scripts/tests/x11-pointer.test.mjs（npm run test:ui 会带上）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { EventEmitter } = require('node:events');
const net = require('node:net');
const x11 = require('../../runtime/electron-helper/x11-pointer.js');
const { createLinuxPointer, parseRoot, buildQueryExtensionReq, buildShapeInputReq } = x11;

/** 替身 socket：永不 connect、永不 data；setTimeout 到点发 'timeout'，与 node:net 的行为一致 */
function neverConnectingSocket() {
  const socket = new EventEmitter();
  let timer = null;
  socket.setTimeout = (ms, callback) => {
    if (timer) clearTimeout(timer);
    timer = ms > 0 ? setTimeout(() => (callback ? callback() : socket.emit('timeout')), ms) : null;
  };
  socket.destroy = () => {
    if (timer) clearTimeout(timer);
  };
  return socket;
}

/** 合成一个 setup 应答体：定长头 + vendor + formats + 第一块屏幕（只保证 root 字段可读） */
function setupBody({ vendor = 'The X.Org Foundation', formats = 1, root = 0x831 } = {}) {
  const pad = (n) => (4 - (n % 4)) % 4;
  const head = Buffer.alloc(16);
  const vendorBuf = Buffer.from(vendor, 'latin1');
  head.writeUInt16LE(vendorBuf.length, 0); // vendor length
  head.writeUInt16LE(0xffff, 2); // max request length
  head[4] = 1; // number of screens
  head[5] = formats; // number of formats
  head[6] = 0; // image byte order
  head[7] = 0; // bitmap bit order
  head[8] = 32; // scanline unit
  head[9] = 32; // scanline pad
  head[10] = 8; // min keycode
  head[11] = 255; // max keycode

  const formatBuf = Buffer.alloc(formats * 8);
  const screen = Buffer.alloc(48);
  screen.writeUInt32LE(root, 0); // 根窗口：parseRoot 只读这个字段
  return Buffer.concat([head, vendorBuf, Buffer.alloc(pad(vendorBuf.length)), formatBuf, screen]);
}

/** 可编程假 X11 socket：依序回 setup 应答与 SHAPE 扩展应答，并记录写入报文 */
function scriptedX11Socket(shapeMajor = 129) {
  const s = Object.assign(new EventEmitter(), { writes: [], setTimeout: () => {}, destroy: () => {} });
  s.off = s.removeListener.bind(s);
  s.write = (buf) => {
    const idx = s.writes.push(Buffer.from(buf));
    if (idx === 1) {
      const body = setupBody({ root: 0x23f });
      const head = Buffer.of(1, 0, 11, 0, 0, 0, (body.length / 4) & 0xff, (body.length / 4) >> 8);
      setImmediate(() => s.emit('data', Buffer.concat([head, body])));
    } else if (idx === 2) {
      const ext = Buffer.alloc(32);
      ext.set([1, 0, 0, 0, 0, 0, 0, 0, Number(shapeMajor > 0), shapeMajor]);
      setImmediate(() => s.emit('data', ext));
    }
    return true;
  };
  setImmediate(() => s.emit('connect'));
  return s;
}

test('标准布局：从第一块屏幕读出根窗口', () => {
  assert.equal(parseRoot(setupBody({ root: 0x831 })), 0x831);
  assert.equal(parseRoot(setupBody({ root: 0x400, formats: 4 })), 0x400);
});

test('多 16 字节前缀的布局也能认出来（实测个别服务器）', () => {
  const body = Buffer.concat([Buffer.alloc(16, 0x5a), setupBody({ root: 0x6d0 })]);
  assert.equal(parseRoot(body), 0x6d0);
});

test('认不出根窗口时显式抛错，不返回垃圾值', () => {
  assert.throws(() => parseRoot(Buffer.alloc(64)), /cannot locate root window/);
});

test('XShape 报文与连接状态机：字节对齐、单飞收敛、过滤异步 Error、重连重放、无 SHAPE 回退', async () => {
  const qext = buildQueryExtensionReq('SHAPE');
  assert.deepEqual([qext.length, qext[0], qext.readUInt16LE(2), qext.readUInt16LE(4)], [16, 98, 4, 5]);
  assert.equal(qext.subarray(8, 13).toString('latin1'), 'SHAPE');
  const r1 = [{ x: 375, y: 368, width: 174, height: 207 }];
  const shape = buildShapeInputReq(129, 0x400004, r1);
  assert.deepEqual([shape.length, shape[0], shape[1], shape[4], shape[5]], [24, 129, 1, 0, 2]);
  assert.deepEqual([shape.readUInt32LE(8), shape.readInt16LE(16), shape.readUInt16LE(20)], [0x400004, 375, 174]);

  const [realConnect, sockets] = [net.connect, []];
  let major = 129;
  net.connect = () => (sockets.push(scriptedX11Socket(major)), sockets.at(-1));
  const [ptr, noShape] = [
    createLinuxPointer({ display: ':1', intervalMs: 5000 }),
    createLinuxPointer({ display: ':1' }),
  ];
  try {
    const res = await Promise.all([
      ptr.setInputShape(0x400004, [{ x: 0, y: 0, width: 99, height: 99 }]),
      ptr.setInputShape(0x400004, r1),
    ]);
    assert.deepEqual([res, sockets.length, sockets[0].writes[2].readInt16LE(16)], [[true, true], 1, 375]);

    sockets[0].emit('data', Buffer.alloc(32, 0)); // 异步 Error 包不得冲歪后续 QueryPointer
    ptr.start();
    await new Promise((r) => setTimeout(r, 20));
    const qp = Buffer.alloc(32);
    qp[0] = 1;
    qp.writeInt16LE(612, 16);
    qp.writeInt16LE(488, 18);
    sockets[0].emit('data', qp);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(ptr.get(), { x: 612, y: 488 });

    sockets[0].emit('close');
    assert.equal(await ptr.setInputShape(0x400004, [{ x: 400, y: 200, width: 174, height: 207 }]), true);
    assert.equal(sockets[1].writes[2].readInt16LE(16), 400);
    major = 0;
    assert.equal(await noShape.setInputShape(0x400004, r1), false);
  } finally {
    ptr.stop();
    noShape.stop();
    net.connect = realConnect;
  }
});

test('X 侧不回应连接 → 限时失败，不把轮询挂住', async () => {
  const realConnect = net.connect;
  net.connect = () => neverConnectingSocket();
  try {
    const started = Date.now();
    // 兜底：正常实现 500ms×2 就失败；3s 还没落地说明超时逻辑没生效（旧版会永远挂着）
    const watchdog = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('连接没有限时失败（超时逻辑失效）')), 3000).unref?.();
    });
    await Promise.race([
      assert.rejects(createLinuxPointer({ display: ':0' }).probe(), /X11 connect timeout/),
      watchdog,
    ]);
    assert.ok(Date.now() - started < 3000);
  } finally {
    net.connect = realConnect;
  }
});

/** 能完成握手的最小替身 socket：收到 setup 后回一条合法应答，并记录 unref 调用。 */
function fakeX11Socket() {
  const socket = new EventEmitter();
  socket.unrefCalls = 0;
  socket.setTimeout = () => {};
  // 握手应答：Reply 头（长度字段在偏移 6）+ 合成 setup 体
  const reply = Buffer.concat([Buffer.alloc(8), setupBody({ root: 0x831 })]);
  reply[0] = 1;
  reply.writeUInt16LE((reply.length - 8) / 4, 6);
  let handshakeReplied = false;
  socket.write = (chunk, callback) => {
    // 第一帧是握手 setup；后续 QueryPointer 不需要应答（本用例只关心连接是否 unref）
    if (!handshakeReplied) {
      handshakeReplied = true;
      queueMicrotask(() => socket.emit('data', reply));
    }
    (typeof chunk === 'function' ? chunk : callback)?.();
    return true;
  };
  socket.unref = () => {
    socket.unrefCalls += 1;
  };
  socket.destroy = () => socket.emit('close');
  queueMicrotask(() => socket.emit('connect'));
  return socket;
}

test('轮询连接不得钉住事件循环：握手成功后立即 unref', async () => {
  const realConnect = net.connect;
  const socket = fakeX11Socket();
  net.connect = () => socket;
  try {
    const pointer = createLinuxPointer({ display: ':0' });
    pointer.start();
    await new Promise((resolve) => setTimeout(resolve, 30));
    // 旧实现没有 unref：测试 import main.js 时这条连接让测试文件进程永不退出
    assert.ok(socket.unrefCalls >= 1, 'X11 连接必须 unref，否则事件循环会被一直钉住');
    pointer.stop();
  } finally {
    net.connect = realConnect;
  }
});
