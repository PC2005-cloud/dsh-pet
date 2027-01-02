/**
 * 气泡单槽契约（src/client/pet/card/bubble-slots.ts）：优先级判定、余额页数，以及说话气泡的计时接线与标识隔离。
 *
 * 计时接线用最小 React 运行时与可控时钟验证；优先级与页数是不依赖渲染的纯函数。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type * as ReactNS from 'react';

import type { BalanceState } from '../../../shared/balance/index.ts';
import { playSayVoice, setSurface, setVoiceConfig } from '../../../shared/voice.ts';
import {
  balancePageCount,
  createBubbleSlots,
  decideBubbleSlot,
  type BubbleComponents,
  type BubbleSlotInput,
  type BubbleSlots,
  type BubbleSlotsInput,
  type BubbleSlotsRuntime,
} from './bubble-slots.ts';

/** 一份全部关闭的输入，逐项覆盖出目标场景。 */
function input(overrides: Partial<BubbleSlotInput> = {}): BubbleSlotInput {
  return {
    noteOn: false,
    workTerminal: false,
    workOn: false,
    workText: null,
    workStatusEnabled: true,
    whisperOn: false,
    whisperText: null,
    balanceOn: false,
    balanceAvailable: true,
    balanceEnabled: true,
    balanceManual: false,
    envOn: false,
    envAvailable: true,
    todoOn: false,
    ...overrides,
  };
}

const windowsState: BalanceState = { provider: 'test', shape: 'windows', ok: true };
const customState = (pages: number): BalanceState => ({
  provider: 'test',
  shape: 'custom',
  ok: true,
  custom: { views: Array.from({ length: pages }, () => ({ tag: 'div', text: '页' })) },
});
const failedState: BalanceState = { provider: 'test', ok: false, reason: 'fetch-error' };

describe('decideBubbleSlot —— 环境气泡的位置', () => {
  test('环境排在余额之后：两者都点亮时由余额占槽', () => {
    assert.equal(decideBubbleSlot(input({ balanceOn: true, envOn: true })), 'balance');
  });

  test('环境压过非终态工作气泡', () => {
    assert.equal(decideBubbleSlot(input({ envOn: true, workOn: true, workText: '干活中' })), 'env');
  });

  test('还没有环境数据：环境槽位不成立', () => {
    assert.equal(decideBubbleSlot(input({ envOn: true, envAvailable: false })), 'none');
  });

  test('说话压过环境（用户正看着一句回复时不切换）', () => {
    assert.equal(decideBubbleSlot(input({ envOn: true, whisperOn: true, whisperText: '嗨' })), 'whisper');
  });
});

describe('decideBubbleSlot —— 同一时刻只挂一个气泡', () => {
  test('都没有点亮：返回 none', () => {
    assert.equal(decideBubbleSlot(input()), 'none');
  });

  test('终态任务压过说话与余额：只活 10s，不让位', () => {
    const slot = decideBubbleSlot(
      input({
        workTerminal: true,
        workOn: true,
        workText: '跑完了',
        whisperOn: true,
        whisperText: '在',
        balanceOn: true,
      }),
    );
    assert.equal(slot, 'work-terminal');
  });

  test('说话压过余额与非终态任务：优先级第二', () => {
    const slot = decideBubbleSlot(
      input({ whisperOn: true, whisperText: '在', balanceOn: true, workOn: true, workText: '干活中' }),
    );
    assert.equal(slot, 'whisper');
  });

  test('余额压过非终态任务：常驻任务让位 10s 没有损失', () => {
    const slot = decideBubbleSlot(input({ balanceOn: true, workOn: true, workText: '干活中' }));
    assert.equal(slot, 'balance');
  });

  test('只剩非终态任务：常驻显示', () => {
    assert.equal(decideBubbleSlot(input({ workOn: true, workText: '干活中' })), 'work');
  });

  test('关闭工作状态联动：任务气泡不占槽位', () => {
    assert.equal(decideBubbleSlot(input({ workOn: true, workText: '干活中', workStatusEnabled: false })), 'none');
  });

  test('余额数据未拉到：不挂余额气泡', () => {
    assert.equal(decideBubbleSlot(input({ balanceOn: true, balanceAvailable: false })), 'none');
  });

  test('关闭余额且非手动请求：不挂余额气泡；手动请求照常挂', () => {
    assert.equal(decideBubbleSlot(input({ balanceOn: true, balanceEnabled: false })), 'none');
    assert.equal(decideBubbleSlot(input({ balanceOn: true, balanceEnabled: false, balanceManual: true })), 'balance');
  });

  test('待办面板压过一切：用户主动打开的窗口不让位', () => {
    const slot = decideBubbleSlot(
      input({
        todoOn: true,
        workTerminal: true,
        workOn: true,
        workText: '跑完了',
        whisperOn: true,
        whisperText: '在',
        balanceOn: true,
      }),
    );
    assert.equal(slot, 'todo');
  });

  test('笔记面板压过待办：从待办点「📝 N」跳过去后显示的是笔记', () => {
    // 跳转时两个面板可能同时为 true（槽位懒清理），此时必须显示用户最后进的笔记。
    assert.equal(decideBubbleSlot(input({ noteOn: true, todoOn: true })), 'note');
    assert.equal(decideBubbleSlot(input({ noteOn: true, todoOn: false, whisperOn: true, whisperText: '在' })), 'note');
  });

  test('笔记面板关闭后按原规则恢复（不让位给已关掉的面板）', () => {
    assert.equal(decideBubbleSlot(input({ noteOn: false, todoOn: false })), 'none');
    assert.equal(decideBubbleSlot(input({ noteOn: false, todoOn: true })), 'todo');
  });
});

