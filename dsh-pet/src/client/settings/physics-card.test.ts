/**
 * 物理卡（src/client/settings/physics-card.ts）的契约测试：
 * 四个开关按物理参数显示勾选态（缺键按各自默认），点开关只回传对应字段的补丁。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { DEFAULT_PHYSICS } from '../../shared/physics/constants.ts';
import { makePhysicsCard } from './physics-card.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;

const t = (key: string) => key;

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  return [element, ...flatten(element.props?.children)];
}

/** 按文案找开关格：`<div class=toggle><label><input><span>文案</span>…`。 */
function toggle(tree: unknown, label: string): { input: Node; span: Node } {
  for (const cell of flatten(tree).filter((n) => n.props?.className === 'dsh-pet-cfg__toggle')) {
    const label_ = (cell.props.children as Node[]).find((n) => n.tag === 'label')!;
    const [input, span] = label_.props.children as Node[];
    if (span!.props.children === label) return { input: input!, span: span! };
  }
  throw new Error(`找不到开关：${label}`);
}

function render(physics: Partial<typeof DEFAULT_PHYSICS> = {}, patches: Array<Record<string, unknown>> = []) {
  const Card = makePhysicsCard({ h, t } as never);
  const tree = Card({
    busy: false,
    physics: { ...DEFAULT_PHYSICS, ...physics },
    onChange: (patch: Record<string, unknown>) => patches.push(patch),
  });
  return tree;
}

describe('physics-card —— 拖拽开关', () => {
  test('默认关「只移动」、默认开「弹簧跟手」', () => {
    const tree = render();
    assert.equal(toggle(tree, 'physicsDragMoveOnly').input.props.checked, false);
    assert.equal(toggle(tree, 'physicsDragSpring').input.props.checked, true);
  });

  test('缺键按各自默认：只移动关、弹簧开', () => {
    const bare: Partial<typeof DEFAULT_PHYSICS> = { ...DEFAULT_PHYSICS };
    delete bare.dragMoveOnly;
    delete bare.dragSpring;
    const tree = render(bare);
    assert.equal(toggle(tree, 'physicsDragMoveOnly').input.props.checked, false);
    assert.equal(toggle(tree, 'physicsDragSpring').input.props.checked, true);
  });

  test('勾上「只移动」只回传 dragMoveOnly，不连带改其它字段', () => {
    const patches: Array<Record<string, unknown>> = [];
    const tree = render({}, patches);
    const { input } = toggle(tree, 'physicsDragMoveOnly');
    (input.props.onChange as (e: { target: { checked: boolean } }) => void)({ target: { checked: true } });
    assert.deepEqual(patches, [{ dragMoveOnly: true }]);
  });

  test('关掉「弹簧跟手」只回传 dragSpring', () => {
    const patches: Array<Record<string, unknown>> = [];
    const tree = render({}, patches);
    const { input } = toggle(tree, 'physicsDragSpring');
    (input.props.onChange as (e: { target: { checked: boolean } }) => void)({ target: { checked: false } });
    assert.deepEqual(patches, [{ dragSpring: false }]);
  });

  test('busy 时四个开关都禁用', () => {
    const Card = makePhysicsCard({ h, t } as never);
    const tree = Card({ busy: true, physics: DEFAULT_PHYSICS, onChange: () => {} });
    for (const label of ['physicsCeilingBounce', 'physicsPetCollision', 'physicsDragSpring', 'physicsDragMoveOnly']) {
      assert.equal(toggle(tree, label).input.props.disabled, true, `${label} 应禁用`);
    }
  });
});
