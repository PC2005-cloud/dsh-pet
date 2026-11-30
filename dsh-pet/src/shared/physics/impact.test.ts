/**
 * 撞击动画触发判定的单元测试 —— 钉住「开关 / 池子 / 速度门槛 / 正在播就不触发」四条：
 * 轻碰不播；连续撞击不打断上一段；上一段播完立刻可以再播。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { IMPACT_ANIM_MIN_SPEED, impactAnimReady } from './impact.ts';

describe('impactAnimReady —— 这一下撞击能不能起新动画', () => {
  test('速度达标、开关开、当前不是撞击动画 → 可以播', () => {
    assert.equal(impactAnimReady(['撞击-眩晕'], true, '待机', IMPACT_ANIM_MIN_SPEED), true);
    assert.equal(impactAnimReady(['撞击-眩晕'], true, '待机', 4000), true);
  });

  test('低于速度门槛 → 不播（落地摩擦与贴边小弹跳不该刷动画）', () => {
    assert.equal(impactAnimReady(['撞击-眩晕'], true, '待机', IMPACT_ANIM_MIN_SPEED - 1), false);
    assert.equal(impactAnimReady(['撞击-眩晕'], true, '待机', 0), false);
  });

  test('正在播撞击动画 → 不播，避免把上一段从头打断', () => {
    assert.equal(impactAnimReady(['撞击-眩晕', '撞击-弹回'], true, '撞击-弹回', 4000), false);
  });

  test('池子缺省或为空 → 不播', () => {
    assert.equal(impactAnimReady(undefined, true, '待机', 4000), false);
    assert.equal(impactAnimReady([], true, '待机', 4000), false);
  });

  test('开关关 → 不播，即使速度与播放态都允许', () => {
    assert.equal(impactAnimReady(['撞击-眩晕'], false, '待机', 4000), false);
  });
});
