/**
 * /presence 路由的单元测试：形状校验、快照应答与多客户端语义。
 *
 * 跑法：node --experimental-strip-types --test src/host/routes/presence.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { RouteResult } from '../http.ts';
import { PresenceStore } from '../presence.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import { handlePresenceRoutes } from './presence.ts';

/** 只给路由用到的依赖，其余字段不参与本端点判定。 */
function deps(): { deps: PetRouteDeps; presence: PresenceStore } {
  const presence = new PresenceStore();
  return { deps: { presence } as unknown as PetRouteDeps, presence };
}

function post(body: unknown): RouteInput {
  return {
    url: new URL('http://localhost/presence'),
    rest: 'presence',
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  };
}

/** 断言是 JSON 应答并取出状态码/响应体（本端点的所有命中分支都是 JSON）。 */
function json(res: RouteResult | undefined): { status: number; obj: unknown } {
  assert.ok(res !== undefined && res.kind === 'json', '应为 JSON 应答');
  return { status: res.status, obj: res.obj };
}

describe('handlePresenceRoutes —— 可见性上报', () => {
  test('非 /presence 不接管', async () => {
    const { deps: d } = deps();
    const res = await handlePresenceRoutes(d, { ...post({}), rest: 'other' });
    assert.equal(res, undefined);
  });

  test('合法上报 → 200 + 当前快照', async () => {
    const { deps: d, presence } = deps();
    const res = json(await handlePresenceRoutes(d, post({ client: 'tab-1', surface: 'web', visible: true })));
    assert.equal(res.status, 200);
    assert.deepEqual(res.obj, { ok: true, ttlMs: 90_000, web: true, desktop: false, clients: 1 });
    assert.equal(presence.visibleOn('web'), true);
  });

  test('一个标签页隐藏、另一个可见 → 仍算可见', async () => {
    const { deps: d } = deps();
    json(await handlePresenceRoutes(d, post({ client: 'tab-1', surface: 'web', visible: true })));
    const res = json(await handlePresenceRoutes(d, post({ client: 'tab-2', surface: 'web', visible: false })));
    assert.equal((res.obj as { web?: boolean }).web, true);
  });

  test('非 POST → 405', async () => {
    const { deps: d } = deps();
    assert.equal(json(await handlePresenceRoutes(d, { ...post({}), method: 'GET' })).status, 405);
  });

  test('surface / visible / client 不合法 → 400', async () => {
    const { deps: d } = deps();
    assert.equal(json(await handlePresenceRoutes(d, post({ client: 'a', surface: 'tv', visible: true }))).status, 400);
    assert.equal(
      json(await handlePresenceRoutes(d, post({ client: 'a', surface: 'web', visible: 'yes' }))).status,
      400,
    );
    assert.equal(json(await handlePresenceRoutes(d, post({ client: '', surface: 'web', visible: true }))).status, 400);
    assert.equal(json(await handlePresenceRoutes(d, post({ surface: 'web', visible: true }))).status, 400);
  });

  test('坏 JSON / 数组 → 400', async () => {
    const { deps: d } = deps();
    assert.equal(json(await handlePresenceRoutes(d, post('{'))).status, 400);
    assert.equal(json(await handlePresenceRoutes(d, post([]))).status, 400);
  });

  test('超过 4 KiB → 413', async () => {
    const { deps: d } = deps();
    const res = json(await handlePresenceRoutes(d, post({ client: 'a'.repeat(5_000), surface: 'web', visible: true })));
    assert.equal(res.status, 413);
  });
});
