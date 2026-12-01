/**
 * `POST /focus-browser` 的契约测试：分发与协议分支。
 *
 * POST 在 Linux 上会真的去激活窗口（有副作用），所以只在非 Linux 平台跑；
 * Linux 的激活行为由 focus-browser.test.ts 与本机手动验证覆盖。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PetRouteDeps, RouteInput } from './types.ts';
import { handleFocusBrowserRoutes } from './focus-browser.ts';

/** 路由不使用依赖表，只验证分发与方法分支。 */
const deps = {} as PetRouteDeps;

function input(rest: string, method: string): RouteInput {
  return { url: new URL('http://127.0.0.1/dsh-pet-7340/' + rest), rest, method };
}

test('非本领域路径：返回 undefined，不拦截其他路由', async () => {
  assert.equal(await handleFocusBrowserRoutes(deps, input('reveal', 'POST')), undefined);
});

test('GET 请求：405，不触发激活', async () => {
  const result = await handleFocusBrowserRoutes(deps, input('focus-browser', 'GET'));
  assert.ok(result && result.kind === 'json', 'GET 必须给出 JSON 应答');
  assert.equal(result.status, 405);
});

test('POST 请求：200 且回 focused 结论', { skip: process.platform === 'linux' }, async () => {
  const result = await handleFocusBrowserRoutes(deps, input('focus-browser', 'POST'));
  assert.ok(result && result.kind === 'json', 'POST 必须给出 JSON 应答');
  assert.equal(result.status, 200);
  assert.ok(typeof result.obj === 'object' && result.obj !== null);
  assert.equal(typeof (result.obj as { focused?: unknown }).focused, 'boolean');
});
