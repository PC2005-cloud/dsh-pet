/**
 * 完成态延迟判定（src/host/plugin/completion-settle.ts）的行为测试。
 *
 * 钉住：空闲才 commit；未提供回收回调时有活什么都不做；提供回收回调时周期复查并在空闲后静默回收；
 * 单调代际防 forget+schedule ABA 竞态；await 期间来新事件或 dispose 均不误触发；判据抛错按无活放行。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createCompletionSettle } from './completion-settle.ts';

/** 等异步那一拍跑完（定时器是假时钟，microtask 仍是真的）。 */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('createCompletionSettle —— 完成态延迟判定', () => {
  test('空闲：延迟后 commit 一次', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.schedule('s1', () => commits.push('s1'));
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, ['s1']);
  });

  test('有活：不 commit（不写、不清理、不补发）', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => true });

    judge.schedule('s1', () => commits.push('s1'));
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, []);
  });

  test('同会话后到覆盖先到：只 commit 最后一次', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.schedule('s1', () => commits.push('first'));
    judge.schedule('s1', () => commits.push('second'));
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, ['second']);
  });

  test('invalidate 之后不 commit', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.schedule('s1', () => commits.push('s1'));
    judge.invalidate('s1');
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, []);
  });

  test('await 期间来了新事件：不 commit', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    let resolveWork: (busy: boolean) => void = () => {};
    const gate = new Promise<boolean>((resolve) => {
      resolveWork = resolve;
    });
    const judge = createCompletionSettle({ hasRunningWork: () => gate });

    judge.schedule('s1', () => commits.push('s1'));
    t.mock.timers.tick(1500);
    await settle(); // 进入 await
    judge.invalidate('s1');
    resolveWork(false);
    await settle();
    await settle();

    assert.deepEqual(commits, []);
  });

  test('dispose 后不再生效', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.schedule('s1', () => commits.push('s1'));
    judge.dispose();
    t.mock.timers.tick(1500);
    await settle();
    judge.schedule('s2', () => commits.push('s2'));
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, []);
  });

  test('判据抛错按放行：commit', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({
      hasRunningWork: async () => {
        throw new Error('boom');
      },
    });

    judge.schedule('s1', () => commits.push('s1'));
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, ['s1']);
  });

  test('有活判定结束后释放代际：同一会话再挂一次仍能 commit', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    let busy = true;
    const judge = createCompletionSettle({ hasRunningWork: async () => busy });

    judge.schedule('s1', () => commits.push('first'));
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(commits.length, 0, '有活时先不写');

    busy = false;
    judge.schedule('s1', () => commits.push('second'));
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, ['second'], '释放后重新挂起仍要能落定');
  });

  test('forget：清掉待判定，不再 commit', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.schedule('s1', () => commits.push('s1'));
    judge.forget('s1');
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(commits.length, 0);
  });

  test('有活后变空闲：不补发 commit，而是在复查确认空闲后走 onSettledAfterBusy', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const settledAfterBusy: string[] = [];
    let busy = true;
    const judge = createCompletionSettle({ hasRunningWork: async () => busy, recheckMs: 5000 });

    judge.schedule(
      's1',
      () => commits.push('s1'),
      () => settledAfterBusy.push('s1'),
    );
    t.mock.timers.tick(1500);
    await settle();
    assert.deepEqual(commits, []);
    assert.deepEqual(settledAfterBusy, [], '后台活仍在跑时不提前回收');

    t.mock.timers.tick(5000);
    await settle();
    assert.deepEqual(settledAfterBusy, [], '复查时仍有活，继续等待');

    busy = false;
    t.mock.timers.tick(5000);
    await settle();
    assert.deepEqual(commits, [], '旧回合绝不补发完成态');
    assert.deepEqual(settledAfterBusy, ['s1'], '后台活全部结束后触发静默回收');
  });

  test('有活复查期间来了新事件：invalidate 取消复查，不再误触发回收', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const settledAfterBusy: string[] = [];
    let busy = true;
    const judge = createCompletionSettle({ hasRunningWork: async () => busy, recheckMs: 5000 });

    judge.schedule(
      's1',
      () => {},
      () => settledAfterBusy.push('s1'),
    );
    t.mock.timers.tick(1500);
    await settle();

    busy = false;
    judge.invalidate('s1');
    t.mock.timers.tick(5000);
    await settle();

    assert.deepEqual(settledAfterBusy, []);
  });

  test('首次 await 期间 forget 后立即重新 schedule：旧 await 返回绝不能误触发或覆盖新回合（防代际 ABA）', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const resolvers: Array<(busy: boolean) => void> = [];
    const judge = createCompletionSettle({
      hasRunningWork: () =>
        new Promise<boolean>((resolve) => {
          resolvers.push(resolve);
        }),
    });

    judge.schedule('s1', () => commits.push('old'));
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(resolvers.length, 1);

    // 旧 await 尚未返回：会话被 forget 清掉后立刻挂上新一轮判定
    judge.forget('s1');
    judge.schedule('s1', () => commits.push('new'));

    // 旧 await 此刻返回空闲：绝不能误把 old commit 放行或清掉新代际
    resolvers[0](false);
    await settle();
    await settle();
    assert.deepEqual(commits, [], '已作废的旧 await 返回不得误触发 commit');

    // 新回合到点并确认空闲：应正常触发 new
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(resolvers.length, 2);
    resolvers[1](false);
    await settle();
    await settle();
    assert.deepEqual(commits, ['new']);
  });

  test('复查 await 期间 invalidate / dispose 不误触发回收，且复查判据抛错按无活回收', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const settled: string[] = [];
    let mode: 'busy' | 'hang' | 'throw' = 'busy';
    let resolveHang: (busy: boolean) => void = () => {};
    const judge = createCompletionSettle({
      hasRunningWork: () => {
        if (mode === 'busy') return Promise.resolve(true);
        if (mode === 'throw') return Promise.reject(new Error('recheck-boom'));
        return new Promise<boolean>((resolve) => {
          resolveHang = resolve;
        });
      },
      recheckMs: 5000,
    });

    // 1. 复查进入 await 后收到 invalidate：旧复查作废
    judge.schedule(
      's1',
      () => {},
      () => settled.push('s1-invalidated'),
    );
    t.mock.timers.tick(1500);
    await settle();
    mode = 'hang';
    t.mock.timers.tick(5000);
    await settle();
    judge.invalidate('s1');
    resolveHang(false);
    await settle();
    await settle();
    assert.equal(settled.length, 0);

    // 2. 复查判据抛错：按无活静默回收，不永久卡住
    mode = 'busy';
    judge.schedule(
      's2',
      () => {},
      () => settled.push('s2-recovered'),
    );
    t.mock.timers.tick(1500);
    await settle();
    mode = 'throw';
    t.mock.timers.tick(5000);
    await settle();
    await settle();
    assert.deepEqual(settled, ['s2-recovered']);

    // 3. 复查期间 dispose：不再触发
    mode = 'busy';
    judge.schedule(
      's3',
      () => {},
      () => settled.push('s3-disposed'),
    );
    t.mock.timers.tick(1500);
    await settle();
    judge.dispose();
    t.mock.timers.tick(5000);
    await settle();
    assert.deepEqual(settled, ['s2-recovered']);
  });
});
