/**
 * 任务详情文案的生命周期回归（issue #59）—— 在 handler 层跑真实事件序列，断言 `/work-status` 快照。
 *
 * 为什么单独有这一层：`currentTaskFromTodo` / `WorkStatusStore` 的单测只能证明"纯逻辑算得对"，
 * 而现场症状都出在事件序列 + 生命周期上：
 *   ① 分阶段任务里文案必须随进度走（多个 in_progress 时取最后一个）；
 *   ② 任务结束、之后开一段完全无关的对话，气泡必须不挂旧文案（task 不能是全局粘性字段）。
 * 因此这里用最小 ctx 桩把插件真跑起来（与 routes.test.ts 同一套桩思路），发一串真事件，再 GET 端点
 * 读快照——修坏了就会在这条测试上响。每个用例都 apply() 一个全新实例，避免用例之间互相影响。
 *
 * 跑法：node --experimental-strip-types --test src/host/work-status-lifecycle.test.ts
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Writable } from 'node:stream';

import { apply } from './index.ts';

/** 工作状态快照（= S 里 sections.workStatus 的 data；ts 已由叶子 counter 取代，不再出现） */
type Snapshot = { state: string | null; task: string | null };
type Listener = (session: unknown, event: unknown) => void;
/** 一个插件的测试实例：发事件 + 读快照 + 收尾 */
type Harness = {
  emit: (sessionId: string, event: Record<string, unknown>) => void;
  snapshot: () => Promise<Snapshot>;
  dispose: () => void;
};

let dir = '';
let savedHome: string | undefined;
let savedElectron: string | undefined;
/** 本文件建过的全部实例（after 里统一释放：apply() 现在会起常驻的余额周期定时器） */
const harnesses: Harness[] = [];

/** 最小响应桩：writeHead 记状态码，Writable 收集 body */
class FakeRes extends Writable {
  declare status: number;
  declare chunks: Buffer[];
  constructor() {
    super();
    this.status = 0;
    this.chunks = [];
  }
  writeHead(status: number): this {
    this.status = status;
    return this;
  }
  _write(chunk: Buffer, _enc: BufferEncoding, cb: () => void): void {
    this.chunks.push(Buffer.from(chunk));
    cb();
  }
}

/** 起一个全新的插件实例（每个用例一份，用例之间零串扰） */
function setup(opts?: { waterfall?: () => Promise<unknown[]> }): Harness {
  let handler: ((req: unknown, res: unknown) => Promise<void>) | undefined;
  const listeners: Listener[] = [];
  const disposers: Array<() => void> = [];
  const noop = (): void => {};
  apply({
    // 对外 Cordis 服务（ctx.provide）：与 DSH 一致，返回释放函数
    provide: () => noop,
    effect: (fn: () => unknown) => {
      try {
        const ret = fn();
        if (typeof ret === 'function') disposers.push(ret as () => void);
        return ret;
      } catch {
        /* 源码形态下内置配置不可达，refreshDesktop 会抛给调用方——这里吞掉，不影响监听注册 */
      }
    },
    on: (name: string, cb: Listener) => {
      if (name === 'session/event') listeners.push(cb);
      return noop;
    },
    ...(opts?.waterfall ? { waterfall: opts.waterfall } : {}),
    webServer: { register: (spec: { handler: typeof handler }) => ((handler = spec.handler), noop) },
    commands: { register: () => noop },
    logger: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} },
    agentDefaultModel: { currentSelection: () => undefined },
    credentials: { resolve: async () => undefined },
  });
  assert.ok(handler, 'apply() 应注册 /dsh-pet-7340 prefix handler');
  assert.ok(listeners.length > 0, 'apply() 应监听 session/event');

  const harness: Harness = {
    emit: (sessionId, event) => {
      // 同时喂给 work-status 与 notify 两个监听者，与宿主行为一致
      for (const l of listeners) l({ header: { id: sessionId } }, event);
      // 真实回合里 turn/start 之后紧接着本轮用户消息；补上，避免每个用例手写。
      if ((event as { type?: string }).type === 'turn/start') {
        const seq = Number((event as { seq?: number }).seq ?? 0);
        for (const l of listeners) {
          l({ header: { id: sessionId } }, { type: 'user/message', seq, data: { source: { kind: 'user' } } });
        }
      }
    },
    snapshot: () =>
      new Promise<Snapshot>((done) => {
        const res = new FakeRes();
        res.on('finish', () => {
          // 快照现在住在 S 的 sections.workStatus 叶子里（/work-status 端点已删）：
          // 读它同时也是对"事件 → 写 S → /state 可读"这条新链路的端到端验证。
          const body = JSON.parse(Buffer.concat(res.chunks).toString('utf8')) as {
            sections?: { workStatus?: { data?: Snapshot | null } };
          };
          done(body.sections?.workStatus?.data ?? { state: null, task: null });
        });
        void handler?.({ method: 'GET', url: '/dsh-pet-7340/state', on: noop }, res);
      }),
    dispose: () => {
      // 插件收尾：清掉待执行的定时器（终态清理 60s；余额周期刷新是常驻的）——
      // 不释放的话测试进程跑完不退出。splice 先取走再执行：重复 dispose 是安全的空操作。
      for (const d of disposers.splice(0).reverse()) {
        try {
          d();
        } catch {
          /* 收尾失败不影响断言 */
        }
      }
    },
  };
  harnesses.push(harness);
  return harness;
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-pet-workstatus-'));
  savedHome = process.env.DSH_HOME;
  savedElectron = process.env.DSH_PET_ELECTRON_PATH;
  process.env.DSH_HOME = join(dir, 'home');
  // 命中一个已存在的文件：桌面 Helper 无论走哪条分支都不会真的下载/拉起
  process.env.DSH_PET_ELECTRON_PATH = process.execPath;
});

