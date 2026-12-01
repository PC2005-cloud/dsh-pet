/**
 * x11-taskbar 的单测 —— 只测不碰真实 X server 的部分：请求编码、状态合并、失败静默。
 *
 * 为什么值得单测：这是**手写的 X11 线协议**，字段偏移错一格就会把 SKIP_TASKBAR 写成别的原子，
 * 或者 EventMask 发错让 KWin 完全收不到消息；真机 CI 没有 X11 可跑，只能用合成缓冲区钉住字节布局。
 *
 * 跑法：node --test scripts/tests/x11-taskbar.test.mjs（npm run test:scripts 会带上）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  applySkipTaskbar,
  decodePropertyAtoms,
  encodeChangePropertyRequest,
  encodeGetPropertyRequest,
  encodeInternAtomRequest,
  encodeSkipTaskbarClientMessage,
  mergeSkipAtom,
} = require('../../runtime/electron-helper/x11-taskbar.js');

test('状态合并：追加 SKIP_TASKBAR 且保持原顺序', () => {
  assert.deepEqual(mergeSkipAtom([0x1, 0x2], 0x3), [0x1, 0x2, 0x3]);
});

test('状态合并：已存在时不重复追加，且不改写入参', () => {
  const atoms = [0x1, 0x3, 0x2];
  assert.deepEqual(mergeSkipAtom(atoms, 0x3), [0x1, 0x3, 0x2]);
  assert.deepEqual(atoms, [0x1, 0x3, 0x2]);
});

test('InternAtom 请求：opcode、名称长度与 4 字节对齐', () => {
  const request = encodeInternAtomRequest('_NET_WM_STATE');
  assert.equal(request[0], 16, 'opcode 应为 InternAtom');
  assert.equal(request.readUInt16LE(2), 6, '13 字节名称对齐后 24 字节 = 6 个 4 字节单元');
  assert.equal(request.readUInt16LE(4), 13, '名称长度应为 13');
  assert.equal(request.subarray(8, 21).toString('latin1'), '_NET_WM_STATE');
});

test('GetProperty 请求：读取 _NET_WM_STATE 的 ATOM 列表', () => {
  const request = encodeGetPropertyRequest(0x1200004, 0x118);
  assert.equal(request[0], 20, 'opcode 应为 GetProperty');
  assert.equal(request.readUInt16LE(2), 6);
  assert.equal(request.readUInt32LE(4), 0x1200004);
  assert.equal(request.readUInt32LE(8), 0x118);
  assert.equal(request.readUInt32LE(12), 4, '类型必须是 ATOM');
});

test('ChangeProperty 请求：格式 32、整表替换、数据长度正确', () => {
  const request = encodeChangePropertyRequest(0x1200004, 0x118, [0x119, 0x11a]);
  assert.equal(request[0], 18, 'opcode 应为 ChangeProperty');
  assert.equal(request[1], 0, 'PropMode 应为 Replace');
  assert.equal(request.readUInt16LE(2), 8, '24 字节头 + 8 字节数据 = 8 个 4 字节单元');
  assert.equal(request.readUInt32LE(4), 0x1200004);
  assert.equal(request.readUInt32LE(8), 0x118);
  assert.equal(request.readUInt32LE(12), 4, '类型必须是 ATOM');
  assert.equal(request.readUInt32LE(16), 32, 'format 必须是 32');
  assert.equal(request.readUInt32LE(20), 2, '数据长度应为 2 个原子');
  assert.equal(request.readUInt32LE(24), 0x119);
  assert.equal(request.readUInt32LE(28), 0x11a);
});

test('ClientMessage：发给根窗口、ADD SKIP_TASKBAR、source=normal', () => {
  const root = 0x831;
  const window = 0x1200004;
  const request = encodeSkipTaskbarClientMessage(root, window, 0x118, 0x11b);
  assert.equal(request[0], 25, 'opcode 应为 SendEvent');
  assert.equal(request.readUInt16LE(2), 11, '44 字节 = 11 个 4 字节单元');
  assert.equal(request.readUInt32LE(4), root, '目的地应为根窗口');
  assert.equal(request.readUInt32LE(8), 0x00180000, '事件掩码必须同时选 SubstructureRedirect/Notify');
  const event = request.subarray(12);
  assert.equal(event[0], 33, '事件类型应为 ClientMessage');
  assert.equal(event[1], 32, 'format 应为 32');
  assert.equal(event.readUInt32LE(4), window);
  assert.equal(event.readUInt32LE(8), 0x118, 'message_type 应为 _NET_WM_STATE');
  assert.equal(event.readUInt32LE(12), 1, '动作为 ADD');
  assert.equal(event.readUInt32LE(16), 0x11b, '第一个属性应为 SKIP_TASKBAR');
  assert.equal(event.readUInt32LE(24), 1, 'source indication 应为普通应用');
});

test('GetProperty 应答解析：type 在偏移 8、数量在偏移 16、数据从 32 开始', () => {
  // 真实布局：通用头 length(偏移 4) = 数据字数；type 在 8；bytes_after 在 12；value_len 在 16
  const reply = Buffer.alloc(32 + 12);
  reply[0] = 1;
  reply[1] = 32;
  reply.writeUInt32LE(3, 4); // 附加数据 3 个字（12 字节）
  reply.writeUInt32LE(4, 8); // type = ATOM
  reply.writeUInt32LE(0, 12); // bytes_after
  reply.writeUInt32LE(3, 16); // value_len = 3 个原子
  reply.writeUInt32LE(0x119, 32);
  reply.writeUInt32LE(0x11a, 36);
  reply.writeUInt32LE(0x11b, 40);
  assert.deepEqual(decodePropertyAtoms(reply), [0x119, 0x11a, 0x11b]);
});

test('GetProperty 应答解析：属性不存在（type=0）时返回空表', () => {
  const reply = Buffer.alloc(32);
  reply[0] = 1;
  reply[1] = 0;
  assert.deepEqual(decodePropertyAtoms(reply), []);
});

test('GetProperty 应答解析：非 Reply 字节时抛错', () => {
  const reply = Buffer.alloc(32);
  reply[0] = 0;
  assert.throws(() => decodePropertyAtoms(reply), /GetProperty rejected/);
});

test('无 DISPLAY 时直接返回 false，不抛错', async () => {
  assert.equal(await applySkipTaskbar({ xid: 0x1200004, display: '' }), false);
});

test('XID 非法时直接返回 false', async () => {
  assert.equal(await applySkipTaskbar({ xid: 0, display: ':0' }), false);
  assert.equal(await applySkipTaskbar({ xid: Number.NaN, display: ':0' }), false);
});

test('连不上 X server 时返回 false，不把失败抛给调用方', async () => {
  assert.equal(await applySkipTaskbar({ xid: 0x1200004, display: ':999' }), false);
});
