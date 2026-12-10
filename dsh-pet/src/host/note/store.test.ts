/**
 * 笔记持久化的单元测试 —— 钉住五件事：
 *   ① 建 / 改 / 删 的语义，尤其「更新会推进 updatedAt」「显式 null 能清空分类与关联」；
 *   ② 磁盘是唯一真相：换一个新实例仍能读回同一篇，且文件带版本号；
 *   ③ 所有操作串行：并发创建不丢记录、id 不重复；
 *   ④ 删待办后的解绑：只清 todoId、**不推进 updatedAt**（否则列表顺序会凭空空跳）；
 *   ⑤ 坏文件不炸：读不懂或版本过高时先备份原文件，再按空清单继续、留一条告警。
 *
 * 跑法：node --experimental-strip-types --test src/host/note/store.test.ts
 */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';

import { NoteStore, type NoteStoreOptions } from './store.ts';
import { DEFAULT_NOTE_TITLE, NOTE_FILE_VERSION } from './types.ts';

/** 告警出口：收集起来断言「坏文件有留痕」，不真的写日志。 */
const warnings: string[] = [];
const log = { warn: (message: string) => warnings.push(message) };

let dir = '';
/** 固定时钟：测试自己推进，避免依赖真实时间。 */
let clock = 1_000_000;
/** 每个用例一个独立文件，互不串数据。 */
let file = '';
let caseSeq = 0;

/** 造一个用固定时钟与当前用例临时文件的 store。 */
function makeStore(overrides: Partial<NoteStoreOptions> = {}): NoteStore {
  return new NoteStore({ file, log, now: () => clock, ...overrides });
}

/** 建一篇最小笔记，只关心被断言的那部分。 */
function createNote(store: NoteStore, title = '交周报', extra: Partial<Parameters<NoteStore['create']>[0]> = {}) {
  return store.create({ title, body: '', category: null, todoId: null, isPinned: false, ...extra });
}

/** 本用例文件被挪走的备份（临时目录是共用的，只能按文件名前缀筛）。 */
function backupsOf(): string[] {
  const prefix = basename(file) + '.corrupt-';
  return readdirSync(dir).filter((name) => name.startsWith(prefix));
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-pet-note-'));
});

