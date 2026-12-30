/**
 * 工作状态监听的完成态闸门（src/host/plugin/session-watch.ts）的接线测试。
 *
 * 钉住三件事：子代理的普通事件照常写入、完成时不写 success 并清条目；完成态在同步阶段不落库；
 * 还有活时 1.5s 后保留待收尾、不排终态清理；job/settled 再排检查，排空后正常写入 success。
 * 用假 ctx 直接驱动注册进来的 session/event 处理器。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { registerSessionWatch } from './session-watch.ts';

/** 一条「对话完成」收尾事件。 */
const COMPLETED = { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } };

/** 一条工具结果事件：先把档位压到 result，模拟完成前的最后一个真实事件。 */
const TOOL_RESULT = { type: 'tool/result', seq: 2, data: {} };

/** 一条后台任务结束事件。 */
const JOB_SETTLED = (seq: number): Record<string, unknown> => ({ type: 'job/settled', seq, data: {} });

/** 一条 user/message；kind 即消息来源。 */
const userMessage = (kind: string, seq = 1): Record<string, unknown> => ({
  type: 'user/message',
  seq,
  data: { source: { kind } },
});

/** 等异步那一拍跑完（定时器是假时钟，microtask 仍是真的）。 */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * 造一个最小装配：假 ctx + 假 store，记录写入、发布与清理。
 *
 * @param activity - 活动门返回的活跃族；缺省表示「没有在跑的活」。
 * @param silentEnabled - 自动化任务静默开关的当前值。
 * @returns 记录与驱动入口。
 */
function make(activity: unknown[] = [], silentEnabled = false) {
  const states = new Map<string, string>();
  const cleaned: string[] = [];
  let published = 0;
  const notifyScheduled: string[] = [];
  const notifyRechecks: string[] = [];
  const notifyCancels: string[] = [];
  const handlers: Array<(session: unknown, event: unknown) => void> = [];
  const cleanups: Array<() => void> = [];
  const ctx = {
    on: (_name: string, handler: (session: unknown, event: unknown) => void) => {
      handlers.push(handler);
      return () => {};
    },
    effect: (fn: () => () => void) => {
      cleanups.push(fn());
    },
    waterfall: async () => activity,
  };
  const workStatus = {
    setState: (sessionId: string, state: string) => {
      states.set(sessionId, state);
      return true;
    },
    setTask: () => {},
    has: (sessionId: string) => states.has(sessionId),
    stateOf: (sessionId: string) => states.get(sessionId) ?? null,
    clear: (sessionId: string) => {
      states.delete(sessionId);
    },
  };
  registerSessionWatch({
    ctx,
    isAutomationSilent: () => silentEnabled,
    cancelTerminalCleanup: () => {},
    lastTodoText: new Map(),
    lastReplyText: new Map(),
    cancelCompletionNotify: (sessionId: string) => {
      notifyCancels.push(sessionId);
    },
    clearCompletionNotify: () => {},
    recheckCompletionNotify: (sessionId: string) => {
      notifyRechecks.push(sessionId);
    },
    publishWorkStatus: () => {
      published += 1;
    },
    pushNotifyFrame: () => {},
    scheduleCompletionNotify: (sessionId: string) => {
      notifyScheduled.push(sessionId);
    },
    scheduleTerminalCleanup: (sessionId: string) => {
      cleaned.push(sessionId);
    },
    terminalTimers: new Map(),
    toolsInFlight: new Map(),
    turnFlags: new Map(),
    workStatus,
  } as never);
  const emit = (session: unknown, event: unknown): void => {
    for (const handler of handlers) handler(session, event);
  };
  return {
    states,
    cleaned,
    emit,
    cleanups,
    published: () => published,
    notifyScheduled,
    notifyRechecks,
    notifyCancels,
  };
}

