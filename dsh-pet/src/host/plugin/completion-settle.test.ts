/**
 * 完成态延迟判定（src/host/plugin/completion-settle.ts）的行为测试。
 *
 * 钉住：空闲才 commit；有活保留待收尾；recheck 在排空后执行原提交、忙时继续等；
 * invalidate/forget/dispose 让后续判定失效；await 期间来事件也不能补写；
 * 判据抛错按放行处理。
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

  test('有活后排空：recheck 执行最初的 commit', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    let busy = true;
    const judge = createCompletionSettle({ hasRunningWork: async () => busy });

    judge.schedule('s1', () => commits.push('success'));
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(commits.length, 0);

    busy = false;
    judge.recheck('s1');
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, ['success'], '排空后执行原来挂起的成功收尾');
  });

  test('recheck 仍忙：保留待收尾，下一次 recheck 再判', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    let busy = true;
    const judge = createCompletionSettle({ hasRunningWork: async () => busy });

    judge.schedule('s1', () => commits.push('success'));
    t.mock.timers.tick(1500);
    await settle();

    judge.recheck('s1');
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(commits.length, 0, '仍忙时继续等待');

    busy = false;
    judge.recheck('s1');
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, ['success']);
  });

  test('没有待收尾时 recheck 不生效', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.recheck('s1');
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, []);
  });

  test('recheck 重排尚未执行的初始判定，仍执行原提交', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.schedule('s1', () => commits.push('success'));
    t.mock.timers.tick(1000);
    judge.recheck('s1');
    t.mock.timers.tick(1499);
    await settle();
    assert.equal(commits.length, 0, '重排后从 recheck 起重新计时');
    t.mock.timers.tick(1);
    await settle();

    assert.deepEqual(commits, ['success']);
  });

  test('invalidate 后 recheck 不生效', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.schedule('s1', () => commits.push('success'));
    judge.invalidate('s1');
    judge.recheck('s1');
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, []);
  });

  test('forget 后 recheck 不生效', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.schedule('s1', () => commits.push('success'));
    judge.forget('s1');
    judge.recheck('s1');
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, []);
  });

  test('dispose 后 recheck 不生效', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const commits: string[] = [];
    const judge = createCompletionSettle({ hasRunningWork: async () => false });

    judge.schedule('s1', () => commits.push('success'));
    judge.dispose();
    judge.recheck('s1');
    t.mock.timers.tick(1500);
    await settle();

    assert.deepEqual(commits, []);
  });
});