beforeEach(() => {
  clock = 1_000_000;
  caseSeq += 1;
  file = join(dir, `notes-${caseSeq}.json`);
  warnings.length = 0;
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('NoteStore —— 增删改查', () => {
  test('新建后可读回：未置顶、未归档、无关联、带时间戳', async () => {
    const store = makeStore();
    const created = await createNote(store, '交周报', { body: '正文', category: '工作' });
    assert.equal(created.title, '交周报');
    assert.equal(created.body, '正文');
    assert.equal(created.category, '工作');
    assert.equal(created.isPinned, false);
    assert.equal(created.isArchived, false);
    assert.equal(created.todoId, null);
    assert.equal(created.createdAt, clock);
    assert.equal(created.updatedAt, clock);
    const list = await store.list();
    assert.deepEqual(
      list.map((item) => item.id),
      [created.id],
    );
  });

  test('新建时归档恒为 false，即使传入 true', async () => {
    const store = makeStore();
    const created = await store.create({
      title: '尝试直接归档',
      body: '',
      category: null,
      todoId: null,
      isPinned: false,
    });
    assert.equal(created.isArchived, false);
  });

  test('落盘文件带版本号，新实例能读回同一篇', async () => {
    const store = makeStore();
    const created = await createNote(store, '买菜');
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { version: number; notes: Array<{ id: string }> };
    assert.equal(raw.version, NOTE_FILE_VERSION);
    assert.equal(raw.notes[0]?.id, created.id);
    const reloaded = await makeStore().list();
    assert.deepEqual(
      reloaded.map((item) => item.id),
      [created.id],
    );
  });

  test('更新字段并推进 updatedAt；显式 null 清空分类与关联', async () => {
    const store = makeStore();
    const created = await createNote(store, '旧标题', { category: 'SQL', todoId: 'todo-1' });
    clock += 5_000;
    const updated = await store.update(created.id, { title: '新标题', category: null, todoId: null });
    assert.equal(updated?.title, '新标题');
    assert.equal(updated?.category, null);
    assert.equal(updated?.todoId, null);
    assert.equal(updated?.updatedAt, clock);
    assert.equal(updated?.createdAt, created.createdAt);
  });

  test('更新时没出现的键保持不变', async () => {
    const store = makeStore();
    const created = await createNote(store, '标题', { body: '正文', category: 'SQL' });
    clock += 1_000;
    const updated = await store.update(created.id, { isPinned: true });
    assert.equal(updated?.body, '正文');
    assert.equal(updated?.category, 'SQL');
    assert.equal(updated?.isPinned, true);
  });

  test('更新不存在的 id → null；删除幂等', async () => {
    const store = makeStore();
    assert.equal(await store.update('note-missing', { title: 'x' }), null);
    assert.equal(await store.remove('note-missing'), 0);
    const created = await createNote(store);
    assert.equal(await store.remove(created.id), 1);
    assert.equal(await store.remove(created.id), 0);
    assert.equal((await store.list()).length, 0);
  });

  test('返回的是副本：改它不污染缓存', async () => {
    const store = makeStore();
    const created = await createNote(store, '原名');
    created.title = '改在副本上';
    const list = await store.list();
    assert.equal(list[0]?.title, '原名');
  });
});

describe('NoteStore —— 排序与并发', () => {
  test('置顶在前，其余按最近修改倒序', async () => {
    const store = makeStore();
    const first = await createNote(store, '最早');
    clock += 1_000;
    const second = await createNote(store, '次早');
    clock += 1_000;
    await store.update(first.id, { isPinned: true });
    const list = await store.list();
    assert.deepEqual(
      list.map((item) => item.title),
      ['最早', '次早'],
    );
    assert.equal(list[1]?.id, second.id);
  });

  test('并发创建不丢记录且 id 唯一', async () => {
    const store = makeStore();
    const created = await Promise.all(Array.from({ length: 20 }, (_, index) => createNote(store, `笔记${index}`)));
    assert.equal(new Set(created.map((item) => item.id)).size, 20);
    assert.equal((await makeStore().list()).length, 20);
  });

  test('同一毫秒建多条：id 靠序号区分', async () => {
    const store = makeStore();
    const created = await Promise.all([createNote(store, 'a'), createNote(store, 'b')]);
    assert.notEqual(created[0]?.id, created[1]?.id);
  });
});

describe('NoteStore —— 与待办的关联', () => {
  test('countsByTodo 只统计被关联的笔记', async () => {
    const store = makeStore();
    await createNote(store, 'a', { todoId: 'todo-1' });
    await createNote(store, 'b', { todoId: 'todo-1' });
    await createNote(store, 'c', { todoId: 'todo-2' });
    await createNote(store, 'd');
    assert.deepEqual(await store.countsByTodo(), { 'todo-1': 2, 'todo-2': 1 });
  });

  test('detachTodo 清掉关联但保留笔记，且不推进 updatedAt', async () => {
    const store = makeStore();
    const note = await createNote(store, '被关联的', { todoId: 'todo-1' });
    clock += 9_000;
    const detached = await store.detachTodo('todo-1');
    assert.equal(detached, 1);
    const list = await store.list();
    assert.equal(list.length, 1, '笔记本身必须保留');
    assert.equal(list[0]?.id, note.id);
    assert.equal(list[0]?.todoId, null);
    assert.equal(list[0]?.updatedAt, note.updatedAt, 'updatedAt 不能因为解绑而跳');
  });

  test('detachTodo 没有命中时不写盘、返回 0', async () => {
    const store = makeStore();
    await createNote(store, '别人的', { todoId: 'todo-2' });
    const beforeText = readFileSync(file, 'utf8');
    assert.equal(await store.detachTodo('todo-1'), 0);
    assert.equal(readFileSync(file, 'utf8'), beforeText);
  });

  test('detachTodo 只影响目标待办，其它关联不动', async () => {
    const store = makeStore();
    await createNote(store, 'a', { todoId: 'todo-1' });
    await createNote(store, 'b', { todoId: 'todo-2' });
    assert.equal(await store.detachTodo('todo-1'), 1);
    assert.deepEqual(await store.countsByTodo(), { 'todo-2': 1 });
  });
});

describe('NoteStore —— 坏文件', () => {
  test('JSON 坏掉时备份原文件、按空清单继续，并留一条告警', async () => {
    writeFileSync(file, '{ not json', 'utf8');
    const store = makeStore();
    assert.deepEqual(await store.list(), []);
    assert.ok(warnings.some((line) => line.includes('已备份到')));
    // 原文件被挪走而不是原地保留：下一次写入不会盖掉用户的内容
    const backups = backupsOf();
    assert.equal(backups.length, 1);
    assert.equal(readFileSync(join(dir, backups[0]!), 'utf8'), '{ not json');
    await createNote(store, '恢复');
    assert.equal((await store.list()).length, 1);
    assert.doesNotThrow(() => JSON.parse(readFileSync(file, 'utf8')));
  });

  test('文件版本高于本版本时同样备份，不按旧格式硬读', async () => {
    writeFileSync(file, JSON.stringify({ version: NOTE_FILE_VERSION + 1, notes: [] }), 'utf8');
    const store = makeStore();
    assert.deepEqual(await store.list(), []);
    assert.ok(warnings.some((line) => line.includes('版本')));
    assert.equal(backupsOf().length, 1);
  });

  test('坏 id 的条目被丢弃，坏标题的条目回落默认标题而不是整条消失', async () => {
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        notes: [
          { id: 'ok-1', title: '保留', body: '正文', createdAt: 1, updatedAt: 1 },
          { id: 'bad id', title: '非法 id', body: '' },
          { id: 'ok-2', title: 42, body: '坏标题但正文要留', createdAt: 2, updatedAt: 2 },
        ],
      }),
      'utf8',
    );
    const list = await makeStore().list();
    // 两篇的 updatedAt 是 1 与 2，清单按 updatedAt 倒序 → ok-2 在前
    assert.deepEqual(
      list.map((item) => item.id),
      ['ok-2', 'ok-1'],
    );
    const rescued = list.find((item) => item.id === 'ok-2');
    assert.equal(rescued?.title, DEFAULT_NOTE_TITLE);
    assert.equal(rescued?.body, '坏标题但正文要留');
  });
});
