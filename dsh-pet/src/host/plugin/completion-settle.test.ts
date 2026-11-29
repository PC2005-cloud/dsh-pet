/**
 * 完成态延迟判定（src/host/plugin/completion-settle.ts）的行为测试。
 *
 * 钉住：空闲才 commit；有活什么都不做；任何后续事件作废旧判定；await 期间来事件也不能补写；
 * dispose 后不再生效；判据抛错按放行处理。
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
});
