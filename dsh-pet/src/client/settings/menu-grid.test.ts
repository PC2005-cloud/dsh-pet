/** 「右键菜单」网格（src/client/settings/menu-grid.ts）的契约测试：点按、Alt+方向键、拖动与边界。 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { MENU_ORDER } from '../../shared/menu/catalog.ts';
import { menuSelectionRows, type MenuSelectionRow } from '../../shared/menu/selection.ts';
import {
  isDragClickGuarded,
  makeMenuGrid,
  menuGridKeyDelta,
  menuGridNeighbor,
  type MenuGridProps,
} from './menu-grid.ts';

interface Node {
  tag: unknown;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;

const rt = {
  h,
  t: (key: string) => key,
  useState: (init: unknown) => [init, () => {}],
  useEffect: () => {},
  useRef: (initial: unknown) => ({ current: initial }),
  useCallback: (fn: unknown) => fn,
};

const Grid = makeMenuGrid(rt as never);

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  const self =
    typeof element.tag === 'function' ? flatten((element.tag as (p: unknown) => unknown)(element.props)) : [element];
  return self.concat(flatten(element.props.children));
}

/**
 * 渲染网格并收集回调。
 *
 * @param value - 条目级 menu。
 * @param busy - 是否保存中。
 */
function renderGrid(value: readonly string[], busy = false): { seen: MenuSelectionRow[][]; nodes: Node[] } {
  const seen: MenuSelectionRow[][] = [];
  const tree = Grid({
    rows: menuSelectionRows(value),
    busy,
    showIndex: value.length > 0,
    onChange: (next: readonly MenuSelectionRow[]) => seen.push([...next]),
  } as MenuGridProps);
  return { seen, nodes: flatten(tree) };
}

const tiles = (nodes: Node[]): Node[] => nodes.filter((node) => node.props['data-menu-id'] !== undefined);
const tileOf = (nodes: Node[], id: string): Node => nodes.find((node) => node.props['data-menu-id'] === id) as Node;
const byClass = (nodes: Node[], className: string): Node[] =>
  nodes.filter((node) => String(node.props.className ?? '').includes(className));
const idsOf = (rows: readonly MenuSelectionRow[]): string[] => rows.filter((row) => row.on).map((row) => row.id);

const click = (node: Node): void => (node.props.onClick as () => void)();
const keyDown = (node: Node, key: string, altKey = true): { prevented: boolean } => {
  let prevented = false;
  (node.props.onKeyDown as (e: { key: string; altKey: boolean; preventDefault: () => void }) => void)({
    key,
    altKey,
    preventDefault: () => {
      prevented = true;
    },
  });
  return { prevented };
};
const dragStart = (node: Node): void =>
  (node.props.onDragStart as (e: { dataTransfer: { setData: () => void } }) => void)({
    dataTransfer: { setData: () => {} },
  });
const dragOver = (node: Node): void => {
  const over = node.props.onDragOver as ((e: { preventDefault: () => void }) => void) | undefined;
  assert.ok(over !== undefined, '显示项必须挂 dragover');
  over({ preventDefault: () => {} });
};

describe('menuGrid —— 纯逻辑', () => {
  test('Alt + 方向键：上下左右都映射到位移，无 Alt 不映射', () => {
    assert.equal(menuGridKeyDelta('ArrowUp', true), -1);
    assert.equal(menuGridKeyDelta('ArrowLeft', true), -1);
    assert.equal(menuGridKeyDelta('ArrowDown', true), 1);
    assert.equal(menuGridKeyDelta('ArrowRight', true), 1);
    assert.equal(menuGridKeyDelta('ArrowDown', false), null);
    assert.equal(menuGridKeyDelta('Enter', true), null);
  });

  test('邻居：中间项有前后、首项无前、末项无后、隐藏项返回 null', () => {
    const rows = menuSelectionRows([]);
    const shown = rows.filter((row) => row.on);
    assert.equal(menuGridNeighbor(shown, 'show-balance', -1), 'open-site');
    assert.equal(menuGridNeighbor(shown, 'show-balance', 1), 'balance-list');
    assert.equal(menuGridNeighbor(shown, 'open-site', -1), null);
    assert.equal(menuGridNeighbor(shown, 'more', 1), null);
    assert.equal(menuGridNeighbor(shown, 'chat', 1), 'meme');
  });

  test('拖动后的 click 保护窗口：120ms 内吞掉，之后放行', () => {
    assert.equal(isDragClickGuarded(null, 1_000), false);
    assert.equal(isDragClickGuarded(1_000, 1_000), true);
    assert.equal(isDragClickGuarded(1_000, 1_119), true);
    assert.equal(isDragClickGuarded(1_000, 1_120), false);
  });
});

describe('MenuGrid —— 点按', () => {
  test('点已显示项：隐藏它；14 格都渲染', () => {
    const { seen, nodes } = renderGrid([]);
    assert.equal(tiles(nodes).length, MENU_ORDER.length);
    click(tileOf(nodes, 'chat'));
    assert.deepEqual(
      idsOf(seen[0] as MenuSelectionRow[]),
      MENU_ORDER.filter((id) => id !== 'chat'),
    );
  });

  test('点未显示项：加回并排在最末', () => {
    const { seen, nodes } = renderGrid(['chat']);
    click(tileOf(nodes, 'whisper'));
    assert.deepEqual(idsOf(seen[0] as MenuSelectionRow[]), ['chat', 'whisper']);
  });

  test('只剩一项时点它无效；隐藏项仍可点', () => {
    const { seen, nodes } = renderGrid(['chat']);
    click(tileOf(nodes, 'chat'));
    assert.deepEqual(seen, []);
    click(tileOf(nodes, 'open-site'));
    assert.deepEqual(idsOf(seen[0] as MenuSelectionRow[]), ['chat', 'open-site']);
  });
});

