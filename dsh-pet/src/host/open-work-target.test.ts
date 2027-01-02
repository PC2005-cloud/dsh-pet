/**
 * 工作目标协议注册表的行为测试：注册/注销、重复与非法定义，以及按 protocol 执行处理器。
 *
 * 只测注册表与执行结论；HTTP 接线由路由测试覆盖。
 */
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  listOpenWorkTargets,
  openWorkTarget,
  registerOpenWorkTarget,
  resetOpenWorkTargets,
  type OpenWorkTargetDefinition,
} from './open-work-target.ts';

describe('open-work-target —— 协议注册表与执行', () => {
  afterEach(() => resetOpenWorkTargets());

  test('注册后进入目录，注销后移除', () => {
    const dispose = registerOpenWorkTarget({ protocol: 'demo', open: () => undefined });
    try {
      assert.deepEqual(listOpenWorkTargets(), { protocols: ['demo'] });
    } finally {
      dispose();
    }
    assert.deepEqual(listOpenWorkTargets(), { protocols: [] });
  });

  test('非法定义和重复协议都会被拒绝', () => {
    for (const invalid of [
      null,
      {},
      { protocol: 'Demo', open: () => undefined },
      { protocol: 'a/b', open: () => undefined },
      { protocol: 'demo', open: 42 },
    ]) {
      assert.throws(() => registerOpenWorkTarget(invalid as unknown as OpenWorkTargetDefinition), TypeError);
    }
    const dispose = registerOpenWorkTarget({ protocol: 'demo', open: () => undefined });
    try {
      assert.throws(() => registerOpenWorkTarget({ protocol: 'demo', open: () => undefined }), /已被注册/);
    } finally {
      dispose();
    }
  });

  test('迟到的注销不会删掉后来注册的同协议处理器', () => {
    const first = registerOpenWorkTarget({ protocol: 'demo', open: () => undefined });
    first();
    const second = registerOpenWorkTarget({ protocol: 'demo', open: () => undefined });
    try {
      first();
      assert.deepEqual(listOpenWorkTargets(), { protocols: ['demo'] });
    } finally {
      second();
    }
  });

  test('openWorkTarget：未注册协议 → unsupported，不抛错', async () => {
    assert.deepEqual(await openWorkTarget('missing', 'target-1'), {
      ok: false,
      reason: 'unsupported',
      message: '未注册工作目标协议：missing',
    });
  });

  test('openWorkTarget：把 id 交给匹配处理器，成功返回 ok', async () => {
    const seen: string[] = [];
    const dispose = registerOpenWorkTarget({
      protocol: 'demo',
      open: ({ id }) => {
        seen.push(id);
      },
    });
    try {
      assert.deepEqual(await openWorkTarget('demo', 'target-1'), { ok: true });
      assert.deepEqual(seen, ['target-1']);
    } finally {
      dispose();
    }
  });

  test('openWorkTarget：处理器拒绝或抛错 → generate-error', async () => {
    const rejecting = registerOpenWorkTarget({
      protocol: 'rejecting',
      open: async () => {
        throw new Error('无法打开');
      },
    });
    const throwing = registerOpenWorkTarget({
      protocol: 'throwing',
      open: () => {
        throw new Error('同步失败');
      },
    });
    try {
      assert.deepEqual(await openWorkTarget('rejecting', 'target-1'), {
        ok: false,
        reason: 'generate-error',
        message: '无法打开',
      });
      assert.deepEqual(await openWorkTarget('throwing', 'target-2'), {
        ok: false,
        reason: 'generate-error',
        message: '同步失败',
      });
    } finally {
      rejecting();
      throwing();
    }
  });
});
