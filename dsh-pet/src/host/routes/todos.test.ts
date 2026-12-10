/**
 * /todos 路由处理器的单元测试 —— 钉住协议边界：
 *   ① 增删改查的响应形状与 HTTP 语义（业务失败 200、协议失败保留 4xx）；
 *   ② 输入校验（空正文、超长正文、非法到期时刻、PATCH 没有任何字段、体超限）；
 *   ③ 只接管 todos 前缀，其它路径返回 undefined 让下一个处理器接手。
 *
 * 不覆盖真实 HTTP 管道（读体、写响应）：那是 /state 与本测试共同的宿主层，见 src/host/routes.test.ts。
 * 跑法：node --experimental-strip-types --test src/host/routes/todos.test.ts
 */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { handleTodoRoutes } from './todos.ts';
import { TodoStore } from '../todo/store.ts';
import { NoteStore } from '../note/store.ts';
import { TODO_BODY_MAX_BYTES } from '../todo/types.ts';
import type { RouteResult } from '../http.ts';
import type { PetRouteDeps } from './types.ts';

let dir = '';
let file = '';
let caseSeq = 0;
let clock = 1_000_000;
let store: TodoStore;
/** GET 要拿它补 noteCount、DELETE 要拿它解绑关联笔记；本领域只做旁路读取。 */
let noteStore: NoteStore;

/** 路由只读 deps.todos / deps.notes / deps.log：其余字段不参与本领域，测试里不构造。 */
const deps = (): PetRouteDeps =>
  ({ todos: store, notes: noteStore, log: { warn: () => undefined } }) as unknown as PetRouteDeps;

/** 调一次处理器；rest 已去掉前缀。 */
function call(method: string, rest: string, body?: string): Promise<RouteResult | undefined> {
  return handleTodoRoutes(deps(), { url: new URL('http://localhost/'), rest, method, body });
}

/** 断言是 JSON 应答并取出状态码与响应体。 */
function asJson(result: RouteResult | undefined): { status: number; obj: Record<string, unknown> } {
  assert.ok(result !== undefined, '处理器应给出应答');
  assert.equal(result.kind, 'json');
  return { status: result.status, obj: result.obj as Record<string, unknown> };
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-pet-todo-route-'));
});