after(() => {
  // 每个用例都 apply() 过一个全新实例：统一在这里释放（否则余额周期定时器等常驻句柄
  // 会把测试进程拖住不退出）。用例里也可以自行 dispose()，重复调用是安全的。
  for (const h of harnesses.splice(0)) h.dispose();
  if (savedHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedHome;
  if (savedElectron === undefined) delete process.env.DSH_PET_ELECTRON_PATH;
  else process.env.DSH_PET_ELECTRON_PATH = savedElectron;
  rmSync(dir, { recursive: true, force: true });
});

const TURN_START = (seq: number): Record<string, unknown> => ({ type: 'turn/start', seq, data: { turn: seq } });
const TOOL_CALL = (seq: number): Record<string, unknown> => ({ type: 'tool/call', seq, data: { name: 'read' } });
const TURN_END = (seq: number, kind: string): Record<string, unknown> => ({
  type: 'turn/end',
  seq,
  data: { reason: { kind } },
});
const TODO = (seq: number, ...items: Array<[string, string]>): Record<string, unknown> => ({
  type: 'todo/write',
  seq,
  data: { todos: items.map(([status, content]) => ({ status, content })) },
});

/** 等异步那一拍跑完（完成态延迟判定在定时器回调里再 await 一次活动查询）。 */
const settleAsync = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const DETAILED_CALL = (seq: number, callId: string | undefined, file: string): Record<string, unknown> => ({
  type: 'tool/call',
  seq,
  data: { name: 'read', callId, arguments: JSON.stringify({ file_path: file }) },
});
/** 结果事件的调用标识在 `message.source.callId`（`ToolMessageSource` 必带），`toolCallId` 同时存一份。 */
const TOOL_RESULT = (seq: number, callId?: string): Record<string, unknown> => ({
  type: 'tool/result',
  seq,
  data: { message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId } },
});

