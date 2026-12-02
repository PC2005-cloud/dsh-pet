/**
 * 物理卡的「恢复默认」契约：
 *   1. 按钮挂在本卡标题行的右侧动作组里；
 *   2. 点击只回传本卡管辖的字段，不碰「移动端效果」卡里的震动与体感开关；
 *   3. 没有默认值或保存中时按钮禁用。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { makePhysicsCard } from './physics-card.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;
const PhysicsCard = makePhysicsCard({ h, t: (key: string) => key } as never);

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  return [element, ...flatten(element.props?.children)];
}

const PHYSICS = {
  gravity: 1400,
  restitution: 0.78,
  groundFriction: 2.5,
  ceilingBounce: true,
  throwPower: 1,
  petCollision: true,
  dragSpring: true,
  impactAnimEnabled: true,
  flightTilt: true,
  hapticEnabled: true,
  tiltGravity: true,
  shakeThrow: true,
};

/** 默认值：与界面状态取不同数值，便于断言「回填的是默认值而不是当前值」。 */
const DEFAULTS = { ...PHYSICS };

/** 找到标题行右侧动作组里的那个按钮。 */
function resetButton(tree: unknown): Node {
  const acts = flatten(tree).find((node) => node.props?.className === 'dsh-pet-cfg__cardActs');
  assert.ok(acts, '标题行应有一个右侧动作组');
  const button = flatten(acts).find((node) => node.tag === 'button');
  assert.ok(button, '动作组里应有一个按钮');
  return button;
}

describe('PhysicsCard —— 恢复默认', () => {
  test('按钮在标题行右侧，文案取 cardReset', () => {
    const tree = PhysicsCard({
      busy: false,
      physics: PHYSICS,
      defaults: DEFAULTS,
      onReset: () => {},
      onChange: () => {},
    } as never);
    const button = resetButton(tree);
    assert.equal(button.props.children, 'cardReset');
    assert.equal(button.props.disabled, false);
  });

  test('点击只回传本卡字段，不含移动端效果卡的震动与体感开关', () => {
    const seen: unknown[] = [];
    const tree = PhysicsCard({
      busy: false,
      physics: { ...PHYSICS, gravity: 900 },
      defaults: DEFAULTS,
      onReset: (patch: unknown) => seen.push(patch),
      onChange: () => {},
    } as never);
    (resetButton(tree).props.onClick as () => void)();
    assert.deepEqual(seen, [
      {
        gravity: 1400,
        restitution: 0.78,
        groundFriction: 2.5,
        throwPower: 1,
        ceilingBounce: true,
        petCollision: true,
        dragSpring: true,
        impactAnimEnabled: true,
        flightTilt: true,
      },
    ]);
  });

  test('没有默认值（接口没取到）时禁用', () => {
    const tree = PhysicsCard({
      busy: false,
      physics: PHYSICS,
      defaults: null,
      onReset: () => {},
      onChange: () => {},
    } as never);
    assert.equal(resetButton(tree).props.disabled, true);
  });

  test('保存中禁用', () => {
    const tree = PhysicsCard({
      busy: true,
      physics: PHYSICS,
      defaults: DEFAULTS,
      onReset: () => {},
      onChange: () => {},
    } as never);
    assert.equal(resetButton(tree).props.disabled, true);
  });
});
