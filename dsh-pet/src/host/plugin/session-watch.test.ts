/**
 * 工作状态监听的完成态闸门与非终态兜底（src/host/plugin/session-watch.ts）的接线测试。
 *
 * 钉住：子代理普通事件照常写入、完成时不写 success 并清条目；主会话完成态在同步阶段不落库；
 * 还有后台活时暂不写完成态，待后台活静默结束后周期复查清回空闲；非终态超 5 分钟无推进事件由看门狗回收（不误清 waiting）；
 * 无关杂项事件不打断待判定，插件卸载后全部定时器清零。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { registerSessionWatch } from './session-watch.ts';

/** 一条「对话完成」收尾事件。 */
const COMPLETED = { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } };

/** 一条工具结果事件：先把档位压到 result，模拟完成前的最后一个真实事件。 */
const TOOL_RESULT = { type: 'tool/result', seq: 2, data: {} };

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
    notifyActivityTimers: new Map(),
    publishWorkStatus: () => {
      published += 1;
    },
    pushNotifyFrame: () => {},
    scheduleCompletionNotify: () => {},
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

  test('还有活随后静默结束（无后续回合）：复查确认无活后清掉 working 条目，不补写 success（issue #475）', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const activity: unknown[] = [{ kind: 'subagent' }];
    const h = make(activity);
    const session = { header: { id: 's1' } };

    h.emit(session, { type: 'tool/call', seq: 2, data: { name: 'delegate_work' } });
    assert.equal(h.states.get('s1'), 'working');

    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(h.states.get('s1'), 'working', '后台子任务仍在跑时保持 working');

    activity.length = 0;
    t.mock.timers.tick(5000);
    await settle();

    assert.equal(h.states.has('s1'), false, '后台子任务结束后应自动清掉陈旧条目回空闲');
    assert.deepEqual(h.cleaned, [], '不走 success 终态庆祝');
  });

  test('非终态长期无新事件：超时看门狗自动清掉陈旧 working/thinking/result，但不误清 waiting（issue #475）', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make();
    const sWorking = { header: { id: 's-work' } };
    const sWaiting = { header: { id: 's-wait' } };

    h.emit(sWorking, { type: 'tool/call', seq: 1, data: { name: 'bash' } });
    h.emit(sWaiting, { type: 'approval/asked', seq: 1, data: {} });
    assert.equal(h.states.get('s-work'), 'working');
    assert.equal(h.states.get('s-wait'), 'waiting');

    // 中途收到 todo/write 等辅助事件应续期看门狗
    t.mock.timers.tick(4 * 60 * 1000);
    h.emit(sWorking, { type: 'todo/write', seq: 2, data: { todos: [{ status: 'in_progress', content: '仍在跑' }] } });
    t.mock.timers.tick(2 * 60 * 1000);
    assert.equal(h.states.get('s-work'), 'working', '有事件续期时尚未超时');

    // 距最后一次事件满 5 分钟无任何后续事件 → 清掉 working，保留等用户操作的 waiting
    t.mock.timers.tick(3 * 60 * 1000);
    await settle();
    await settle();
    assert.equal(h.states.has('s-work'), false, '非终态超过 5 分钟无事件应自动回收');
    assert.equal(h.states.get('s-wait'), 'waiting', 'waiting 等用户交互，不应被工作态看门狗误清');
  });

  test('后台复查期间收到无关杂项事件：不打断 5s 复查回收，也不给看门狗无限续命', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const activity: unknown[] = [{ kind: 'subagent' }];
    const h = make(activity);
    const session = { header: { id: 's1' } };

    h.emit(session, { type: 'tool/call', seq: 2, data: { name: 'delegate_work' } });
    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(h.states.get('s1'), 'working');

    // 宿主发来与工作状态无关的元数据事件：既不应作废正在进行的后台复查，也不应续期看门狗
    const s2 = { header: { id: 's2' } };
    h.emit(s2, { type: 'tool/call', seq: 1, data: { name: 'bash' } });

    h.emit(session, { type: 'session/title-updated', seq: 4, data: {} });
    activity.length = 0;
    t.mock.timers.tick(5000);
    await settle();

    assert.equal(h.states.has('s1'), false, '无关杂项事件不应打断 5s 后台复查回收');

    t.mock.timers.tick(4 * 60 * 1000);
    h.emit(s2, { type: 'session/title-updated', seq: 2, data: {} });
    t.mock.timers.tick(60 * 1000);
    await settle();
    await settle();
    assert.equal(h.states.has('s2'), false, '无关杂项事件不应给看门狗续命');
  });

  test('看门狗到期先复核 turn 活动：Agent 仍在回合中就续期，不再误清成空闲；turn 结束后照旧清掉', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const activity: unknown[] = [{ kind: 'turn' }];
    const h = make(activity);
    const s1 = { header: { id: 's-turn' } };

    h.emit(s1, { type: 'tool/call', seq: 1, data: { name: 'bash' } });
    assert.equal(h.states.get('s-turn'), 'working');

    // 长回合静默超过 5 分钟，但 workspace/session-activity 仍报 turn（Agent 还在跑）→ 必须续期
    t.mock.timers.tick(5 * 60 * 1000);
    await settle();
    await settle();
    assert.equal(h.states.get('s-turn'), 'working', 'turn 仍在跑时看门狗不应把工作态清成空闲');

    // 再静默 4 分钟：续期后的看门狗还没到点，仍保持 working
    t.mock.timers.tick(4 * 60 * 1000);
    await settle();
    assert.equal(h.states.get('s-turn'), 'working');

    // 又一个 5 分钟到期、这次 turn 已经消失 → 照旧清掉
    activity.length = 0;
    t.mock.timers.tick(5 * 60 * 1000);
    await settle();
    await settle();
    assert.equal(h.states.has('s-turn'), false, 'turn 结束后到期复核应照旧清掉');
  });

  test('卸载执行 cleanup 后：非终态看门狗与后台复查定时器全部停掉', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const activity: unknown[] = [{ kind: 'subagent' }];
    const h = make(activity);
    const s1 = { header: { id: 's1' } };
    const s2 = { header: { id: 's2' } };

    h.emit(s1, { type: 'tool/call', seq: 1, data: { name: 'bash' } });
    h.emit(s1, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();

    h.emit(s2, { type: 'tool/call', seq: 1, data: { name: 'read' } });
    const publishedBeforeDispose = h.published();

    for (const fn of h.cleanups) fn();
    activity.length = 0;
    t.mock.timers.tick(6 * 60 * 1000);
    await settle();

    assert.equal(h.published(), publishedBeforeDispose, '卸载后任何定时器都不应再触发发布');
  });
});
