'use strict';
/**
 * Linux：把已经在跑的浏览器窗口提到前台，「打开网站」打开新标签之后调用。
 *
 * openExternal 在 Windows/macOS 会把浏览器带到前台，Linux 不会：Wayland 故意不提供跨应用激活
 * 协议，X11 则要自己发 EWMH `_NET_ACTIVE_WINDOW`。这里按会话类型分两条后端——Wayland 走 KDE
 * 私有的 KWin Scripting，其余 Wayland 桌面直接放弃；X11 走 EWMH，所有 WM 通用。
 * 失败一律返回 false：唤不出窗口不影响标签已经打开，不该让调用方处理异常。
 * @module dsh-pet/runtime/electron-helper/linux-activate
 */
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { encodeGetPropertyRequest, internAtom, openClient } = require('./x11-taskbar.js');

/** KWin 脚本的等待上限：它在 KWin 主线程里读脚本，慢时要留余量。 */
const KWIN_TIMEOUT_MS = 3000;
/** 临时脚本的清理延迟（ms）：KWin 在 start() 返回之后才读文件，当场删会让脚本加载失败（实测）。 */
const KWIN_CLEANUP_DELAY_MS = 5000;
/** SendEvent 请求 opcode。 */
const SEND_EVENT = 25;
/** ClientMessage 事件类型编号。 */
const CLIENT_MESSAGE = 33;
/** 发给根窗口的事件掩码：SubstructureRedirectMask | SubstructureNotifyMask。 */
const SUBSTRUCTURE_MASK = 0x00180000;
/** `_NET_ACTIVE_WINDOW` 的 source indication：2 = pager，WM 不做焦点窃取拦截。 */
const SOURCE_PAGER = 2;
/** 每个 X11 应答的固定头长度（字节）。 */
const REPLY_HEADER_BYTES = 32;
/** GetProperty 的 ANY 类型：不限定返回数据的原子类型。 */
const ANY_PROPERTY_TYPE = 0;
/** 根窗口上的客户端列表属性（EWMH）。 */
const CLIENT_LIST_ATOM = '_NET_CLIENT_LIST';
/** 请求激活窗口的 EWMH 消息名。 */
const ACTIVE_WINDOW_ATOM = '_NET_ACTIVE_WINDOW';
/** 窗口所属进程 pid 的属性名（EWMH）。 */
const WM_PID_ATOM = '_NET_WM_PID';
/** 固定脚本名：每次先卸载再加载，KWin 里始终只留一份。 */
const KWIN_PLUGIN_NAME = 'dsh-pet-activate';

/**
 * 浏览器主进程的 comm 前缀。
 * `/proc/<pid>/comm` 最多 15 字节，长名会被截断（chromium-browser → chromium-browse），
 * 所以用前缀匹配而不是精确集合。
 */
const BROWSER_COMM_PATTERN = /^(?:firefox|chrome|chromium|brave|microsoft-edge|vivaldi|opera)/;

/**
 * KWin 脚本：把第一个浏览器窗口设为活动窗口。
 * 变量与函数保持 ES5 写法：KWin 的脚本引擎比 Node 保守，不保证支持箭头函数与 let。
 */
const KWIN_SCRIPT = `(function () {
  var wins = [];
  try { wins = workspace.windowList(); } catch (error) { wins = []; }
  for (var index = 0; index < wins.length; index += 1) {
    var win = wins[index];
    var name = ((win.resourceClass || '') + ' ' + (win.resourceName || '') + ' ' + (win.desktopFileName || '')).toLowerCase();
    if (/firefox|chrome|chromium|brave|microsoft-edge|vivaldi|opera/.test(name)) {
      workspace.activeWindow = win;
      return;
    }
  }
})();
`;

/** 进程 comm 是否像浏览器主进程。 */
function isBrowserComm(comm) {
  return BROWSER_COMM_PATTERN.test(comm);
}

