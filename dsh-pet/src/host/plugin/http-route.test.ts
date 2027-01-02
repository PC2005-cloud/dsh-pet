/**
 * DSH 插件路由注册的契约测试。
 *
 * 钉住桌宠前缀路由声明匿名访问，外部本机调用不经过 DSH 登录凭据。
 * 跑法：node --experimental-strip-types --test src/host/plugin/http-route.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ROUTE_SEGMENT } from '../../shared/constants.ts';
import { registerHttpRoute, type HttpRouteHandler } from './http-route.ts';

test('DSH 路由注册声明匿名访问', () => {
  let registered: { kind?: string; path?: string; auth?: string } | undefined;
  const ctx = {
    effect(run: () => () => void) {
      return run();
    },
    webServer: {
      register(route: { kind?: string; path?: string; auth?: string }) {
        registered = route;
        return () => {};
      },
    },
    logger: { warn() {} },
  };
  const handle: HttpRouteHandler = async () => ({ kind: 'text', status: 200, body: 'ok' });

  registerHttpRoute(ctx, handle);

  assert.equal(registered?.kind, 'prefix');
  assert.equal(registered?.path, ROUTE_SEGMENT);
  assert.equal(registered?.auth, 'anonymous');
});
