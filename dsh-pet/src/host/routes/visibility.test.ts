/**
 * `/page-visible` 的契约测试：方法白名单、坏 JSON 与坏字段的协议/业务分层、
 * 写入是否落到 store，以及日志分层（翻转 info / 心跳 debug）。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PageVisibilityStore } from '../page-visibility.ts';
import { handleVisibilityRoutes } from './visibility.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';

/** 造一份只满足本分支的依赖：真 store + 记日志。 */
function harness() {
  const store = new PageVisibilityStore();
  const logs: string[] = [];
  const deps = {
    pageVisibility: store,
    log: {
      info: (message: string) => logs.push('info ' + message),
      debug: (message: string) => logs.push('debug ' + message),
      warn: () => undefined,
      error: () => undefined,
    },
  } as unknown as PetRouteDeps;
  const call = (method: string, body?: string, rest = 'page-visible') =>
    handleVisibilityRoutes(deps, {
      url: new URL('http://127.0.0.1/dsh-pet-7340/' + rest),
      rest,
      method,
      body,
    } as RouteInput);
  return { store, logs, call };
}

describe('handleVisibilityRoutes —— 协议层', () => {
  test('不是本端点 → 交给后面的处理器', async () => {
    const { call } = harness();
    assert.equal(await call('POST', '{"visible":true}', 'state'), undefined);
  });

  test('非 POST → 405', async () => {
    const { call } = harness();
    const result = (await call('GET')) as { status: number };
    assert.equal(result.status, 405);
  });

  test('请求体不是合法 JSON → 400，且不写 store', async () => {
    const { call, store } = harness();
    const result = (await call('POST', '{ 不是 json')) as { status: number };
    assert.equal(result.status, 400);
    assert.equal(store.read().visible, false, '坏请求不能留下副作用');
  });

  test('副本/数组等非对象体 → 400', async () => {
    const { call } = harness();
    for (const body of ['null', '[true]', '"true"']) {
      const result = (await call('POST', body)) as { status: number };
      assert.equal(result.status, 400, `body=${body} 应该按坏 JSON 实体处理`);
    }
  });
});

describe('handleVisibilityRoutes —— 字段与写入', () => {
  test('visible 不是布尔 → 200 + bad-request', async () => {
    const { call, store } = harness();
    for (const body of ['{}', '{"visible":"true"}', '{"visible":1}', '{"visible":null}']) {
      const result = (await call('POST', body)) as { status: number; obj: { ok: boolean; reason?: string } };
      assert.equal(result.status, 200, '请求已进处理器，业务失败用 200');
      assert.equal(result.obj.ok, false);
      assert.equal(result.obj.reason, 'bad-request');
    }
    assert.equal(store.read().visible, false);
  });

  test('visible=true → 回显并写进 store', async () => {
    const { call, store } = harness();
    const result = (await call('POST', '{"visible":true}')) as { status: number; obj: unknown };
    assert.equal(result.status, 200);
    assert.deepEqual(result.obj, { ok: true, visible: true });
    assert.equal(store.read().visible, true);
  });

  test('visible=false 能把已可见改回去', async () => {
    const { call, store } = harness();
    await call('POST', '{"visible":true}');
    await call('POST', '{"visible":false}');
    assert.equal(store.read().visible, false);
  });
});

describe('handleVisibilityRoutes —— 日志分层', () => {
  test('翻转记一条 info，重复上报只记 debug', async () => {
    const { call, logs } = harness();
    await call('POST', '{"visible":true}');
    await call('POST', '{"visible":true}');
    await call('POST', '{"visible":false}');
    const infos = logs.filter((line) => line.startsWith('info '));
    const debug = logs.filter((line) => line.startsWith('debug '));
    assert.equal(infos.length, 2, '两次翻转各一条，心跳不能再写 info');
    assert.match(infos[0] ?? '', /→ 可见/);
    assert.match(infos[1] ?? '', /→ 不可见/);
    assert.equal(debug.length, 1, '重复上报的心跳只进 debug');
  });
});