/** X11 会话判定：合成器会设置其中一个变量。 */
function isWaylandSession(env) {
  return env.XDG_SESSION_TYPE === 'wayland' || Boolean(env.WAYLAND_DISPLAY);
}

/** KDE 判定：`XDG_CURRENT_DESKTOP` 在 Plasma 上是 `KDE`，远程会话则靠 `KDE_FULL_SESSION`。 */
function isKdeSession(env) {
  return /kde|plasma/i.test(env.XDG_CURRENT_DESKTOP || '') || Boolean(env.KDE_FULL_SESSION);
}

/**
 * 解析 GetProperty 应答里的 32 位列表。
 *
 * 布局：reply(1) / format(1) / sequence(2) / length(4) → 通用头；type(4)、bytes_after(4)、
 * value_len(4) 之后数据从 32 开始。窗口列表是 WINDOW、pid 是 CARDINAL，这里不校验类型。
 * @param reply - 完整应答缓冲区。
 * @returns 数值列表；格式不是 32 位时为空数组。
 */
function decodeU32List(reply) {
  if (reply[0] !== 1) throw new Error('X11 GetProperty rejected');
  if (reply[1] !== 32) return [];
  const count = reply.readUInt32LE(16);
  const values = [];
  for (let index = 0; index < count; index += 1) values.push(reply.readUInt32LE(REPLY_HEADER_BYTES + index * 4));
  return values;
}

/** 读一个 32 位属性；应答长度依赖通用头里的 length，先等 32 字节再补数据。 */
function getU32List(client, windowId, propertyAtom) {
  return client
    .request(encodeGetPropertyRequest(windowId, propertyAtom, ANY_PROPERTY_TYPE), (buffered) => {
      if (buffered.length < 8) return REPLY_HEADER_BYTES;
      return REPLY_HEADER_BYTES + buffered.readUInt32LE(4) * 4;
    })
    .then(decodeU32List);
}

/**
 * 编码 `_NET_ACTIVE_WINDOW` ClientMessage。
 *
 * @param rootId - 根窗口 id（消息目的地）。
 * @param windowId - 要激活的窗口 id。
 * @param activeAtom - `_NET_ACTIVE_WINDOW` 的原子 id。
 * @returns 44 字节 SendEvent 请求。
 */
function encodeActiveWindowMessage(rootId, windowId, activeAtom) {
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
  event.writeUInt32LE(activeAtom, 8);
  event.writeUInt32LE(SOURCE_PAGER, 12);
  event.writeUInt32LE(0, 16); // timestamp：None，由 WM 按当前时间处理
  event.writeUInt32LE(0, 20); // 当前活动窗口：未知，交给 WM 自行判断
  return request;
}

/** 读进程 comm；进程已退出或权限不足时返回空串，调用方按不匹配处理。 */
async function readProcessComm(pid) {
  try {
    return (await fs.promises.readFile(`/proc/${pid}/comm`, 'utf8')).trim();
  } catch {
    return '';
  }
}

/**
 * X11 后端：按 `_NET_CLIENT_LIST` 找浏览器窗口并请求激活。
 *
 * @param display - 形如 `:0` 的 X display。
 * @returns 找到浏览器并发出激活消息时为 true。
 */
async function activateX11(display) {
  const client = await openClient(display);
  try {
    const [clientListAtom, activeAtom, pidAtom] = await Promise.all([
      internAtom(client, CLIENT_LIST_ATOM),
      internAtom(client, ACTIVE_WINDOW_ATOM),
      internAtom(client, WM_PID_ATOM),
    ]);
    const windows = await getU32List(client, client.root, clientListAtom);
    for (const windowId of windows) {
      const pids = await getU32List(client, windowId, pidAtom);
      if (!pids.length) continue;
      const comm = await readProcessComm(pids[0]);
      if (!isBrowserComm(comm)) continue;
      await client.write(encodeActiveWindowMessage(client.root, windowId, activeAtom));
      return true;
    }
    return false;
  } finally {
    client.close();
  }
}

