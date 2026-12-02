/**
 * GET /config/defaults 的分派与失败形状：设置页「按卡片恢复默认」的取值来源，只读、不合并用户层。
 *
 * 只钉本分支；默认值与成品配置的差异在 ../../config/read.test.ts 覆盖。
 * 跑法：node --experimental-strip-types --test src/host/routes/config/index.test.ts
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import type { RouteResult } from '../../http.ts';
import type { PetRouteDeps } from '../types.ts';
import { handleConfigRoutes } from './index.ts';

/** 真实包内默认配置：按本文件位置解析，不受 CWD 影响。 */
const DEFAULT_FILE = fileURLToPath(new URL('../../../../assets/config.jsonc', import.meta.url));

/** 本分支只读 configPaths，其余依赖不构造。 */
const deps = (defaultFile: string): PetRouteDeps =>
  ({
    configPaths: { defaultFile, userFile: 'X:/nonexistent/main-config.jsonc', petDir: 'X:/nonexistent/pet' },
  }) as unknown as PetRouteDeps;

/** 调一次该分支；`defaultFile` 换掉即模拟内置默认缺失。 */
function call(method: string, defaultFile = DEFAULT_FILE): Promise<RouteResult | undefined> {
  return handleConfigRoutes(deps(defaultFile), {
    url: new URL('http://localhost/dsh-pet-7340/config/defaults'),
    rest: 'config/defaults',
    method,
  });
}

describe('GET /config/defaults', () => {
  test('返回内置默认：200 + { main }，main 是已填满的配置条目', async () => {
    const result = await call('GET');
    assert.ok(result !== undefined && result.kind === 'json');
    assert.equal(result.status, 200);
    const body = result.obj as { main?: Record<string, unknown> };
    assert.equal(typeof body.main, 'object', '响应顶层键应是条目名 main');
    assert.equal(typeof body.main?.physics, 'object', '物理参数应随默认配置一起返回');
  });

  test('非 GET → 405，不落到写路径', async () => {
    const result = await call('POST');
    assert.ok(result !== undefined && result.kind === 'json');
    assert.equal(result.status, 405);
  });

  test('内置默认缺失 → 200 + generate-error，不把异常抛给上层', async () => {
    const result = await call('GET', 'X:/nonexistent/config.jsonc');
    assert.ok(result !== undefined && result.kind === 'json');
    assert.equal(result.status, 200);
    assert.equal((result.obj as { reason?: string }).reason, 'generate-error');
  });
});