describe('并行工具的详情与调用对应', () => {
  test('无详情工具返回时保留仍在执行的文件操作，全部结束后恢复最新 todo', async (t) => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const h = setup();
    t.after(h.dispose);
    h.emit('s', TURN_START(1));
    h.emit('s', TODO(2, ['in_progress', '原清单']));
    h.emit('s', DETAILED_CALL(3, 'read-A', 'active.ts'));
    h.emit('s', { type: 'tool/call', seq: 4, data: { name: 'get_goal', callId: 'goal-B', arguments: '{}' } });
    now += 6000; // 越过原有档位缓冲，直接验证最终可见状态
    h.emit('s', TOOL_RESULT(5, 'goal-B'));
    assert.equal((await h.snapshot()).state, 'working', '无详情工具结束不该结束工作档');
    assert.match((await h.snapshot()).task ?? '', /active\.ts/, '仍在跑的文件操作应留在气泡上');
    h.emit('s', TODO(6, ['in_progress', '最新清单']));
    assert.match((await h.snapshot()).task ?? '', /active\.ts/, 'todo 不该盖掉仍在跑的详情');
    now += 6000;
    h.emit('s', TOOL_RESULT(7, 'read-A'));
    assert.deepEqual(
      await h.snapshot(),
      { state: 'result', task: '最新清单', sessionId: 's' },
      '全部结束后应回落到最新 todo',
    );
  });

  test('最后开始的工具先完成时，立即显示另一项仍在执行的操作', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('s', TURN_START(1));
    h.emit('s', DETAILED_CALL(2, 'read-A', 'active.ts'));
    h.emit('s', DETAILED_CALL(3, 'read-B', 'finished.ts'));
    h.emit('s', TOOL_RESULT(4, 'read-B'));
    assert.equal((await h.snapshot()).state, 'working', '还有活没完应保持工作档');
    assert.match((await h.snapshot()).task ?? '', /active\.ts/, '气泡不该继续显示已完成的那个操作');
  });

  test('先开始的工具先完成时，剩余操作继续显示工作状态', async (t) => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const h = setup();
    t.after(h.dispose);
    h.emit('s', TURN_START(1));
    h.emit('s', DETAILED_CALL(2, 'read-A', 'finished.ts'));
    h.emit('s', DETAILED_CALL(3, 'read-B', 'active.ts'));
    now += 6000;
    h.emit('s', TOOL_RESULT(4, 'read-A'));
    assert.equal((await h.snapshot()).state, 'working', '先完成一个不代表全部结束');
    assert.match((await h.snapshot()).task ?? '', /active\.ts/, '应切到仍在执行的那一项');
  });

  test('未知和重复结果不能移除其他调用的详情', async (t) => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const h = setup();
    t.after(h.dispose);
    h.emit('s', TURN_START(1));
    h.emit('s', DETAILED_CALL(2, 'read-A', 'finished.ts'));
    h.emit('s', DETAILED_CALL(3, 'read-B', 'active.ts'));
    h.emit('s', TOOL_RESULT(4, 'read-A'));
    now += 6000;
    for (const [seq, id] of [
      [5, 'read-A'],
      [6, 'unknown'],
    ] as const) {
      h.emit('s', TOOL_RESULT(seq, id));
      assert.equal((await h.snapshot()).state, 'working', `${id} 是重复或未知结果，不该结束工作档`);
      assert.match((await h.snapshot()).task ?? '', /active\.ts/, `${id} 不该移除别的调用的详情`);
    }
  });

  test('不同会话可以使用相同的调用标识', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('a', TURN_START(1));
    h.emit('a', DETAILED_CALL(2, 'same-id', 'first.ts'));
    h.emit('b', TURN_START(3));
    h.emit('b', DETAILED_CALL(4, 'same-id', 'second.ts'));
    h.emit('b', TOOL_RESULT(5, 'same-id'));
    assert.equal((await h.snapshot()).state, 'working', 'b 会话还有活，不应回落到完成档');
    assert.match((await h.snapshot()).task ?? '', /first\.ts/, 'a 会话的详情不该被 b 的同名标识删掉');
  });

  for (const interrupted of [false, true]) {
    test(`${interrupted ? '回合中断后' : '新回合开始时'}清理上一轮未完成的工具`, async (t) => {
      let now = Date.now();
      t.mock.method(Date, 'now', () => now);
      const h = setup();
      t.after(h.dispose);
      h.emit('s', TURN_START(1));
      h.emit('s', DETAILED_CALL(2, 'old', 'old.ts'));
      if (interrupted) h.emit('s', TURN_END(3, 'aborted'));
      h.emit('s', TURN_START(4));
      h.emit('s', DETAILED_CALL(5, 'new', 'new.ts'));
      now += 6000;
      h.emit('s', TOOL_RESULT(6, 'new'));
      assert.deepEqual(
        await h.snapshot(),
        { state: 'result', task: null, sessionId: 's' },
        '上一轮未完成的条目不该被带到这一轮',
      );
    });
  }

  test('缺少调用标识的结果只释放无标识调用，不影响已识别的工具', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('s', TURN_START(1));
    h.emit('s', DETAILED_CALL(2, 'identified', 'active.ts'));
    h.emit('s', DETAILED_CALL(3, undefined, 'anonymous.ts'));
    h.emit('s', TOOL_RESULT(4));
    assert.equal((await h.snapshot()).state, 'working', '已识别的调用仍在跑，应保持工作档');
    assert.match((await h.snapshot()).task ?? '', /active\.ts/, '缺标识的结果不该删掉具名调用的详情');
  });
});

