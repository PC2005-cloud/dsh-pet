/**
 * 气泡收起状态机的行为契约（src/shared/bubble-hold.ts）。
 *
 * 覆盖文本基础时长下限、语音延后、超时与长语音、迟到事件以及语音事件翻译；计时器接线由两端分别验收。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BUBBLE_HOLD_IDLE,
  BUBBLE_HOLD_TAIL_MS,
  VOICE_HOLD_SAFETY_MS,
  bubbleHoldRemainingMs,
  reduceBubbleHold,
  utteranceToHold,
  type BubbleHoldEvent,
  type BubbleHoldState,
} from './bubble-hold.ts';

const T0 = 1_000_000;

/** 在指定时刻点亮气泡。 */
function shown(durationMs = 10_000, nowMs = T0): BubbleHoldState {
  return reduceBubbleHold(BUBBLE_HOLD_IDLE, { durationMs, kind: 'show' }, nowMs);
}

/** 当前气泡剩余展示时长。 */
function remaining(state: BubbleHoldState, nowMs: number): number | null {
  return bubbleHoldRemainingMs(state, nowMs);
}

describe('reduceBubbleHold —— 文本基础时长', () => {
  test('show：点亮并从当前时刻起算基础截止点', () => {
    assert.deepEqual(shown(), { on: true, baseUntilMs: T0 + 10_000, holdSeq: null, voiceUntilMs: null });
    assert.equal(remaining(shown(), T0), 10_000);
  });

  test('show 的时长非法：夹到 0', () => {
    assert.equal(shown(-5).baseUntilMs, T0);
    assert.equal(remaining(shown(-5), T0), 0);
  });

  test('hide：点着就收，并且不再计时', () => {
    assert.equal(reduceBubbleHold(shown(), { kind: 'hide' }, T0), BUBBLE_HOLD_IDLE);
    assert.equal(reduceBubbleHold(BUBBLE_HOLD_IDLE, { kind: 'hide' }, T0), BUBBLE_HOLD_IDLE);
  });

  test('clear：无论此前在等什么，一律回到初值', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 1 }, T0);
    assert.equal(reduceBubbleHold(held, { kind: 'clear' }, T0), BUBBLE_HOLD_IDLE);
  });
});

