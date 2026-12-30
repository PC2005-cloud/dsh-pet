/**
 * `POST /anim-download` 路由契约：路径匹配、方法限制与下载结果到 HTTP 回执的映射。
 *
 * 下载由注入的 `downloadAnimations` 替身返回，不触碰文件与网络。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AnimationDownloadOutcome } from '../animation-download.ts';
import { handleAnimDownloadRoutes } from './anim-download.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';

/** 造一个记录是否被调用的路由依赖。 */
function makeDeps(outcome: AnimationDownloadOutcome): { deps: PetRouteDeps; calls: number[] } {
  const calls: number[] = [];
  const deps = {
    downloadAnimations: async () => {
      calls.push(calls.length + 1);
      return outcome;
    },
  } as unknown as PetRouteDeps;
  return { deps, calls };
}

/** 一次 /anim-download 请求。 */
function input(overrides: Partial<RouteInput> = {}): RouteInput {
  return {
    url: new URL('http://127.0.0.1/dsh-pet-7340/anim-download'),
    rest: 'anim-download',
    method: 'POST',
    ...overrides,
  };
}

/** 取 JSON 应答。 */
function json(result: Awaited<ReturnType<typeof handleAnimDownloadRoutes>>): {
  status: number;
  obj: Record<string, unknown>;
} {
  assert.equal(result?.kind, 'json');
  return result as { status: number; obj: Record<string, unknown> };
}

describe('/anim-download —— 匹配与方法', () => {
  test('其它路径 → 交回分发器，不调用下载', async () => {
    const { deps, calls } = makeDeps({ ok: true, status: 'already-complete', written: 0 });
    assert.equal(await handleAnimDownloadRoutes(deps, input({ rest: 'other' })), undefined);
    assert.deepEqual(calls, []);
  });

  test('非 POST → 405 且不调用下载', async () => {
    const { deps, calls } = makeDeps({ ok: true, status: 'already-complete', written: 0 });
    const result = json(await handleAnimDownloadRoutes(deps, input({ method: 'GET' })));
    assert.equal(result.status, 405);
    assert.deepEqual(result.obj, { ok: false, reason: 'method-not-allowed', message: 'method not allowed' });
    assert.deepEqual(calls, []);
  });
});

describe('/anim-download —— 返回映射', () => {
  test('POST 已完整 → 200 原样返回 already-complete', async () => {
    const { deps, calls } = makeDeps({ ok: true, status: 'already-complete', written: 0 });
    const result = json(await handleAnimDownloadRoutes(deps, input()));
    assert.equal(result.status, 200);
    assert.deepEqual(result.obj, { ok: true, status: 'already-complete', written: 0 });
    assert.deepEqual(calls, [1]);
  });

  test('POST 补齐成功 → 200 带 downloaded 与 written', async () => {
    const { deps } = makeDeps({ ok: true, status: 'downloaded', written: 3 });
    const result = json(await handleAnimDownloadRoutes(deps, input()));
    assert.equal(result.status, 200);
    assert.deepEqual(result.obj, { ok: true, status: 'downloaded', written: 3 });
  });

  test('POST 业务失败 → 仍是 200，返回 ok:false、reason、message', async () => {
    const { deps } = makeDeps({ ok: false, reason: 'download-failed', message: '动画包下载失败' });
    const result = json(await handleAnimDownloadRoutes(deps, input()));
    assert.equal(result.status, 200);
    assert.deepEqual(result.obj, { ok: false, reason: 'download-failed', message: '动画包下载失败' });
  });
});
