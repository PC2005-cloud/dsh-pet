/**
 * 动画流（src/client/pet/card/animation-flow.ts）拖拽链推进的契约测试：
 * 开场逐段播完切悬空循环；松手过渡播完切坠落循环；落地摔懵播完接起身；起身播完回工作/待机。
 * 只走 applyEndedCue，用最小 hub 替身记录换源动作。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createAnimationFlow } from './animation-flow.ts';
import type { CardHub } from './hub.ts';
import type { Animations } from '../../../shared/types.ts';

const ANIMS: Animations = {
  idle: ['待机'],
  turn: ['转向'],
  dragIntro: ['伸手', '提起'],
  drag: ['悬空'],
  dragRelease: ['松手'],
  dragFall: ['坠落'],
  dragLand: ['摔懵'],
  dragUp: ['起身'],
  clicks: ['点击'],
  moves: { default: {}, actions: [] },
  categories: [],
  events: { workStatus: [], balance: ['余额'] },
};

/** 造一套只记录动画写入口的 hub；其余成员本测试不触碰。 */
function harness(anims: Animations = ANIMS, opts: { anim?: string; dragging?: boolean } = {}) {
  const calls: string[] = [];
  let anim = opts.anim ?? '摔懵';
  let dragging = opts.dragging ?? false;
  let liftedMarked = false; // 模拟拖拽驱动里的幂等：基准只记一次
  const hub = {
    cfg: () => ({ id: 'pet-1' }),
    anims: () => anims,
    isDragging: () => dragging,
    markDragLifted: () => {
      if (liftedMarked) return;
      liftedMarked = true;
      calls.push('lifted');
    },
    card: {
      animRef: { current: anim },
      state: { facing: 'left' },
      facingRef: { current: 'left' },
      actions: {
        setAnim: (next: string) => {
          anim = next;
          calls.push('anim:' + next);
        },
        setOnce: (on: boolean) => calls.push('once:' + on),
        bumpSeq: () => calls.push('seq'),
        setFacing: () => calls.push('facing'),
      },
    },
    ownAnim: { isFrozen: () => false },
    posFollow: { stop: () => {} },
  } as unknown as CardHub;
  const flow = createAnimationFlow({ useRef: <T>(init: T) => ({ current: init }) })(hub, null);
  return { flow, calls, anim: () => anim };
}

describe('animation-flow —— 抓握开场链', () => {
  test('第一段开场（伸手捏领）播完：进入下一段提起段（once=true），此时还不记基准', () => {
    const { flow, calls, anim } = harness(ANIMS, { anim: '伸手', dragging: true });
    flow.applyEndedCue({ kind: 'drag-intro-done' });
    assert.deepEqual(calls, ['once:true', 'anim:提起', 'seq']);
    assert.equal(anim(), '提起');
  });

  test('最后一段开场（提起离地）播完：切悬空循环（once=false），此时才记下基准', () => {
    const { flow, calls, anim } = harness(ANIMS, { anim: '提起', dragging: true });
    flow.applyEndedCue({ kind: 'drag-intro-done' });
    assert.deepEqual(calls, ['lifted', 'once:false', 'anim:悬空', 'seq']);
    assert.equal(anim(), '悬空');
  });

  test('已经松手：迟到的开场 ended 不推进', () => {
    const { flow, calls } = harness(ANIMS, { anim: '伸手', dragging: false });
    flow.applyEndedCue({ kind: 'drag-intro-done' });
    assert.deepEqual(calls, []);
  });
});

describe('animation-flow —— 松手、落地与起身链', () => {
  test('松手过渡播完：切坠落循环（once=false）', () => {
    const { flow, calls, anim } = harness(ANIMS, { anim: '松手', dragging: false });
    flow.applyEndedCue({ kind: 'drag-release-done' });
    assert.deepEqual(calls, ['once:false', 'anim:坠落', 'seq']);
    assert.equal(anim(), '坠落');
  });

  test('落地摔懵播完：接起身（once=true）', () => {
    const { flow, calls, anim } = harness(ANIMS, { anim: '摔懵', dragging: false });
    flow.applyEndedCue({ kind: 'drag-land-done' });
    assert.deepEqual(calls, ['once:true', 'anim:起身', 'seq']);
    assert.equal(anim(), '起身');
  });

  test('起身播完：回到待机并恢复 once，交回随机链', () => {
    const { flow, calls, anim } = harness(ANIMS, { anim: '起身', dragging: false });
    flow.applyEndedCue({ kind: 'drag-up-done' });
    assert.deepEqual(calls, ['anim:待机', 'once:true', 'seq']);
    assert.equal(anim(), '待机');
  });

  test('没配 dragUp：落地摔懵播完直接回待机', () => {
    const { flow, calls, anim } = harness({ ...ANIMS, dragUp: [] }, { anim: '摔懵' });
    flow.applyEndedCue({ kind: 'drag-land-done' });
    assert.deepEqual(calls, ['anim:待机', 'once:true', 'seq']);
    assert.equal(anim(), '待机');
  });

  test('没配 dragFall：松手过渡播完回待机兜底', () => {
    const { flow, calls, anim } = harness({ ...ANIMS, dragFall: [] }, { anim: '松手' });
    flow.applyEndedCue({ kind: 'drag-release-done' });
    assert.deepEqual(calls, ['anim:待机', 'once:true', 'seq']);
    assert.equal(anim(), '待机');
  });
});
