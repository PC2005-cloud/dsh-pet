/**
 * messages.jsonl 读写契约：追加/读回、缺文件为空、坏行跳过、写失败只回调不抛。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  MESSAGE_HISTORY_FILE,
  appendPetMessage,
  deletePetMessages,
  isStoredPetMessage,
  readPetMessages,
  recordMessage,
  type StoredPetMessage,
} from './message-history.ts';

describe('message-history', () => {
  test('isStoredPetMessage 校验必备字段与合法 kind', () => {
    const ok: StoredPetMessage = { ts: 1, petId: 'main', kind: 'glance-auto', text: '在看什么' };
    assert.equal(isStoredPetMessage(ok), true);
    assert.equal(isStoredPetMessage({ ...ok, kind: 'chat' }), false, 'chat 不属于落盘 kind（来自 memory.json）');
    assert.equal(isStoredPetMessage({ ...ok, kind: 'whisper', image: '可爱' }), true);
    assert.equal(
      isStoredPetMessage({ ...ok, kind: 'glance-auto', shot: '2026-12-31_231049_auto.jpg' }),
      true,
      '看屏幕回复可带归档截图文件名',
    );
    assert.equal(isStoredPetMessage({ ...ok, shot: '' }), false);
    assert.equal(isStoredPetMessage({ ...ok, shot: 123 }), false);
    assert.equal(isStoredPetMessage({ ...ok, text: '' }), false);
    assert.equal(isStoredPetMessage({ ...ok, ts: Number.NaN }), false);
    assert.equal(isStoredPetMessage({ ...ok, kind: 'whisper', image: 123 }), false);
    assert.equal(isStoredPetMessage(null), false);
  });

  test('追加后按原样读回；文件不存在时返回空数组', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-msg-'));
    try {
      assert.deepEqual(await readPetMessages(dir), []);
      const a: StoredPetMessage = { ts: 100, petId: 'main', kind: 'whisper', text: '饿啦', image: '就一碗' };
      const b: StoredPetMessage = { ts: 200, petId: 'main', kind: 'glance-manual', text: '在写作业呀' };
      await appendPetMessage(dir, a);
      await appendPetMessage(dir, b);
      assert.deepEqual(await readPetMessages(dir), [a, b]);
      assert.match(await readFile(join(dir, MESSAGE_HISTORY_FILE), 'utf8'), /\n$/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('坏行与空行被跳过，不影响其它行', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-msg-'));
    try {
      await writeFile(
        join(dir, MESSAGE_HISTORY_FILE),
        [
          '{broken',
          JSON.stringify({ ts: 1, petId: 'main', kind: 'broadcast', text: 'ok' }),
          '',
          JSON.stringify({ ts: 2, petId: 'main', kind: 'nope', text: 'unknown kind' }),
          JSON.stringify({ ts: 3, petId: 'main', kind: 'todo', text: '该喝水了' }),
        ].join('\n'),
      );
      const list = await readPetMessages(dir);
      assert.deepEqual(list.map((m) => m.text), ['ok', '该喝水了']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('deletePetMessages：按宠物 + ts 精准删除，保留其它宠物、其它消息与无法解析的行', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-msg-'));
    try {
      const file = join(dir, MESSAGE_HISTORY_FILE);
      const rows = [
        '{broken',
        { ts: 100, petId: 'main', kind: 'glance-auto', text: '看屏幕1', shot: '2026-12-31_225530_auto.jpg' },
        { ts: 200, petId: 'main', kind: 'whisper', text: '碎碎念' },
        { ts: 100, petId: 'other', kind: 'glance-auto', text: '别的宠物同一毫秒', shot: '2026-12-31_225530_auto-2.jpg' },
        { ts: 300, petId: 'main', kind: 'glance-manual', text: '看屏幕2', shot: '2026-12-31_225630_manual.jpg' },
      ];
      await writeFile(file, rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n') + '\n');

      const removed = await deletePetMessages(dir, 'main', [100]);
      assert.deepEqual(removed.map((m) => [m.ts, m.petId, m.shot]), [[100, 'main', '2026-12-31_225530_auto.jpg']]);
      assert.match(await readFile(file, 'utf8'), /\{broken/, '看不懂的行原样保留');
      assert.deepEqual(
        (await readPetMessages(dir)).map((m) => [m.petId, m.ts]),
        [['main', 200], ['other', 100], ['main', 300]],
        '别的宠物同一 ts 不受影响',
      );

      // ts 缺省 = 清空这只宠物的全部；其它宠物保留
      const all = await deletePetMessages(dir, 'main');
      assert.deepEqual(all.map((m) => m.ts), [200, 300]);
      assert.deepEqual((await readPetMessages(dir)).map((m) => [m.petId, m.ts]), [['other', 100]]);

      // 没有命中：不动文件
      const before = await readFile(file, 'utf8');
      assert.deepEqual(await deletePetMessages(dir, 'main', [999]), []);
      assert.equal(await readFile(file, 'utf8'), before);
      // 文件不存在：当作没有消息
      assert.deepEqual(await deletePetMessages(join(dir, 'nope'), 'main'), []);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('deletePetMessages 与 recordMessage 串行：删除重写不会覆盖同时新追加的消息', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-msg-'));
    try {
      await appendPetMessage(dir, { ts: 1, petId: 'main', kind: 'whisper', text: '旧1' });
      await appendPetMessage(dir, { ts: 2, petId: 'main', kind: 'whisper', text: '旧2' });
      const errors: unknown[] = [];
      recordMessage(dir, { ts: 3, petId: 'main', kind: 'glance-auto', text: '删除期间的新消息' }, (e) => errors.push(e));
      const removed = await deletePetMessages(dir, 'main', [1, 2]);
      assert.deepEqual(errors, []);
      assert.deepEqual(removed.map((m) => m.ts).sort(), [1, 2]);
      assert.deepEqual((await readPetMessages(dir)).map((m) => m.ts), [3], '新追加的消息不能丢');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('recordMessage 写失败只回调 onError，不向调用方抛异常', async () => {
    // 用一个文件当 userRoot 制造 appendFile 失败（ENOTDIR）。
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-msg-'));
    try {
      const notDir = join(dir, 'file');
      await writeFile(notDir, 'x');
      const errors: unknown[] = [];
      recordMessage(notDir, { petId: 'main', kind: 'sleep-talk', text: '唔…' }, (e) => errors.push(e));
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(errors.length, 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