describe('reduceBubbleHold —— 语音等待只延长气泡', () => {
  test('hold：保留文本截止点，并设置语音安全截止点', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 1 }, T0);
    assert.deepEqual(held, {
      on: true,
      baseUntilMs: T0 + 10_000,
      holdSeq: 1,
      voiceUntilMs: T0 + VOICE_HOLD_SAFETY_MS,
    });
    assert.equal(remaining(held, T0), VOICE_HOLD_SAFETY_MS);
  });

  test('hold：同一句重复通知不重置语音安全截止点', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 1 }, T0);
    assert.equal(reduceBubbleHold(held, { kind: 'hold', seq: 1 }, T0 + 1_000), held);
  });

  test('release 早于文本截止点：仍按原基础时长展示，不被尾巴压短', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 1 }, T0);
    const done = reduceBubbleHold(held, { kind: 'release', seq: 1 }, T0 + 1_000);
    assert.deepEqual(done, { on: true, baseUntilMs: T0 + 10_000, holdSeq: null, voiceUntilMs: null });
    assert.equal(remaining(done, T0 + 1_000), 9_000);
  });

  test('release 快于文本截止点：失败也不会提前收气泡', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 1 }, T0);
    const done = reduceBubbleHold(held, { kind: 'release', seq: 1 }, T0);
    assert.equal(remaining(done, T0), 10_000);
  });

  test('release 晚于文本截止点：语音结束后再留尾巴', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 1 }, T0);
    const done = reduceBubbleHold(held, { kind: 'release', seq: 1 }, T0 + 20_000);
    assert.equal(done.baseUntilMs, T0 + 20_000 + BUBBLE_HOLD_TAIL_MS);
    assert.equal(remaining(done, T0 + 20_000), BUBBLE_HOLD_TAIL_MS);
  });

  test('合成超时：等到超时结束后再留尾巴', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 1 }, T0);
    const done = reduceBubbleHold(held, { kind: 'release', seq: 1 }, T0 + 28_000);
    assert.equal(remaining(done, T0 + 28_000), BUBBLE_HOLD_TAIL_MS);
  });

  test('55 秒长语音：不被旧的 50 秒上限提前收走', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 1 }, T0);
    const done = reduceBubbleHold(held, { kind: 'release', seq: 1 }, T0 + 55_000);
    assert.equal(remaining(done, T0 + 55_000), BUBBLE_HOLD_TAIL_MS);
  });

  test('基础时长超过语音安全上限：仍由更晚的文本截止点决定', () => {
    const durationMs = VOICE_HOLD_SAFETY_MS + 30_000;
    const long = shown(durationMs);
    const held = reduceBubbleHold(long, { kind: 'hold', seq: 1 }, T0);
    assert.equal(remaining(held, T0), durationMs);
    const done = reduceBubbleHold(held, { kind: 'release', seq: 1 }, T0 + 1_000);
    assert.equal(remaining(done, T0 + 1_000), durationMs - 1_000);
  });

  test('release：上一句迟到的收尾（序号不符）不生效', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 2 }, T0);
    assert.equal(reduceBubbleHold(held, { kind: 'release', seq: 1 }, T0 + 500), held);
  });

  test('没点亮时的 hold / release：忽略，绝不凭空点亮气泡', () => {
    assert.equal(reduceBubbleHold(BUBBLE_HOLD_IDLE, { kind: 'hold', seq: 1 }, T0), BUBBLE_HOLD_IDLE);
    assert.equal(reduceBubbleHold(BUBBLE_HOLD_IDLE, { kind: 'release', seq: 1 }, T0), BUBBLE_HOLD_IDLE);
  });

  test('show 会清掉上一句的语音关联：旧收尾不影响新气泡', () => {
    const held = reduceBubbleHold(shown(), { kind: 'hold', seq: 1 }, T0);
    const next = reduceBubbleHold(held, { durationMs: 3_000, kind: 'show' }, T0 + 2_000);
    assert.deepEqual(next, { on: true, baseUntilMs: T0 + 5_000, holdSeq: null, voiceUntilMs: null });
    assert.equal(reduceBubbleHold(next, { kind: 'release', seq: 1 }, T0 + 2_100), next);
  });
});

describe('bubbleHoldRemainingMs —— 由注入的当前时间取剩余时长', () => {
  test('没点亮时不设计时器', () => {
    assert.equal(remaining(BUBBLE_HOLD_IDLE, T0), null);
  });

  test('已过截止点时归零，不返回负数', () => {
    assert.equal(remaining(shown(), T0 + 20_000), 0);
  });
});

describe('utteranceToHold —— 语音事件翻成收起计划', () => {
  test('开始：翻成 hold，气泡从文本时长改为等语音', () => {
    const hold = utteranceToHold({ kind: 'start', seq: 7, text: '一句要念很久的话' });
    assert.deepEqual(hold, { kind: 'hold', seq: 7 }, 'start 必须落到 hold，气泡才会等待语音');
    assert.equal(reduceBubbleHold(shown(), hold, T0).holdSeq, 7);
  });

  test('结束：翻成 release，语音播完后再计算尾巴', () => {
    const started = utteranceToHold({ kind: 'start', seq: 7, text: '一句要念很久的话' });
    const ended = utteranceToHold({ kind: 'end', seq: 7, text: '一句要念很久的话' });
    assert.deepEqual(ended, { kind: 'release', seq: 7 });
    const held = reduceBubbleHold(shown(), started, T0);
    assert.equal(remaining(reduceBubbleHold(held, ended, T0 + 20_000), T0 + 20_000), BUBBLE_HOLD_TAIL_MS);
  });

  test('语音事件不翻译直接喂状态机：不生效，气泡仍是默认时长', () => {
    // 桌面端曾把 start/end 原样传进来，两句话都落在这个分支上，气泡便按 show 的时长收起。
    const raw = { kind: 'start', seq: 7 } as unknown as BubbleHoldEvent;
    const before = shown();
    assert.equal(reduceBubbleHold(before, raw, T0), before, '认不出的 kind 必须原样返回，才暴露「漏了翻译」');
  });
});