describe('balancePageCount —— 余额气泡可翻页数', () => {
  test('没有数据或拉取失败：一页', () => {
    assert.equal(balancePageCount(null), 1);
    assert.equal(balancePageCount(failedState), 1);
  });

  test('windows：收起与展开两页', () => {
    assert.equal(balancePageCount(windowsState), 2);
  });

  test('windows 带区间用量：多一页（收起 / 窗口明细 / 用量）', () => {
    assert.equal(
      balancePageCount({
        ...windowsState,
        usage: { totalTokens: 95967948, inputTokens: 95489675, outputTokens: 478273, requests: 745, spentUsd: 1.6 },
      }),
      3,
    );
  });

  test('custom：页数取第三方视图数', () => {
    assert.equal(balancePageCount(customState(3)), 3);
  });

  test('custom 只有一页：仍按一页算，不出现空翻页', () => {
    assert.equal(balancePageCount(customState(1)), 1);
  });

  test('内置单页形态：一页', () => {
    assert.equal(balancePageCount({ provider: 'test', shape: 'money', ok: true }), 1);
  });
});

/** 试用的说话气泡输入：其余槽位都关闭。 */
const whisperInput: BubbleSlotsInput = {
  balance: null,
  balanceEnabled: false,
  balanceManual: false,
  workStatusEnabled: false,
  workTerminal: false,
  env: null,
};

/** 最小 React 运行时：跨渲染保留状态与 ref，首次渲染后只运行一次 effect。 */
function makeBubbleSlots() {
  const cells: Array<{ value: unknown }> = [];
  const refs: Array<{ current: unknown }> = [];
  let cursor = 0;
  let pendingEffects: ReactNS.EffectCallback[] = [];
  let mounted = false;
  let cleanups: Array<() => void> = [];
  const runtime: BubbleSlotsRuntime = {
    h: ((type: unknown, props: Record<string, unknown>) => ({ type, props })) as unknown as BubbleSlotsRuntime['h'],
    useState<T>(initial: T) {
      const index = cursor++;
      if (cells[index] === undefined) cells[index] = { value: initial };
      const cell = cells[index] as { value: unknown };
      const setValue: ReactNS.Dispatch<ReactNS.SetStateAction<T>> = (next) => {
        const previous = cell.value as T;
        cell.value = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next;
      };
      return [cell.value as T, setValue];
    },
    useRef<T>(initial: T): ReactNS.MutableRefObject<T> {
      const index = cursor++;
      if (refs[index] === undefined) refs[index] = { current: initial };
      return refs[index] as ReactNS.MutableRefObject<T>;
    },
    useEffect(effect) {
      pendingEffects.push(effect);
    },
  };
  const components = {
    balanceBubble: () => null,
    envBubble: () => null,
    todoBubble: () => null,
    noteBubble: () => null,
    whisperBubble: () => null,
  } as unknown as BubbleComponents;
  const hook = createBubbleSlots(runtime, components);
  const render = (input: BubbleSlotsInput): BubbleSlots => {
    cursor = 0;
    pendingEffects = [];
    const slots = hook(input);
    if (!mounted) {
      mounted = true;
      for (const effect of pendingEffects) {
        const result = effect();
        if (typeof result === 'function') cleanups.push(result);
      }
    }
    return slots;
  };
  return {
    render,
    dispose() {
      for (const cleanup of cleanups) cleanup();
      cleanups = [];
    },
  };
}

/** 读出当前说话气泡是否点亮；没有渲染说话气泡时视为未点亮。 */
function whisperOn(slots: BubbleSlots): boolean {
  const node = slots.node() as unknown as { props?: { on?: boolean } } | null;
  return node?.props?.on ?? false;
}