describe('工作状态监听的完成态闸门', () => {
  test('子代理的普通事件照常写入，完成时不写 success 并清掉条目', () => {
    const h = make();
    const subagent = { header: { id: 'sub1', origin: 'subagent' } };

    h.emit(subagent, TOOL_RESULT);
    assert.equal(h.states.get('sub1'), 'result', '子代理的进行中档位照常显示');

    h.emit(subagent, COMPLETED);
    assert.equal(h.states.has('sub1'), false, '完成不写 success，条目也清掉');
    assert.deepEqual(h.cleaned, [], '不排终态清理');
  });

  test('子代理的错误照常写入：只拦 success，其余档位不动', () => {
    const h = make();
    const subagent = { header: { id: 'sub1', origin: 'subagent' } };

    h.emit(subagent, { type: 'turn/end', seq: 3, data: { reason: { kind: 'error' } } });

    assert.equal(h.states.get('sub1'), 'error');
  });

  test('主会话完成：同步阶段不写 success，确认空闲后才写', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make();
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    assert.equal(h.states.get('s1'), 'result');

    h.emit(session, COMPLETED);
    assert.equal(h.states.get('s1'), 'result', '完成态不能在同步阶段落库');

    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success');
    assert.deepEqual(h.cleaned, ['s1']);
  });

  test('还有活：确认后什么都不写，也不排终态清理', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make([{ kind: 'subagent' }]);
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'result', '有活时保持最后一个真实档位');
    assert.deepEqual(h.cleaned, [], '不排终态清理');
  });

  test('后台活动结束：排空后补写 success 并排终态清理', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const activity: unknown[] = [{ kind: 'job' }];
    const h = make(activity);
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(h.states.get('s1'), 'result', '还有活时保持工作档');

    activity.length = 0;
    h.emit(session, JOB_SETTLED(4));
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success', '排空后正常写 success');
    assert.deepEqual(h.cleaned, ['s1'], '成功收尾要排 5 秒后的终态清理');
  });

  test('多个后台任务：最后一个结束后才补写 success', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const activity: unknown[] = [{ kind: 'job' }, { kind: 'job' }];
    const h = make(activity);
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();

    activity.pop();
    h.emit(session, JOB_SETTLED(4));
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(h.states.get('s1'), 'result', '还有任务时保持工作档');

    activity.length = 0;
    h.emit(session, JOB_SETTLED(5));
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success', '最后一个任务结束才补写成功');
    assert.deepEqual(h.cleaned, ['s1']);
  });

  test('后台任务在首个 1.5s 窗口内结束：重排判定并正常收尾', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const activity: unknown[] = [{ kind: 'job' }];
    const h = make(activity);
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    t.mock.timers.tick(500);
    activity.length = 0;
    h.emit(session, JOB_SETTLED(4));
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success', '任务在窗口内结束也要能正常收尾');
    assert.deepEqual(h.cleaned, ['s1']);
  });

  test('等待期间无关元数据事件不取消收尾判定', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make();
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    h.emit(session, { type: 'session/title', seq: 4, data: {} });
    h.emit(session, { type: 'todo/write', seq: 5, data: { todos: [{ status: 'in_progress', content: '保留' }] } });
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success', '元数据事件不打断完成判定');
  });

  test('job/settled 后开始新回合：不清理新回合状态', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const activity: unknown[] = [{ kind: 'subagent' }];
    const h = make(activity);
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();

    activity.length = 0;
    h.emit(session, { type: 'turn/start', seq: 4 });
    h.emit(session, userMessage('user', 5));
    h.emit(session, JOB_SETTLED(6));
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'thinking', '新回合接管，旧的排空判定不能清掉它');
  });

  test('没有等待中的完成判定时 job/settled 被忽略', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const activity: unknown[] = [{ kind: 'job' }];
    const h = make(activity);
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, JOB_SETTLED(4));
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'result', '回合未结束时不触发排空清理');
  });

  test('通知链路：job/settled 触发重查，turn/start 取消待发完成通知', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make();
    const session = { header: { id: 's1' } };

    h.emit(session, COMPLETED);
    assert.deepEqual(h.notifyScheduled, ['s1']);

    h.emit(session, JOB_SETTLED(4));
    assert.deepEqual(h.notifyRechecks, ['s1']);

    h.emit(session, { type: 'turn/start', seq: 5 });
    assert.deepEqual(h.notifyCancels, ['s1']);
  });

  test('回合中止：待判定被清掉，不会补写 success', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make();
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    h.emit(session, { type: 'turn/end', seq: 4, data: { reason: { kind: 'aborted' } } });
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.size, 0, '中止后条目清掉，也不会补写 success');
    assert.deepEqual(h.cleaned, []);
  });

  test('等待期间来了新回合：旧的完成判定作废', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make();
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    h.emit(session, { type: 'turn/start', seq: 4 });
    h.emit(session, userMessage('user', 4));
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'thinking', '新回合已经接管，旧判定不能补写 success');
    assert.deepEqual(h.cleaned, []);
  });

  test('开关开启：定时投递开启的轮次完全静默', () => {
    const h = make([], true);
    const session = { header: { id: 's1' } };

    h.emit(session, { type: 'turn/start', seq: 1 });
    assert.equal(h.states.has('s1'), false, 'turn/start 不再写档位');

    h.emit(session, userMessage('schedule'));
    assert.equal(h.states.has('s1'), false, '静默轮不写任何档位');

    h.emit(session, TOOL_RESULT);
    assert.equal(h.states.has('s1'), false, '静默轮内不写任何档位');

    h.emit(session, COMPLETED);
    assert.equal(h.states.has('s1'), false);
    assert.deepEqual(h.cleaned, [], '不排终态清理');
  });

  test('开关关闭：定时投递轮按普通轮处理', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make([], false);
    const session = { header: { id: 's1' } };

    h.emit(session, { type: 'turn/start', seq: 1 });
    h.emit(session, userMessage('schedule'));
    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success');
  });

  test('手动轮不受影响：轮内后到的定时通知不触发静默', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make([], true);
    const session = { header: { id: 's1' } };

    h.emit(session, { type: 'turn/start', seq: 1 });
    h.emit(session, userMessage('user'));
    h.emit(session, TOOL_RESULT);
    assert.equal(h.states.get('s1'), 'result');

    h.emit(session, userMessage('schedule'));
    assert.equal(h.states.get('s1'), 'result', '并入已有轮次的通知不应清掉档位');

    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success');
  });
});
