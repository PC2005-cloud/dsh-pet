/** 下拉面板（src/client/settings/menu-panel.ts）的契约测试：两段、点选挪位、键盘与拖动重排。 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { MENU_ORDER } from '../../shared/menu/catalog.ts';
import { menuSelectionRows, type MenuSelectionRow } from '../../shared/menu/selection.ts';
import { makeMenuPanel } from './menu-panel.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  return [element, ...flatten(element.props?.children)];
}

/** 面板不用 useState，注入的 hook 只要够跑通即可；不依赖调用顺序。 */
const Panel = makeMenuPanel({
  h,
  t: (key: string) => key,
  useState: (init: unknown) => [init, () => {}],
  useEffect: () => {},
  useRef: (initial: unknown) => ({ current: initial }),
} as never);

/**
 * 渲染面板。
 *
 * @param value - 条目级 menu。
 */
function render(value: readonly string[]): { seen: MenuSelectionRow[][]; nodes: Node[] } {
  const seen: MenuSelectionRow[][] = [];
  const tree = Panel({
    rows: menuSelectionRows(value),
    busy: false,
    listRef: { current: null },
    onChange: (next: readonly MenuSelectionRow[]) => seen.push([...next]),
  } as never);
  return { seen, nodes: flatten(tree) };
}

const byClass = (nodes: Node[], className: string): Node[] =>
  nodes.filter((node) => String(node.props.className ?? '').includes(className));
const itemOf = (nodes: Node[], id: string): Node => nodes.find((node) => node.props['data-menu-id'] === id) as Node;
const idsOf = (rows: readonly MenuSelectionRow[]): string[] => rows.filter((row) => row.on).map((row) => row.id);

describe('MenuPanel —— 两段', () => {
  test('默认：所有目录项在已显示段，未显示段不出现', () => {
    const { nodes } = render([]);
    assert.equal(nodes.filter((node) => node.props['data-menu-id'] !== undefined).length, MENU_ORDER.length);
    assert.equal(byClass(nodes, 'is-hidden').length, 0, '默认没有未显示的项');
  });

  test('隐藏过一项：它落在未显示段，且没有拖动柄', () => {
    const { nodes } = render(['chat']);
    const hidden = byClass(nodes, 'is-hidden')[0] as Node;
    assert.equal(hidden.props['data-menu-id'], MENU_ORDER.filter((id) => id !== 'chat')[0], '未显示段按目录顺序排');
    assert.equal(byClass([hidden], 'menuGrip').length, 0, '未显示的项不该有拖动柄');
    assert.equal(hidden.props.onDragOver, undefined, '未显示的项不接受拖放');
  });

  test('仅 Web 的「指定位置」显示网页标签', () => {
    const { nodes } = render([]);
    const tags = flatten(itemOf(nodes, 'pick-position')).map((node) => node.props.children);
    assert.ok(tags.includes('menuWeb'), 'webOnly 项需要带「网页」标签');
  });
});

describe('MenuPanel —— 点选', () => {
  test('点已显示的项：隐藏它，回传的行里它变成未显示', () => {
    const { seen, nodes } = render([]);
    (itemOf(nodes, 'chat').props.onClick as () => void)();
    const next = seen[0] as MenuSelectionRow[];
    assert.ok(!idsOf(next).includes('chat'), '隐藏后不该还在已显示列表');
  });

  test('点未显示的项：加回并排到最末', () => {
    const { seen, nodes } = render(['chat']);
    const hidden = byClass(nodes, 'is-hidden')[0] as Node;
    (hidden.props.onClick as () => void)();
    const next = seen[0] as MenuSelectionRow[];
    assert.equal(idsOf(next)[idsOf(next).length - 1], String(hidden.props['data-menu-id']), '加回的项应排在最末');
  });

  test('恢复默认：回传默认全显示的行（动画由 apply 负责，不直接调 onChange）', () => {
    const { seen, nodes } = render(['chat']);
    const reset = nodes.find((node) => node.tag === 'button' && node.props.children === 'menuReset') as Node;
    (reset.props.onClick as () => void)();
    const next = seen[0] as MenuSelectionRow[];
    assert.equal(next.length, MENU_ORDER.length, '恢复默认应回到全部项');
    assert.ok(
      next.every((row) => row.on),
      '恢复默认后所有项都应显示',
    );
  });
});

describe('MenuPanel —— 键盘与拖动重排', () => {
  test('↑↓ 在已显示段内移动：↓ 把第一项换到第二项的位置', () => {
    const { seen, nodes } = render([]);
    const grip = byClass(nodes, 'menuGrip')[0] as Node;
    (grip.props.onKeyDown as (e: { key: string; preventDefault: () => void }) => void)({
      key: 'ArrowDown',
      preventDefault: () => {},
    });
    assert.deepEqual(idsOf(seen[0] as MenuSelectionRow[]).slice(0, 2), [MENU_ORDER[1], MENU_ORDER[0]]);
  });

  test('键盘另一端与首项：已在最前时 ↑ 不做任何事', () => {
    const { seen, nodes } = render([]);
    const grip = byClass(nodes, 'menuGrip')[0] as Node;
    (grip.props.onKeyDown as (e: { key: string; preventDefault: () => void }) => void)({
      key: 'ArrowUp',
      preventDefault: () => {},
    });
    assert.deepEqual(seen, [], '到顶时不该发变更');
  });

  test('拖动柄：拖到第三项上，源项落到那个位置', () => {
    const { seen, nodes } = render([]);
    const grip = byClass(nodes, 'menuGrip')[0] as Node;
    (grip.props.onDragStart as (e: unknown) => void)({ dataTransfer: { setData: () => {} } });
    (itemOf(nodes, MENU_ORDER[2]).props.onDragOver as (e: { preventDefault: () => void }) => void)({
      preventDefault: () => {},
    });
    assert.deepEqual(idsOf(seen[0] as MenuSelectionRow[]).slice(0, 3), [MENU_ORDER[1], MENU_ORDER[2], MENU_ORDER[0]]);
  });

  test('同一目标连续 dragover 只重排一次（鬼畜闪动的回归）', () => {
    const { seen, nodes } = render([]);
    const grip = byClass(nodes, 'menuGrip')[0] as Node;
    (grip.props.onDragStart as (e: unknown) => void)({ dataTransfer: { setData: () => {} } });
    const over = itemOf(nodes, MENU_ORDER[2]).props.onDragOver as (e: { preventDefault: () => void }) => void;
    over({ preventDefault: () => {} });
    over({ preventDefault: () => {} });
    over({ preventDefault: () => {} });
    assert.equal(seen.length, 1, 'dragover 每帧都发，同一目标只能触发一次重排');
  });
});