describe('MenuGrid —— 键盘调序', () => {
  test('Alt+↓：首项与第二项换位，并 preventDefault', () => {
    const { seen, nodes } = renderGrid([]);
    const result = keyDown(tileOf(nodes, 'open-site'), 'ArrowDown');
    assert.equal(result.prevented, true);
    assert.deepEqual(idsOf(seen[0] as MenuSelectionRow[]).slice(0, 2), [MENU_ORDER[1], MENU_ORDER[0]]);
  });

  test('Alt+→ 与 Alt+↓ 等价，Alt+← 与 Alt+↑ 等价', () => {
    const right = renderGrid([]);
    keyDown(tileOf(right.nodes, 'open-site'), 'ArrowRight');
    assert.deepEqual(idsOf(right.seen[0] as MenuSelectionRow[]).slice(0, 2), [MENU_ORDER[1], MENU_ORDER[0]]);

    const left = renderGrid([]);
    keyDown(tileOf(left.nodes, MENU_ORDER[1]), 'ArrowLeft');
    assert.deepEqual(idsOf(left.seen[0] as MenuSelectionRow[]).slice(0, 2), [MENU_ORDER[1], MENU_ORDER[0]]);
  });

  test('到边界：首项 Alt+↑ 不发变更，但仍 preventDefault（Alt+← 可能触发后退）', () => {
    const { seen, nodes } = renderGrid([]);
    const result = keyDown(tileOf(nodes, 'open-site'), 'ArrowUp');
    assert.equal(result.prevented, true);
    assert.deepEqual(seen, []);
  });

  test('末项 Alt+↓ 同样停在边界', () => {
    const { seen, nodes } = renderGrid([]);
    const result = keyDown(tileOf(nodes, 'more'), 'ArrowDown');
    assert.equal(result.prevented, true);
    assert.deepEqual(seen, []);
  });

  test('不带 Alt 的方向键不调序', () => {
    const { seen, nodes } = renderGrid([]);
    const result = keyDown(tileOf(nodes, 'open-site'), 'ArrowDown', false);
    assert.equal(result.prevented, false);
    assert.deepEqual(seen, []);
  });

  test('busy 时不调序', () => {
    const { seen, nodes } = renderGrid([], true);
    keyDown(tileOf(nodes, 'open-site'), 'ArrowDown');
    assert.deepEqual(seen, []);
  });
});

describe('MenuGrid —— 拖动调序', () => {
  test('拖到自身：不触发重排', () => {
    const { seen, nodes } = renderGrid([]);
    dragStart(tileOf(nodes, 'open-site'));
    dragOver(tileOf(nodes, 'open-site'));
    assert.deepEqual(seen, []);
  });

  test('拖到第三项上：源项落到那个位置', () => {
    const { seen, nodes } = renderGrid([]);
    dragStart(tileOf(nodes, 'open-site'));
    dragOver(tileOf(nodes, MENU_ORDER[2]));
    assert.deepEqual(idsOf(seen[0] as MenuSelectionRow[]).slice(0, 3), [MENU_ORDER[1], MENU_ORDER[2], MENU_ORDER[0]]);
  });

  test('同一目标连续 dragover 只重排一次（鬼畜闪动的回归）', () => {
    const { seen, nodes } = renderGrid([]);
    dragStart(tileOf(nodes, 'open-site'));
    dragOver(tileOf(nodes, MENU_ORDER[2]));
    dragOver(tileOf(nodes, MENU_ORDER[2]));
    dragOver(tileOf(nodes, MENU_ORDER[2]));
    assert.equal(seen.length, 1);
  });

  test('隐藏项不参与：draggable=false、没有 dragover、没有序号', () => {
    const { nodes } = renderGrid(['chat']);
    const hidden = tileOf(nodes, 'open-site');
    assert.equal(hidden.props.draggable, false);
    assert.equal(hidden.props.onDragOver, undefined);
    assert.equal(byClass([hidden], 'menuTileIdx').length, 0);
    assert.equal(tileOf(nodes, 'chat').props.draggable, true);
  });

  test('拖完 120ms 内的 click 被忽略，之后恢复', () => {
    const realNow = Date.now;
    let clock = 1_000_000;
    Date.now = () => clock;
    try {
      const { seen, nodes } = renderGrid([]);
      dragStart(tileOf(nodes, 'open-site'));
      (tileOf(nodes, 'open-site').props.onDragEnd as () => void)();
      click(tileOf(nodes, 'show-balance'));
      assert.deepEqual(seen, [], '落点后的补点击不能顺手切掉刚挪好的项');
      clock += 200;
      click(tileOf(nodes, 'show-balance'));
      assert.equal(seen.length, 1);
    } finally {
      Date.now = realNow;
    }
  });
});