/** 跑一个外部命令；超时或非零退出都 reject。参数按数组传，不经 shell。 */
function execFileAsync(command, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

/**
 * 各 D-Bus 客户端调用 Scripting 方法的参数形状。
 * 优先 gdbus（glib2 普遍自带），其次 busctl（systemd 系统），最后 dbus-send。
 */
function dbusAttempts(method, args) {
  const signature = method === 'start' ? '' : method === 'unloadScript' ? 's' : 'ss';
  return [
    [
      'gdbus',
      [
        'call',
        '--session',
        '--dest',
        'org.kde.KWin',
        '--object-path',
        '/Scripting',
        '--method',
        `org.kde.kwin.Scripting.${method}`,
        ...args,
      ],
    ],
    [
      'busctl',
      [
        '--user',
        'call',
        'org.kde.KWin',
        '/Scripting',
        'org.kde.kwin.Scripting',
        method,
        ...(signature ? [signature, ...args] : []),
      ],
    ],
    [
      'dbus-send',
      [
        '--session',
        '--dest=org.kde.KWin',
        '--type=method_call',
        '/Scripting',
        `org.kde.kwin.Scripting.${method}`,
        ...args.map((arg) => `string:${arg}`),
      ],
    ],
  ];
}

/** 依次尝试本机可用的 D-Bus 客户端；有任何一次调用成功即为 true。 */
async function callKwin(method, args) {
  for (const [command, argv] of dbusAttempts(method, args)) {
    try {
      await execFileAsync(command, argv, KWIN_TIMEOUT_MS);
      return true;
    } catch {
      /* 这个客户端不在、或这次调用失败：换下一个 */
    }
  }
  return false;
}

/**
 * Wayland/KDE 后端：写一份一次性 KWin 脚本，交给 KWin 执行窗口激活。
 *
 * 先卸载同名脚本再加载：KWin 会常驻已加载的脚本，不卸载就会越点越多。
 * @returns 脚本加载并启动成功时为 true。
 */
async function activateKwin() {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dsh-pet-activate-'));
  const scriptPath = path.join(dir, `${KWIN_PLUGIN_NAME}.js`);
  await fs.promises.writeFile(scriptPath, KWIN_SCRIPT, 'utf8');
  try {
    await callKwin('unloadScript', [KWIN_PLUGIN_NAME]);
    if (!(await callKwin('loadScript', [scriptPath, KWIN_PLUGIN_NAME]))) return false;
    return await callKwin('start', []);
  } finally {
    // KWin 在 start() 返回之后才真正读取脚本文件：当场删除会让它读不到（实测）。留几秒再清。
    const cleanup = setTimeout(() => {
      void fs.promises.rm(dir, { recursive: true, force: true });
    }, KWIN_CLEANUP_DELAY_MS);
    cleanup.unref?.();
  }
}

/**
 * Linux 下把已有浏览器窗口提到前台。
 *
 * @param options.platform - 仅测试注入；缺省取 `process.platform`。
 * @param options.env - 仅测试注入；缺省取 `process.env`。
 * @param options.display - X display；缺省取 `DISPLAY`。
 * @returns 成功发出激活动作时为 true；非 Linux、非 KDE 的 Wayland、X11 找不到浏览器或任何失败均为 false。
 */
async function activateLinuxBrowser(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== 'linux') return false;
  const env = options.env || process.env;
  const display = options.display !== undefined ? options.display : env.DISPLAY || '';
  try {
    if (isWaylandSession(env)) {
      // Wayland 没有跨应用激活协议：只有 KDE 的 KWin 能替我们做，其余桌面直接放弃
      return isKdeSession(env) ? await activateKwin() : false;
    }
    if (!display) return false;
    return await activateX11(display);
  } catch {
    // 连不上 X/KWin、临时文件写不进去：都和「标签已打开」无关，静默降级
    return false;
  }
}

module.exports = {
  activateLinuxBrowser,
  decodeU32List,
  encodeActiveWindowMessage,
  isBrowserComm,
  isKdeSession,
  isWaylandSession,
};
