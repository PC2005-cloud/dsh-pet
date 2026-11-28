/**
 * 碰撞回应阈值与边界接触去抖的单元测试。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  advanceBumpContacts,
  BUMP_IMPACT_SPEED,
  CONTACT_RELEASE_PX,
  DEFAULT_PHYSICS,
  initialContactEdges,
  shouldBump,
} from '../physics.ts';
import type { ThrowBounds } from '../physics.ts';

const BOUNDS: ThrowBounds = { minX: -60, minY: 0, maxX: 740, maxY: 380 };

describe('shouldBump —— 碰撞回应速度阈值', () => {
  test('低于阈值返回 false，达到或超过阈值返回 true', () => {
    assert.equal(shouldBump(BUMP_IMPACT_SPEED - 1), false);
    assert.equal(shouldBump(BUMP_IMPACT_SPEED), true);
    assert.equal(shouldBump(-BUMP_IMPACT_SPEED - 200), true);
  });

  test('阈值设为 0 时关闭碰撞回应：任意速度都不触发', () => {
    const disabled = { ...DEFAULT_PHYSICS, bumpImpactSpeed: 0 };
    assert.equal(shouldBump(0, disabled), false);
    assert.equal(shouldBump(2000, disabled), false);
  });

  test('旧配置缺键时回落默认阈值', () => {
    const legacy = {
      gravity: 1400,
      restitution: 0.78,
      groundFriction: 2.5,
      ceilingBounce: true,
      throwPower: 1,
      petCollision: true,
    };
    assert.equal(shouldBump(BUMP_IMPACT_SPEED, legacy), true);
    assert.equal(shouldBump(BUMP_IMPACT_SPEED - 1, legacy), false);
  });
});

describe('advanceBumpContacts —— 边界接触边沿锁与分离迟滞', () => {
  test('空中首次高速撞墙 → 触发一次并锁定该边；贴墙连续下滑不再重复触发', () => {
    const start = initialContactEdges({ x: 300, y: 120 }, BOUNDS, true);
    assert.equal(start.size, 0);

    const first = advanceBumpContacts({
      active: start,
      box: { x: BOUNDS.maxX, y: 120 },
      bounds: BOUNDS,
      ceilingBounce: true,
      contacts: ['right'],
      hit: { edge: 'right', speed: 900 },
    });
    assert.equal(first.triggered, true, '首次撞击右墙应触发');
    assert.equal(first.active.has('right'), true);

    const sliding = advanceBumpContacts({
      active: first.active,
      box: { x: BOUNDS.maxX, y: 180 },
      bounds: BOUNDS,
      ceilingBounce: true,
      contacts: ['right'],
      hit: { edge: 'right', speed: 850 },
    });
    assert.equal(sliding.triggered, false, '未离开右墙前持续受压不得连发');
  });

  test('贴边微幅回弹未超过分离迟滞时保持锁定，彻底离开后再撞才重新触发', () => {
    const first = advanceBumpContacts({
      active: new Set(),
      box: { x: BOUNDS.maxX, y: 200 },
      bounds: BOUNDS,
      ceilingBounce: true,
      contacts: ['right'],
      hit: { edge: 'right', speed: 800 },
    });
    assert.equal(first.triggered, true);

    const microJitter = advanceBumpContacts({
      active: first.active,
      box: { x: BOUNDS.maxX - (CONTACT_RELEASE_PX - 1), y: 210 },
      bounds: BOUNDS,
      ceilingBounce: true,
      contacts: [],
      hit: null,
    });
    assert.equal(microJitter.active.has('right'), true, '迟滞区内的微弹不应解锁边界');

    const jitterHit = advanceBumpContacts({
      active: microJitter.active,
      box: { x: BOUNDS.maxX, y: 220 },
      bounds: BOUNDS,
      ceilingBounce: true,
      contacts: ['right'],
      hit: { edge: 'right', speed: 700 },
    });
    assert.equal(jitterHit.triggered, false, '微弹回贴边界不应二次触发');

    const separated = advanceBumpContacts({
      active: jitterHit.active,
      box: { x: BOUNDS.maxX - (CONTACT_RELEASE_PX + 8), y: 220 },
      bounds: BOUNDS,
      ceilingBounce: true,
      contacts: [],
      hit: null,
    });
    assert.equal(separated.active.has('right'), false, '真正离开边界后应解除锁定');

    const reboundHit = advanceBumpContacts({
      active: separated.active,
      box: { x: BOUNDS.maxX, y: 240 },
      bounds: BOUNDS,
      ceilingBounce: true,
      contacts: ['right'],
      hit: { edge: 'right', speed: 750 },
    });
    assert.equal(reboundHit.triggered, true, '彻底离开后再次高速撞墙应可重新触发');
  });

  test('起飞时已常驻在底部或角落：原地压向同一边界不触发，撞上新边界仍正常触发', () => {
    const start = initialContactEdges({ x: BOUNDS.minX, y: BOUNDS.maxY }, BOUNDS, true);
    assert.deepEqual([...start].sort(), ['floor', 'left']);

    const heldPress = advanceBumpContacts({
      active: start,
      box: { x: BOUNDS.minX, y: BOUNDS.maxY },
      bounds: BOUNDS,
      ceilingBounce: true,
      contacts: ['left', 'floor'],
      hit: { edge: 'left', speed: 800 },
    });
    assert.equal(heldPress.triggered, false, '常驻边界持续受压不应误触发');

    const hitOpposite = advanceBumpContacts({
      active: heldPress.active,
      box: { x: BOUNDS.maxX, y: BOUNDS.maxY },
      bounds: BOUNDS,
      ceilingBounce: true,
      contacts: ['right', 'floor'],
      hit: { edge: 'right', speed: 900 },
    });
    assert.equal(hitOpposite.triggered, true, '滑行撞上对侧新边界应正常触发');
  });
});
