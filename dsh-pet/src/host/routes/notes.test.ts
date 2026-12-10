/**
 * /notes 路由处理器的单元测试 —— 钉住协议边界：
 *   ① 增删改查的响应形状与 HTTP 语义（业务失败 200、协议失败保留 4xx）；
 *   ② 输入校验（标题超长、正文超长、分类超长、非法的 todoId、PATCH 没有任何字段、体超限）；
 *   ③ 关联待办必须真的存在（指向不存在的待办是请求错误，不静默改成 null）；
 *   ④ 只接管 notes 前缀，其它路径返回 undefined 让下一个处理器接手。
 *
 * 不覆盖真实 HTTP 管道（读体、写响应）：那是 /state 与本测试共同的宿主层，见 src/host/routes.test.ts。
 * 跑法：node --experimental-strip-types --test src/host/routes/notes.test.ts
 */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { handleNoteRoutes } from './notes.ts';
import { NoteStore } from '../note/store.ts';
import { TodoStore } from '../todo/store.ts';
import {
  DEFAULT_NOTE_TITLE,
  NOTE_BODY_MAX,
  NOTE_BODY_MAX_BYTES,
  NOTE_CATEGORY_MAX,
  NOTE_TITLE_MAX,
} from '../note/types.ts';
import type { RouteResult } from '../http.ts';
import type { PetRouteDeps } from './types.ts';

let dir = '';
let caseSeq = 0;
let clock = 1_000_000;
let store: NoteStore;
let todoStore: TodoStore;

/** 路由只读 deps.notes / deps.todos / deps.log：其余字段不参与本领域，测试里不构造。 */
const deps = (): PetRouteDeps =>
  ({ notes: store, todos: todoStore, log: { warn: () => undefined } }) as unknown as PetRouteDeps;

/** 调一次处理器；rest 已去掉前缀。 */
function call(method: string, rest: string, body?: string): Promise<RouteResult | undefined> {
  return handleNoteRoutes(deps(), { url: new URL('http://localhost/'), rest, method, body });
}

/** 断言是 JSON 应答并取出状态码与响应体。 */
function asJson(result: RouteResult | undefined): { status: number; obj: Record<string, unknown> } {
  assert.ok(result !== undefined, '处理器应给出应答');
  assert.equal(result.kind, 'json');
  return { status: result.status, obj: result.obj as Record<string, unknown> };
}

/** 建一条待办，用于验证关联存在性。 */
async function makeTodo(): Promise<string> {
  const todo = await todoStore.create({ text: '交周报', dueAt: null });
  return todo.id;
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-pet-note-route-'));
});

