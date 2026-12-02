import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pickWalkAnim, planWalkTo } from './walk-to.ts';
import { readWalk, resolveLeafPath } from './state.ts';

const SAMPLE_ANIMS = {
  moves: {
    default: { minDist: 60, maxDist: 240, margin: 20, leadSec: 2, tailSec: 2 },
    actions: [{ name: '螃蟹走路' }, { name: '原地漂浮踏步' }, { name: '原地左转奔跑' }],
  },
  baifan: ['开心小跑', '侧身急躁跑', '期待开饭', '吃饭·碗饭', '吃饭团'],
};

describe('pickWalkAnim', () => {
  it('picks walk animation for short distance and continuous run animation for run mode', () => {
    assert.equal(pickWalkAnim(SAMPLE_ANIMS, 'walk'), '螃蟹走路');
    assert.equal(pickWalkAnim(SAMPLE_ANIMS, 'run'), '侧身急躁跑');
  });

  it('falls back to moves run animation when baifan is absent', () => {
    assert.equal(pickWalkAnim({ moves: SAMPLE_ANIMS.moves }, 'run'), '原地左转奔跑');
  });
});

describe('planWalkTo', () => {
  const base = {
    cx: 960,
    cy: 540,
    W: 1920,
    H: 1080,
    size: 462,
    halfW: 231,
    halfH: 130,
    sideAllow: 80,
    facing: 'right' as const,
    animations: SAMPLE_ANIMS,
  };

  it('uses walking animation and faces left for small left step', () => {
    const plan = planWalkTo({ ...base, target: 'step-left-small', gait: 'auto' });
    assert.ok(plan);
    assert.equal(plan.mode, 'walk');
    assert.equal(plan.anim, '螃蟹走路');
    assert.equal(plan.facing, 'left');
    assert.ok(plan.destX < base.cx);
    assert.equal(plan.destY, base.cy);
    assert.equal(plan.crossScreen, false);
  });

  it('switches to running animation for long distance on same screen', () => {
    const plan = planWalkTo({ ...base, cx: 1700, target: 'edge-left', gait: 'auto' });
    assert.ok(plan);
    assert.equal(plan.mode, 'run');
    assert.equal(plan.anim, '侧身急躁跑');
    assert.equal(plan.facing, 'left');
  });

  it('respects explicit gait override', () => {
    const plan = planWalkTo({ ...base, target: 'step-right-small', gait: 'run' });
    assert.ok(plan);
    assert.equal(plan.mode, 'run');
    assert.equal(plan.anim, '侧身急躁跑');
    assert.equal(plan.facing, 'right');
  });

  it('runs to another screen in dual-monitor layout', () => {
    const areas = [
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: 1920, y: 0, width: 1920, height: 1080 },
    ];
    const plan = planWalkTo({
      ...base,
      W: 3840,
      H: 1080,
      areas,
      primaryArea: areas[0],
      target: 'other-screen',
      gait: 'auto',
    });
    assert.ok(plan);
    assert.equal(plan.crossScreen, true);
    assert.equal(plan.mode, 'run');
    assert.equal(plan.anim, '侧身急躁跑');
    assert.equal(plan.facing, 'right');
    assert.ok(plan.destX >= 1920 && plan.destX < 3840);
  });

  it('returns null for other-screen when only a single screen exists', () => {
    const plan = planWalkTo({ ...base, target: 'other-screen', gait: 'auto' });
    assert.equal(plan, null);
  });
});

describe('walk state leaf', () => {
  it('resolves pets.<id>.walk path and validates payload', () => {
    assert.deepEqual(resolveLeafPath('pets.main.walk'), { where: 'pet', name: 'walk', petId: 'main' });
    assert.deepEqual(readWalk({ counter: 1, data: { target: 'other-screen', gait: 'auto' } }), {
      target: 'other-screen',
      gait: 'auto',
    });
    assert.equal(readWalk({ counter: 2, data: { target: 'invalid' } }), null);
  });
});