beforeEach(() => {
  clock = 1_000_000;
  caseSeq += 1;
  file = join(dir, `todos-${caseSeq}.json`);
  store = new TodoStore({ file, log: { warn: () => undefined }, now: () => clock });
  noteStore = new NoteStore({
    file: join(dir, `notes-${caseSeq}.json`),
    log: { warn: () => undefined },
    now: () => clock,
  });
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('handleTodoRoutes —— 路径归属', () => {
  test('非 todos 前缀 → undefined（交给下一个处理器）', async () => {
    assert.equal(await call('GET', 'state'), undefined);
    assert.equal(await call('GET', 'todosomething'), undefined);
  });
});

describe('handleTodoRoutes —— 读与建', () => {
  test('GET 空清单 → 200 + 空数组', async () => {
    const { status, obj } = asJson(await call('GET', 'todos'));
    assert.equal(status, 200);
    assert.deepEqual(obj, { ok: true, todos: [] });
  });

  test('POST 建一条：正文已 trim，到期时刻原样带回', async () => {
    const { status, obj } = asJson(await call('POST', 'todos', JSON.stringify({ text: '  交周报  ', dueAt: 5_000 })));
    assert.equal(status, 200);
    const todo = obj.todo as Record<string, unknown>;
    assert.equal(todo.text, '交周报');
    assert.equal(todo.dueAt, 5_000);
    assert.equal(todo.done, false);
    const listed = asJson(await call('GET', 'todos')).obj.todos as unknown[];
    assert.equal(listed.length, 1);
  });

  test('POST 不带 dueAt → 无期限', async () => {
    const todo = asJson(await call('POST', 'todos', JSON.stringify({ text: '记一下' }))).obj.todo as Record<
      string,
      unknown
    >;
    assert.equal(todo.dueAt, null);
  });

  test('POST 空正文 / 超长正文 / 非法 dueAt → 200 + bad-request', async () => {
    for (const body of [
      JSON.stringify({ text: '   ' }),
      JSON.stringify({ text: 'x'.repeat(201) }),
      JSON.stringify({ text: '正常', dueAt: 'soon' }),
      JSON.stringify({ text: '正常', dueAt: {} }),
    ]) {
      const { status, obj } = asJson(await call('POST', 'todos', body));
      assert.equal(status, 200);
      assert.equal(obj.ok, false);
      assert.equal(obj.reason, 'bad-request');
    }
  });

  test('POST 非法 JSON / 数组体 → 400 invalid-json', async () => {
    for (const body of ['not json', '[1,2]']) {
      const { status, obj } = asJson(await call('POST', 'todos', body));
      assert.equal(status, 400);
      assert.equal(obj.reason, 'invalid-json');
    }
  });

  test('请求体超限 → 413 payload-too-large', async () => {
    const body = JSON.stringify({ text: 'x'.repeat(TODO_BODY_MAX_BYTES) });
    const result = await call('POST', 'todos', body);
    const { status, obj } = asJson(result);
    assert.equal(status, 413);
    assert.equal(obj.reason, 'payload-too-large');
  });
});

describe('handleTodoRoutes —— 改与删', () => {
  test('PATCH 勾选完成 → done 与 completedAt 一起返回', async () => {
    const created = asJson(await call('POST', 'todos', JSON.stringify({ text: '回邮件' }))).obj.todo as Record<
      string,
      unknown
    >;
    clock += 1000;
    const { status, obj } = asJson(await call('PATCH', `todos/${String(created.id)}`, JSON.stringify({ done: true })));
    assert.equal(status, 200);
    const todo = obj.todo as Record<string, unknown>;
    assert.equal(todo.done, true);
    assert.equal(todo.completedAt, clock);
  });

  test('PATCH 未知名 → 200 + todo-not-found', async () => {
    const { obj } = asJson(await call('PATCH', 'todos/todo-missing', JSON.stringify({ done: true })));
    assert.equal(obj.ok, false);
    assert.equal(obj.reason, 'todo-not-found');
  });

  test('PATCH 没有任何字段 / 字段非法 → bad-request', async () => {
    const created = asJson(await call('POST', 'todos', JSON.stringify({ text: '散步' }))).obj.todo as Record<
      string,
      unknown
    >;
    const id = String(created.id);
    for (const body of ['{}', JSON.stringify({ done: 'yes' }), JSON.stringify({ text: '' })]) {
      const { obj } = asJson(await call('PATCH', `todos/${id}`, body));
      assert.equal(obj.ok, false);
      assert.equal(obj.reason, 'bad-request');
    }
  });

  test('DELETE 幂等：第一次 removed=1，第二次 removed=0', async () => {
    const created = asJson(await call('POST', 'todos', JSON.stringify({ text: '倒垃圾' }))).obj.todo as Record<
      string,
      unknown
    >;
    const id = String(created.id);
    assert.equal(asJson(await call('DELETE', `todos/${id}`)).obj.removed, 1);
    assert.equal(asJson(await call('DELETE', `todos/${id}`)).obj.removed, 0);
  });

  test('不合法 id 与方法 → 业务/协议失败各有其形状', async () => {
    assert.equal(asJson(await call('DELETE', 'todos/a/b')).obj.reason, 'bad-request');
    const { status, obj } = asJson(await call('GET', 'todos/todo-1'));
    assert.equal(status, 405);
    assert.equal(obj.reason, 'method-not-allowed');
  });
});

describe('handleTodoRoutes —— 与笔记的联动', () => {
  /** 直接往笔记库里塞一条关联到指定待办的笔记。 */
  function seedNote(todoId: string, title: string) {
    return noteStore.create({ title, body: '', category: null, todoId, isPinned: false });
  }

  test('GET 每条带 noteCount：有关联的按篇数算，没关联的为 0', async () => {
    const withNote = asJson(await call('POST', 'todos', JSON.stringify({ text: '有关联' }))).obj.todo as {
      id: string;
    };
    const without = asJson(await call('POST', 'todos', JSON.stringify({ text: '没关联' }))).obj.todo as {
      id: string;
    };
    await seedNote(withNote.id, '笔记甲');
    await seedNote(withNote.id, '笔记乙');

    const todos = asJson(await call('GET', 'todos')).obj.todos as Array<{ id: string; noteCount: number }>;
    assert.equal(todos.find((todo) => todo.id === withNote.id)?.noteCount, 2);
    assert.equal(todos.find((todo) => todo.id === without.id)?.noteCount, 0);
  });

  test('删除待办 → 关联笔记解绑但笔记本身保留', async () => {
    const created = asJson(await call('POST', 'todos', JSON.stringify({ text: '要删的' }))).obj.todo as { id: string };
    const note = await seedNote(created.id, '关联笔记');

    assert.equal(asJson(await call('DELETE', `todos/${created.id}`)).obj.removed, 1);

    const saved = (await noteStore.list()).find((item) => item.id === note.id);
    assert.ok(saved, '笔记必须保留');
    assert.equal(saved?.todoId, null, '关联必须被清掉');
  });

  test('重试自愈：这次没删到东西也照样清掉悬空关联', async () => {
    // 模拟「删待办成功、解绑失败」之后留下的状态：笔记指向一个已经不存在的待办。
    const note = await seedNote('todo-ghost', '悬空关联的笔记');

    const { obj } = asJson(await call('DELETE', 'todos/todo-ghost'));
    assert.equal(obj.removed, 0, '待办本来就不存在');

    const saved = (await noteStore.list()).find((item) => item.id === note.id);
    assert.equal(saved?.todoId, null, '没删到东西也要复查并清掉悬空关联');
  });
});