describe('任务文案生命周期 —— 现场场景 1：分阶段任务', () => {
  test('文案随当前进行中的步骤走：多个 in_progress 时取最后一个', async (t) => {
    const h = setup();
    t.after(h.dispose);

    h.emit('s1', TURN_START(1));
    const idle = await h.snapshot();
    assert.equal(idle.state, 'thinking');
    assert.equal(idle.task, null);

    h.emit('s1', TODO(2, ['in_progress', '正在执行 phase1']));
    assert.equal((await h.snapshot()).task, '正在执行 phase1');

    // agent 把 phase2 也标成 in_progress 却没收回 phase1：必须取最后一个进行中的步骤
    h.emit('s1', TODO(3, ['in_progress', '正在执行 phase1'], ['in_progress', '正在执行 phase2']));
    assert.equal((await h.snapshot()).task, '正在执行 phase2');

    // phase1/2 收回、phase3 开始
    h.emit(
      's1',
      TODO(4, ['completed', '正在执行 phase1'], ['completed', '正在执行 phase2'], ['in_progress', '正在执行 phase3']),
    );
    assert.equal((await h.snapshot()).task, '正在执行 phase3');
  });

  test('清单里全部完成 → 文案清空（回落档位文案，不再永久屏蔽 workStatusTexts）', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('s2', TURN_START(1));
    h.emit('s2', TODO(2, ['in_progress', '做点什么']));
    assert.equal((await h.snapshot()).task, '做点什么');
    h.emit('s2', TODO(3, ['completed', '做点什么']));
    assert.equal((await h.snapshot()).task, null);
  });

  test('新一轮 turn/start 清掉上一轮的详情；本轮再写 todo 会立刻填回来', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('s3', TURN_START(1));
    h.emit('s3', TODO(2, ['in_progress', '上一轮的任务']));
    assert.equal((await h.snapshot()).task, '上一轮的任务');
    h.emit('s3', TURN_END(3, 'completed'));
    h.emit('s3', TURN_START(4));
    assert.equal((await h.snapshot()).task, null, '新一轮不得继续挂着上一轮的详情');
    assert.equal((await h.snapshot()).state, 'thinking');
    h.emit('s3', TODO(5, ['in_progress', '本轮的任务']));
    assert.equal((await h.snapshot()).task, '本轮的任务');
  });
});

describe('任务文案生命周期 —— 现场场景 2：任务结束后永久残留', () => {
  test('任务完成后再开一段无关对话：旧文案不得跟过来', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('r1', TURN_START(1));
    h.emit('r1', TODO(2, ['in_progress', '早就做完的旧任务']));
    h.emit('r1', TURN_END(3, 'completed'));
    assert.equal((await h.snapshot()).task, '早就做完的旧任务', '终态展示窗口内仍显示最后做的事');

    // 完全无关的新一轮：不写 todo
    h.emit('r1', TURN_START(4));
    h.emit('r1', TOOL_CALL(5));
    // 完成态先挂起 1.5s 查活动，确认空闲才写 success（本轮没有活动）
    t.mock.timers.enable({ apis: ['setTimeout'] });
    h.emit('r1', TURN_END(6, 'completed'));
    t.mock.timers.tick(1500);
    await settleAsync();
    const snap = await h.snapshot();
    assert.equal(snap.task, null, '无关对话期间不得残留旧任务文案');
    assert.equal(snap.state, 'success');
  });

  test('回合被打断（aborted）→ 会话条目与文案一并清掉，展示回空闲', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('r2', TURN_START(1));
    h.emit('r2', TODO(2, ['in_progress', '被打断的任务']));
    h.emit('r2', TURN_END(3, 'aborted'));
    const snap = await h.snapshot();
    assert.equal(snap.state, null);
    assert.equal(snap.task, null);
  });

  test('终态展示窗口（5s）过后条目连同文案一起清掉', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('r3', TURN_START(1));
    h.emit('r3', TODO(2, ['in_progress', '完成即清的任务']));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.after(() => t.mock.timers.reset());
    h.emit('r3', TURN_END(3, 'completed'));
    assert.equal((await h.snapshot()).task, '完成即清的任务');
    t.mock.timers.tick(1500); // 完成态确认窗口：空闲才写 success
    await settleAsync();
    assert.equal((await h.snapshot()).state, 'success');
    t.mock.timers.tick(5 * 1000); // 终态展示窗口
    await settleAsync();
    const snap = await h.snapshot();
    assert.equal(snap.state, null);
    assert.equal(snap.task, null);
  });

  test('会话没有活动条目时写 todo 不生效（不制造不会被展示的幽灵文案）', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('ghost', TODO(1, ['in_progress', '幽灵任务']));
    assert.equal((await h.snapshot()).task, null);
  });
});

