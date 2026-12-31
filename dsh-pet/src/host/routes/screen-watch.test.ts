/**
 * `GET/POST /screen-watch` 契约：读开关、写开关（只改 auto.enabled）、坏请求拒绝。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PetRouteDeps, RouteInput } from './types.ts';
import { handleScreenWatchRoutes } from './screen-watch.ts';

function input(method: string, body?: unknown): RouteInput {
  return {
    url: new URL('http://127.0.0.1/dsh-pet-7340/screen-watch'),
    rest: 'screen-watch',
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

function jsonBody(result: Awaited<ReturnType<typeof handleScreenWatchRoutes>>): Record<string, unknown> {
  assert.equal(result?.kind, 'json');
  return (result as { obj: Record<string, unknown> }).obj;
}

describe('GET/POST /screen-watch', () => {
  test('缺文件 GET 返回 enabled: true；POST false 后 GET 为 false', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-swr-'));
    try {
      const deps = { userRoot: dir } as unknown as PetRouteDeps;
      assert.deepEqual(jsonBody(await handleScreenWatchRoutes(deps, input('GET'))), { ok: true, enabled: true });
      assert.deepEqual(jsonBody(await handleScreenWatchRoutes(deps, input('POST', { enabled: false }))), {
        ok: true,
        enabled: false,
      });
      assert.deepEqual(jsonBody(await handleScreenWatchRoutes(deps, input('GET'))), { ok: true, enabled: false });
      const onDisk = JSON.parse(await readFile(join(dir, 'screen-watch.json'), 'utf8'));
      assert.equal(onDisk.auto.enabled, false);
      assert.equal(onDisk.auto.minIntervalMinutes, 10);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('POST 非布尔 / 坏 JSON → bad-request / invalid-json；错误方法 → 405', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-swr-'));
    try {
      const deps = { userRoot: dir } as unknown as PetRouteDeps;
      const nonBool = jsonBody(await handleScreenWatchRoutes(deps, input('POST', { enabled: 'false' })));
      assert.equal(nonBool.ok, false);
      assert.equal(nonBool.reason, 'bad-request');

      const badJson = await handleScreenWatchRoutes(deps, {
        url: new URL('http://127.0.0.1/dsh-pet-7340/screen-watch'),
        rest: 'screen-watch',
        method: 'POST',
        body: '{broken',
      });
      assert.equal(badJson?.kind, 'json');
      assert.equal((badJson as { status?: number }).status, 400);

      const wrongMethod = jsonBody(await handleScreenWatchRoutes(deps, input('DELETE')));
      assert.equal(wrongMethod.reason, 'method-not-allowed');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('非 screen-watch 路径不处理（返回 undefined）', async () => {
    const deps = { userRoot: 'x' } as unknown as PetRouteDeps;
    const result = await handleScreenWatchRoutes(deps, {
      url: new URL('http://127.0.0.1/dsh-pet-7340/config'),
      rest: 'config',
      method: 'GET',
    });
    assert.equal(result, undefined);
  });
});
