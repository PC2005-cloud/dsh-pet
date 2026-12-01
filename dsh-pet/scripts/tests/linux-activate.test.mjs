/**
 * linux-activate 的单测 —— 只测不碰真实 X server / KWin 的部分：请求编码、列表解析、会话判定。
 *
 * 为什么不连真机：这是手写的 X11 线协议与 D-Bus 调用，字段偏移错一格就会把激活消息发成别的
 * 类型；CI 没有桌面会话可跑。真实激活由本机手动验证（见 PR 说明）。
 *
 * 跑法：node --test scripts/tests/linux-activate.test.mjs（npm run test:scripts 会带上）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  activateLinuxBrowser,
  decodeU32List,
  encodeActiveWindowMessage,
  isBrowserComm,
  isKdeSession,
  isWaylandSession,
} = require('../../runtime/electron-helper/linux-activate.js');

test('激活消息：发给根窗口、source=pager、窗口与消息类型正确', () => {
  const root = 0x831;
  const window = 0x1200004;
  const request = encodeActiveWindowMessage(root, window, 0x11f);
  assert.equal(request[0], 25, 'opcode 应为 SendEvent');
  assert.equal(request.readUInt16LE(2), 11, '44 字节 = 11 个 4 字节单元');
  assert.equal(request.readUInt32LE(4), root, '目的地应为根窗口');
  assert.equal(request.readUInt32LE(8), 0x00180000, '事件掩码必须同时选 SubstructureRedirect/Notify');
  const event = request.subarray(12);
  assert.equal(event[0], 33, '事件类型应为 ClientMessage');
  assert.equal(event[1], 32, 'format 应为 32');
  assert.equal(event.readUInt32LE(4), window);
  assert.equal(event.readUInt32LE(8), 0x11f, 'message_type 应为 _NET_ACTIVE_WINDOW');
  assert.equal(event.readUInt32LE(12), 2, 'source indication 必须为 pager，否则 WM 会按焦点窃取拒绝');
  assert.equal(event.readUInt32LE(16), 0, 'timestamp 应为 None');
  assert.equal(event.readUInt32LE(20), 0, '当前活动窗口未知时留 0');
});

test('32 位列表解析：数量在偏移 16、数据从 32 开始', () => {
  const reply = Buffer.alloc(32 + 8);
  reply[0] = 1;
  reply[1] = 32;
  reply.writeUInt32LE(2, 4); // 附加数据 2 个字（8 字节）
  reply.writeUInt32LE(33, 8); // type = WINDOW
  reply.writeUInt32LE(0, 12);
  reply.writeUInt32LE(2, 16); // value_len
  reply.writeUInt32LE(0x1200004, 32);
  reply.writeUInt32LE(0x831, 36);
  assert.deepEqual(decodeU32List(reply), [0x1200004, 0x831]);
});

test('32 位列表解析：格式不是 32 位时返回空表', () => {
  const reply = Buffer.alloc(32);
  reply[0] = 1;
  reply[1] = 8;
  assert.deepEqual(decodeU32List(reply), []);
});

test('32 位列表解析：非 Reply 字节时抛错', () => {
  const reply = Buffer.alloc(32);
  reply[0] = 0;
  assert.throws(() => decodeU32List(reply), /GetProperty rejected/);
});

test('浏览器进程名：常见浏览器的截断名都算，终端与 node 不算', () => {
  for (const comm of [
    'firefox',
    'firefox-bin',
    'chrome',
    'chromium-browse',
    'brave',
    'microsoft-edge',
    'vivaldi',
    'opera',
  ]) {
    assert.equal(isBrowserComm(comm), true, `${comm} 应识别为浏览器`);
  }
  for (const comm of ['konsole', 'node', 'electron', 'python3', '']) {
    assert.equal(isBrowserComm(comm), false, `${comm} 不应识别为浏览器`);
  }
});

test('会话判定：Wayland 与 KDE 各自只认自己的变量', () => {
  assert.equal(isWaylandSession({ XDG_SESSION_TYPE: 'wayland' }), true);
  assert.equal(isWaylandSession({ WAYLAND_DISPLAY: 'wayland-0' }), true);
  assert.equal(isWaylandSession({ XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }), false);
  assert.equal(isKdeSession({ XDG_CURRENT_DESKTOP: 'KDE' }), true);
  assert.equal(isKdeSession({ XDG_CURRENT_DESKTOP: 'plasma' }), true);
  assert.equal(isKdeSession({ XDG_CURRENT_DESKTOP: 'GNOME' }), false);
});

test('非 Linux 平台直接返回 false，不做任何探测', async () => {
  assert.equal(await activateLinuxBrowser({ platform: 'darwin' }), false);
  assert.equal(await activateLinuxBrowser({ platform: 'win32' }), false);
});

test('非 KDE 的 Wayland 直接返回 false（没有可用的激活通道）', async () => {
  const env = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', XDG_CURRENT_DESKTOP: 'GNOME' };
  assert.equal(await activateLinuxBrowser({ platform: 'linux', env }), false);
});

test('X11 且没有 DISPLAY 时返回 false，不抛错', async () => {
  assert.equal(await activateLinuxBrowser({ platform: 'linux', env: {}, display: '' }), false);
});