describe('任务文案生命周期 —— 多会话不串文案', () => {
  test('展示取优先级最高的会话，文案跟它走（不拿别的会话的文案冒充）', async (t) => {
    const h = setup();
    t.after(h.dispose);
    h.emit('m1', TURN_START(1));
    h.emit('m1', TOOL_CALL(2)); // working
    h.emit('m1', TODO(3, ['in_progress', 'M1 的任务']));
    assert.equal((await h.snapshot()).state, 'working');
    assert.equal((await h.snapshot()).task, 'M1 的任务');

    // m2 也进 working（seq 更大 → 同档取最近）→ 展示切到 m2；m2 没有详情 → task 必须为 null
    h.emit('m2', TURN_START(4));
    h.emit('m2', TOOL_CALL(5));
    assert.equal((await h.snapshot()).state, 'working');
    assert.equal((await h.snapshot()).task, null, '不得用 m1 的文案冒充 m2');

    h.emit('m2', TODO(6, ['in_progress', 'M2 的任务']));
    assert.equal((await h.snapshot()).task, 'M2 的任务');

    // m2 回合被打断 → 条目清掉，展示回 m1，文案也跟着回到 m1 的
    h.emit('m2', TURN_END(7, 'aborted'));
    const snap = await h.snapshot();
    assert.equal(snap.state, 'working');
    assert.equal(snap.task, 'M1 的任务');
  });
});

describe('工作状态非终态卡死兜底（issue #475）', () => {
  test('回合结束时尚有后台活、随后后台活静默结束：/state 从 working 自动回落空闲', async (t) => {
    const activity: Array<{ kind: string }> = [{ kind: 'subagent' }];
    const h = setup({ waterfall: async () => activity });
    t.after(h.dispose);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.after(() => t.mock.timers.reset());

    h.emit('bot-lead', TURN_START(1));
    h.emit('bot-lead', DETAILED_CALL(2, 'c1', 'task.ts'));
    assert.equal((await h.snapshot()).state, 'working');

    h.emit('bot-lead', TURN_END(3, 'completed'));
    t.mock.timers.tick(1500);
    await settleAsync();
    assert.equal((await h.snapshot()).state, 'working', '子代理仍在跑时不提前报完成');

    activity.length = 0;
    t.mock.timers.tick(5000);
    await settleAsync();
    assert.deepEqual(await h.snapshot(), { state: null, task: null, sessionId: null });
  });

  test('turn/end 丢失导致会话停在 working：满 5 分钟无新事件后 /state 自动回落空闲', async (t) => {
    const h = setup();
    t.after(h.dispose);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.after(() => t.mock.timers.reset());

    h.emit('stuck', TURN_START(1));
    h.emit('stuck', DETAILED_CALL(2, 'c1', 'hung.ts'));
    assert.equal((await h.snapshot()).state, 'working');

    t.mock.timers.tick(5 * 60 * 1000);
    await settleAsync();
    assert.deepEqual(await h.snapshot(), { state: null, task: null, sessionId: null });
  });

  test('多会话：高优 working 会话超时被回收后，/state 自动回落展示另一活跃会话', async (t) => {
    const h = setup();
    t.after(h.dispose);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.after(() => t.mock.timers.reset());

    h.emit('stuck-high', TURN_START(1));
    h.emit('stuck-high', DETAILED_CALL(2, 'c1', 'hung.ts'));
    assert.equal((await h.snapshot()).state, 'working');

    // 3 分钟后另一会话开启新回合（thinking 优先级 30 < working 40，此时仍被 stuck-high 压住）
    t.mock.timers.tick(3 * 60 * 1000);
    h.emit('active-low', TURN_START(3));
    h.emit('active-low', TODO(4, ['in_progress', '另一会话仍在思考']));
    assert.equal((await h.snapshot()).state, 'working');

    // 再过 2 分钟：stuck-high 满 5 分钟超时回收，active-low 仅过 2 分钟仍存活 → 展示切到 active-low
    t.mock.timers.tick(2 * 60 * 1000);
    await settleAsync();
    assert.deepEqual(await h.snapshot(), {
      state: 'thinking',
      task: '另一会话仍在思考',
      sessionId: 'active-low',
    });
  });
});
