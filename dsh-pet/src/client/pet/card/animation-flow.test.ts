/**
 * 动画流随机链的门禁测试：指定位置选点等待期间，move 档必须退化为原地动作，结束后恢复自主走位。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createAnimationFlow, type AnimationFlowRuntime } from './animation-flow.ts';
import type { CardHub } from './hub.ts';

/** 造一套只记录动画与走位调用的运行时；本测试用不到的卡片成员按类型断言补空。 */
function harness(picking: boolean) {
  const calls: string[] = [];
  const hub = {
    cfg: () => ({
      id: 'pet-1',
      animationWeights: { idle: 0, turn: 0, move: 100, action: 0 },
      fixedEnabled: false,
    }),
    anims: () => ({ idle: ['待机'], turn: [], categories: [], events: {} }),
    ownAnim: { isFrozen: () => false },
    card: {
      animRef: { current: '待机' },
      facingRef: { current: 'left' },
      actions: {
        setAnim: (next: string) => calls.push('anim:' + next),
        setOnce: (next: boolean) => calls.push('once:' + next),
        bumpSeq: () => calls.push('seq'),
      },
    },
    tryWalk: () => {
      calls.push('walk');
      return '走路';
    },
    isPickingPosition: () => picking,
  } as unknown as CardHub;
  const rt: AnimationFlowRuntime = {
    useRef: <T>(initial: T) => ({ current: initial }) as unknown as { current: T },
  };
  return { flow: createAnimationFlow(rt)(hub, null), calls };
}

describe('animation-flow —— 指定位置选点门禁', () => {
  test('选点等待期间掷到 move 档也不试走位，播放原地动作', () => {
    const { flow, calls } = harness(true);

    flow.pickNext();

    assert.ok(!calls.includes('walk'), '选点期间随机链不得发起自主走位');
    assert.equal(calls.filter((entry) => entry.startsWith('anim:')).length, 1, 'move 档应退化为原地替换动画');
    assert.ok(calls.includes('once:true'));
    assert.ok(calls.includes('seq'));
  });

  test('选点结束后恢复 move 档走位', () => {
    const { flow, calls } = harness(false);

    flow.pickNext();

    assert.equal(calls.filter((entry) => entry === 'walk').length, 1);
    assert.ok(!calls.some((entry) => entry.startsWith('anim:')), '走位自己负责切动画，随机链不应再切一次');
    assert.ok(calls.includes('once:true'));
    assert.ok(calls.includes('seq'));
  });
});