/** 让播放旁路的微任务跑完。 */
async function flush(): Promise<void> {
  for (let round = 0; round < 20; round++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** 安装可控时钟、window 计时器与必定失败的语音请求。 */
function installTimingHarness(nowMs: number) {
  const timers = new Map<number, { delayMs: number; run: () => void }>();
  let nextId = 1;
  const previousNow = Date.now;
  const previousWindow = (globalThis as { window?: unknown }).window;
  const previousFetch = globalThis.fetch;
  const fakeWindow = {
    setTimeout(callback: () => void, delayMs: number): number {
      const id = nextId++;
      timers.set(id, { delayMs, run: callback });
      return id;
    },
    clearTimeout(id: number): void {
      timers.delete(id);
    },
  };
  Date.now = () => nowMs;
  (globalThis as { window?: unknown }).window = fakeWindow;
  (globalThis as { fetch: unknown }).fetch = async () => ({
    ok: false,
    headers: { get: () => 'application/json' },
  });
  return {
    timers,
    setNow(nextNowMs: number): void {
      nowMs = nextNowMs;
    },
    fireOnlyTimer(): void {
      const entry = [...timers.entries()][0];
      assert.ok(entry, '应该有一个待执行的说话气泡计时器');
      timers.delete(entry[0]);
      entry[1].run();
    },
    restore(): void {
      Date.now = previousNow;
      (globalThis as { window?: unknown }).window = previousWindow;
      (globalThis as { fetch: unknown }).fetch = previousFetch;
    },
  };
}

describe('createBubbleSlots —— 说话气泡计时接线', () => {
  test('语音 1 秒快速失败：气泡仍展示满 10 秒基础时长', async () => {
    const T0 = 1_000_000;
    const timing = installTimingHarness(T0);
    const bubbles = makeBubbleSlots();
    try {
      setSurface('desktop');
      setVoiceConfig('', 1);
      let slots = bubbles.render(whisperInput);
      slots.showWhisper('这一句不能提前消失', {}, 10_000, 'main:1');
      slots = bubbles.render(whisperInput);
      assert.equal(whisperOn(slots), true);
      assert.deepEqual(
        [...timing.timers.values()].map((timer) => timer.delayMs),
        [10_000],
        '刚显示时按文本基础时长计时',
      );

      playSayVoice({ text: '这一句不能提前消失', voiceTo: 'desktop' }, 'main:1');
      assert.equal(timing.timers.size, 1);
      assert.notEqual([...timing.timers.values()][0]?.delayMs, 1_500, '语音开始后不能马上缩到尾巴');

      timing.setNow(T0 + 1_000);
      await flush();
      slots = bubbles.render(whisperInput);
      assert.equal(whisperOn(slots), true, '语音失败后气泡仍然可见');
      assert.deepEqual(
        [...timing.timers.values()].map((timer) => timer.delayMs),
        [9_000],
        '失败发生在第 1 秒，仍应展示到完整的第 10 秒',
      );

      timing.setNow(T0 + 10_000);
      timing.fireOnlyTimer();
      slots = bubbles.render(whisperInput);
      assert.equal(whisperOn(slots), false, '到基础截止点才收起');
    } finally {
      bubbles.dispose();
      timing.restore();
    }
  });

  test('同文本但标识不同的语音：不影响当前气泡的计时', async () => {
    const T0 = 1_000_000;
    const timing = installTimingHarness(T0);
    const bubbles = makeBubbleSlots();
    try {
      setSurface('desktop');
      setVoiceConfig('', 1);
      let slots = bubbles.render(whisperInput);
      slots.showWhisper('同一句', {}, 10_000, 'main:1');
      const before = [...timing.timers.entries()][0];

      playSayVoice({ text: '同一句', voiceTo: 'desktop' }, 'main:2');
      await flush();
      slots = bubbles.render(whisperInput);
      const after = [...timing.timers.entries()][0];
      assert.equal(whisperOn(slots), true);
      assert.deepEqual(after, before, '别的标识开始与结束都不能改动当前气泡的计时器');
    } finally {
      bubbles.dispose();
      timing.restore();
    }
  });
});

/** 只打开工作气泡的输入。 */
function workInput(onWorkClick?: () => void): BubbleSlotsInput {
  return {
    ...whisperInput,
    workStatusEnabled: true,
    workTerminal: false,
    ...(onWorkClick === undefined ? {} : { onWorkClick }),
  };
}

describe('createBubbleSlots —— 工作气泡点击', () => {
  test('传入点击动作时给工作气泡挂 onClick，点击只执行该动作', () => {
    const bubbles = makeBubbleSlots();
    let clicks = 0;
    const onClick = () => {
      clicks += 1;
    };
    try {
      let slots = bubbles.render(workInput(onClick));
      slots.updateWorkText('干活中');
      slots.lightWork(false);
      slots = bubbles.render(workInput(onClick));
      const node = slots.node() as unknown as { props?: { on?: boolean; onClick?: () => void } } | null;
      assert.equal(node?.props?.on, true);
      assert.equal(typeof node?.props?.onClick, 'function');
      node?.props?.onClick?.();
      assert.equal(clicks, 1);
    } finally {
      bubbles.dispose();
    }
  });

  test('未传点击动作时工作气泡不挂 onClick', () => {
    const bubbles = makeBubbleSlots();
    try {
      let slots = bubbles.render(workInput());
      slots.updateWorkText('干活中');
      slots.lightWork(false);
      slots = bubbles.render(workInput());
      const node = slots.node() as unknown as { props?: { on?: boolean; onClick?: () => void } } | null;
      assert.equal(node?.props?.on, true);
      assert.equal(node?.props?.onClick, undefined);
    } finally {
      bubbles.dispose();
    }
  });
});