beforeEach(() => {
  clock = 1_000_000;
  caseSeq += 1;
  const stamp = `notes-${caseSeq}`;
  store = new NoteStore({ file: join(dir, `${stamp}.json`), log: { warn: () => undefined }, now: () => clock });
  todoStore = new TodoStore({
    file: join(dir, `${stamp}-todos.json`),
    log: { warn: () => undefined },
    now: () => clock,
  });
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('handleNoteRoutes —— 路径归属', () => {
  test('非 notes 前缀 → undefined（交给下一个处理器）', async () => {
    assert.equal(await call('GET', 'state'), undefined);
    assert.equal(await call('GET', 'notesomething'), undefined);
    assert.equal(await call('GET', 'todos'), undefined);
  });
});

describe('handleNoteRoutes —— 读与建', () => {
  test('GET 空清单 → 200 + 空数组', async () => {
    const { status, obj } = asJson(await call('GET', 'notes'));
    assert.equal(status, 200);
    assert.deepEqual(obj, { ok: true, notes: [] });
  });

  test('空请求体 → 全部走默认值（默认标题、空正文、未分类、未关联）', async () => {
    const { status, obj } = asJson(await call('POST', 'notes', '{}'));
    assert.equal(status, 200);
    const note = obj.note as Record<string, unknown>;
    assert.equal(note.title, DEFAULT_NOTE_TITLE);
    assert.equal(note.body, '');
    assert.equal(note.category, null);
    assert.equal(note.todoId, null);
    assert.equal(note.isPinned, false);
    assert.equal(note.isArchived, false);
  });

  test('POST 全字段 → 原样带回，并出现在清单里', async () => {
    const todoId = await makeTodo();
    const created = asJson(
      await call(
        'POST',
        'notes',
        JSON.stringify({ title: ' SQL 常用查询 ', body: '## 分组', category: 'SQL', todoId, isPinned: true }),
      ),
    );
    const note = created.obj.note as Record<string, unknown>;
    assert.equal(note.title, 'SQL 常用查询');
    assert.equal(note.body, '## 分组');
    assert.equal(note.category, 'SQL');
    assert.equal(note.todoId, todoId);
    assert.equal(note.isPinned, true);

    const listed = asJson(await call('GET', 'notes'));
    assert.equal((listed.obj.notes as unknown[]).length, 1);
  });

  test(`标题超过 ${NOTE_TITLE_MAX} 个码点 → 200 + bad-request`, async () => {
    const { status, obj } = asJson(
      await call('POST', 'notes', JSON.stringify({ title: 'x'.repeat(NOTE_TITLE_MAX + 1) })),
    );
    assert.equal(status, 200);
    assert.equal(obj.ok, false);
    assert.equal(obj.reason, 'bad-request');
  });

  test(`正文超过 ${NOTE_BODY_MAX} 个码点 → 200 + bad-request`, async () => {
    const { obj } = asJson(await call('POST', 'notes', JSON.stringify({ body: 'x'.repeat(NOTE_BODY_MAX + 1) })));
    assert.equal(obj.reason, 'bad-request');
  });

  test(`分类超过 ${NOTE_CATEGORY_MAX} 个码点 → 200 + bad-request`, async () => {
    const { obj } = asJson(
      await call('POST', 'notes', JSON.stringify({ category: 'x'.repeat(NOTE_CATEGORY_MAX + 1) })),
    );
    assert.equal(obj.reason, 'bad-request');
  });

  test('todoId 指向不存在的待办 → 200 + bad-request（不静默改成 null）', async () => {
    const { status, obj } = asJson(await call('POST', 'notes', JSON.stringify({ todoId: 'todo-missing' })));
    assert.equal(status, 200);
    assert.equal(obj.reason, 'bad-request');
    assert.equal(obj.message, 'todoId 指向的待办不存在');
  });

  test('todoId 形状非法 → bad-request', async () => {
    const { obj } = asJson(await call('POST', 'notes', JSON.stringify({ todoId: 'bad/id' })));
    assert.equal(obj.reason, 'bad-request');
  });

  test('isPinned 不是布尔 → bad-request', async () => {
    const { obj } = asJson(await call('POST', 'notes', JSON.stringify({ isPinned: 'yes' })));
    assert.equal(obj.reason, 'bad-request');
  });

  test('非法 JSON / 数组体 → 400 invalid-json', async () => {
    const bad = asJson(await call('POST', 'notes', '{ not json'));
    assert.equal(bad.status, 400);
    assert.equal(bad.obj.reason, 'invalid-json');
    const array = asJson(await call('POST', 'notes', '[]'));
    assert.equal(array.status, 400);
    assert.equal(array.obj.reason, 'invalid-json');
  });

  test('请求体超限 → 413 payload-too-large', async () => {
    const huge = JSON.stringify({ body: 'x'.repeat(NOTE_BODY_MAX_BYTES + 1) });
    const { status, obj } = asJson(await call('POST', 'notes', huge));
    assert.equal(status, 413);
    assert.equal(obj.reason, 'payload-too-large');
  });

  test('不支持的方法 → 405', async () => {
    const { status, obj } = asJson(await call('PUT', 'notes', '{}'));
    assert.equal(status, 405);
    assert.equal(obj.reason, 'method-not-allowed');
  });
});

describe('handleNoteRoutes —— 改与删', () => {
  test('PATCH 只改给定的字段，其余保持', async () => {
    const created = asJson(await call('POST', 'notes', JSON.stringify({ title: '旧', body: '正文', category: 'SQL' })));
    const id = (created.obj.note as Record<string, unknown>).id as string;
    const { status, obj } = asJson(await call('PATCH', 'notes/' + id, JSON.stringify({ isPinned: true })));
    assert.equal(status, 200);
    const note = obj.note as Record<string, unknown>;
    assert.equal(note.isPinned, true);
    assert.equal(note.title, '旧');
    assert.equal(note.body, '正文');
    assert.equal(note.category, 'SQL');
  });

  test('PATCH 显式 null 清空分类与关联', async () => {
    const todoId = await makeTodo();
    const created = asJson(await call('POST', 'notes', JSON.stringify({ category: 'SQL', todoId })));
    const id = (created.obj.note as Record<string, unknown>).id as string;
    const { obj } = asJson(await call('PATCH', 'notes/' + id, JSON.stringify({ category: null, todoId: null })));
    const note = obj.note as Record<string, unknown>;
    assert.equal(note.category, null);
    assert.equal(note.todoId, null);
  });

  test('PATCH 归档开关可来回切', async () => {
    const created = asJson(await call('POST', 'notes', '{}'));
    const id = (created.obj.note as Record<string, unknown>).id as string;
    const archived = asJson(await call('PATCH', 'notes/' + id, JSON.stringify({ isArchived: true })));
    assert.equal((archived.obj.note as Record<string, unknown>).isArchived, true);
    const restored = asJson(await call('PATCH', 'notes/' + id, JSON.stringify({ isArchived: false })));
    assert.equal((restored.obj.note as Record<string, unknown>).isArchived, false);
  });

  test('PATCH 未知名 → 200 + note-not-found', async () => {
    const { status, obj } = asJson(await call('PATCH', 'notes/note-missing', JSON.stringify({ title: 'x' })));
    assert.equal(status, 200);
    assert.equal(obj.reason, 'note-not-found');
  });

  test('PATCH 没有任何字段 / 字段非法 → bad-request', async () => {
    const created = asJson(await call('POST', 'notes', '{}'));
    const id = (created.obj.note as Record<string, unknown>).id as string;
    const empty = asJson(await call('PATCH', 'notes/' + id, '{}'));
    assert.equal(empty.obj.reason, 'bad-request');
    assert.equal(empty.obj.message, '没有可更新的字段');
    const bad = asJson(await call('PATCH', 'notes/' + id, JSON.stringify({ isArchived: 'yes' })));
    assert.equal(bad.obj.reason, 'bad-request');
  });

  test('PATCH 关联到不存在的待办 → bad-request', async () => {
    const created = asJson(await call('POST', 'notes', '{}'));
    const id = (created.obj.note as Record<string, unknown>).id as string;
    const { obj } = asJson(await call('PATCH', 'notes/' + id, JSON.stringify({ todoId: 'todo-missing' })));
    assert.equal(obj.reason, 'bad-request');
    assert.equal(obj.message, 'todoId 指向的待办不存在');
  });

  test('不合法 id → bad-request', async () => {
    const { obj } = asJson(await call('PATCH', 'notes/带中文', JSON.stringify({ title: 'x' })));
    assert.equal(obj.reason, 'bad-request');
    assert.equal(obj.message, 'note id 不合法');
  });

  test('DELETE 幂等：第一次 removed=1，第二次 removed=0', async () => {
    const created = asJson(await call('POST', 'notes', '{}'));
    const id = (created.obj.note as Record<string, unknown>).id as string;
    const first = asJson(await call('DELETE', 'notes/' + id));
    assert.deepEqual(first.obj, { ok: true, removed: 1 });
    const second = asJson(await call('DELETE', 'notes/' + id));
    assert.deepEqual(second.obj, { ok: true, removed: 0 });
  });

  test('GET /notes/{id} → 405（详情走清单，不单开端点）', async () => {
    const created = asJson(await call('POST', 'notes', '{}'));
    const id = (created.obj.note as Record<string, unknown>).id as string;
    const { status, obj } = asJson(await call('GET', 'notes/' + id));
    assert.equal(status, 405);
    assert.equal(obj.reason, 'method-not-allowed');
  });
});
