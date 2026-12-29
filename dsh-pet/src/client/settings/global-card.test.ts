/**
 * 全局开关卡（src/client/settings/global-card.ts）的契约测试。
 *
 * 两条契约：
 *   1. 全部开关的勾选态来自 `values`，切换回传的是配置字段名（键名错位会静默写坏别的开关）；
 *   2. 忙时全部禁用，一次切换只回调一次。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { makeGlobalCard, type GlobalFlags } from './global-card.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;
const GlobalCard = makeGlobalCard({ h, t: (key: string) => key } as never);

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  return [element, ...flatten(element.props?.children)];
}

const allOff: GlobalFlags = {
  notificationsEnabled: false,
  notifyWhenFocused: false,
  clickSoundEnabled: false,
  nameTooltipEnabled: false,
  automationSilent: false,
  confineToScreen: false,
  alwaysOnTop: false,
  showInTaskbar: false,
  trayEnabled: false,
};

/** 各开关的框，顺序即展示顺序。 */
const boxes = (tree: unknown): Node[] => flatten(tree).filter((node) => node.tag === 'input');

describe('GlobalCard —— 全局开关卡', () => {
  test('全部开关都在，勾选态来自 values', () => {
    const tree = GlobalCard({
      busy: false,
      values: { ...allOff, notificationsEnabled: true, trayEnabled: true },
      onChange: () => {},
    } as never);
    const found = boxes(tree);
    assert.equal(found.length, 9);
    assert.deepEqual(
      found.map((box) => box.props.checked),
      [true, false, false, false, false, false, false, false, true],
    );
  });

  test('每个开关回传自己的配置字段名', () => {
    const seen: Array<[string, boolean]> = [];
    const tree = GlobalCard({
      busy: false,
      values: allOff,
      onChange: (key: string, value: boolean) => seen.push([key, value]),
    } as never);
    for (const box of boxes(tree)) {
      (box.props.onChange as (e: { target: { checked: boolean } }) => void)({ target: { checked: true } });
    }
    assert.deepEqual(
      seen.map(([key]) => key),
      [
        'notificationsEnabled',
        'notifyWhenFocused',
        'automationSilent',
        'clickSoundEnabled',
        'nameTooltipEnabled',
        'confineToScreen',
        'alwaysOnTop',
        'showInTaskbar',
        'trayEnabled',
      ],
    );
    assert.ok(
      seen.every(([, value]) => value === true),
      '回传的必须是布尔值，不是事件对象',
    );
  });

  test('忙时全部禁用', () => {
    const tree = GlobalCard({ busy: true, values: allOff, onChange: () => {} } as never);
    for (const box of boxes(tree)) assert.equal(box.props.disabled, true);
  });

  test('按三个语义组展示，组标题和组内开关一一对应', () => {
    const tree = GlobalCard({ busy: false, values: allOff, onChange: () => {} } as never);
    const groups = flatten(tree).find((node) => node.props.className === 'dsh-pet-cfg__globalGroups');
    assert.ok(groups, '应有分组容器');
    const groupNodes = groups.props.children as Node[];
    assert.equal(groupNodes.length, 3);
    assert.deepEqual(
      groupNodes.map((group) => group.props['aria-label']),
      ['globalGroupNotify', 'globalGroupInteraction', 'globalGroupDesktop'],
    );
    assert.deepEqual(
      groupNodes.map((group) => flatten(group).filter((node) => node.tag === 'input').length),
      [3, 2, 4],
    );
    assert.deepEqual(
      groupNodes.map((group) => {
        const items = flatten(group).find((node) => node.props.className === 'dsh-pet-cfg__globalItems');
        return items === undefined ? -1 : flatten(items).filter((node) => node.tag === 'input').length;
      }),
      [3, 2, 4],
    );
    assert.deepEqual(
      groupNodes.map(
        (group) =>
          flatten(group).find((node) => node.props.className === 'dsh-pet-cfg__globalGroupTitle')?.props.children,
      ),
      ['globalGroupNotify', 'globalGroupInteraction', 'globalGroupDesktop'],
    );
  });
});
