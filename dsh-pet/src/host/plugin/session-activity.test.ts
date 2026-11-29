/**
 * 活动判据（src/host/plugin/session-activity.ts）的契约测试。
 *
 * 钉住两件事：判据只认 job/subagent 两族，schedule 绑定不算在跑；判据不可用（无 waterfall、抛错）一律放行。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { ACTIVITY_GATE_DELAY_MS, hasRunningWork } from './session-activity.ts';
import { hasBlockingActivity } from '../notify-events.ts';

/** 造一个只带 waterfall 的伪 ctx。 */
function ctxWith(waterfall: unknown): never {
  return { waterfall } as never;
}

describe('hasRunningWork —— 活动判据', () => {
  test('子代理 / 后台任务 → true；活跃提醒（schedule）绑定 → false', async () => {
    for (const kind of ['subagent', 'job']) {
      assert.equal(
        await hasRunningWork(
          ctxWith(async () => [{ kind }]),
          's1',
        ),
        true,
        kind,
      );
    }
    assert.equal(
      await hasRunningWork(
        ctxWith(async () => [{ kind: 'schedule' }]),
        's1',
      ),
      false,
      'schedule 是绑定，不是运行中',
    );
  });

  test('只有 turn 或空数组 → false', async () => {
    assert.equal(
      await hasRunningWork(
        ctxWith(async () => [{ kind: 'turn' }]),
        's1',
      ),
      false,
    );
    assert.equal(
      await hasRunningWork(
        ctxWith(async () => []),
        's1',
      ),
      false,
    );
  });

  test('没有 waterfall → false（放行）', async () => {
    assert.equal(await hasRunningWork({} as never, 's1'), false);
  });

  test('查询抛错 → false（放行）', async () => {
    const ctx = ctxWith(async () => {
      throw new Error('boom');
    });
    assert.equal(await hasRunningWork(ctx, 's1'), false);
  });

  test('把会话 id 原样传给 workspace/session-activity', async () => {
    const calls: unknown[] = [];
    const ctx = ctxWith(async (name: string, request: unknown) => {
      calls.push([name, request]);
      return [];
    });
    await hasRunningWork(ctx, 's9');
    assert.deepEqual(calls, [['workspace/session-activity', { sessionId: 's9' }]]);
  });

  test('延迟与活动判据共用同一个 1.5s', () => {
    assert.equal(ACTIVITY_GATE_DELAY_MS, 1500);
    assert.equal(hasBlockingActivity([{ kind: 'job' }]), true);
    assert.equal(hasBlockingActivity([{ kind: 'schedule' }]), false);
  });
});
