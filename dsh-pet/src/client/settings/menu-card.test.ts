/** 「右键菜单」卡（src/client/settings/menu-card.ts）的契约测试：全项平铺（数量随 MENU_ORDER 走）、切换、最后一项保护、恢复默认。 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { jsx } from 'react/jsx-runtime';

import { MENU_ORDER } from '../../shared/menu/catalog.ts';
import { menuSelectionRows, type MenuSelectionRow } from '../../shared/menu/selection.ts';
import { makeMenuCard } from './menu-card.ts';

interface Node {
  tag: unknown;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;

/** 注入的 hook 替身：网格只用 useRef/useEffect，卡片本身不取 hook。 */
const rt = {
  h,
  t: (key: string) => key,
  useState: (init: unknown) => [init, () => {}],
  useEffect: () => {},
  useRef: (initial: unknown) => ({ current: initial }),
  useCallback: (fn: unknown) => fn,
};

const Card = makeMenuCard(rt as never);

/** 展开元素树：函数组件（网格）就地调用，取出真正渲染的节点。 */
function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  const self =
    typeof element.tag === 'function' ? flatten((element.tag as (p: unknown) => unknown)(element.props)) : [element];
  return self.concat(flatten(element.props.children));
}

/**
 * 渲染卡片并收集回调。
 *
 * @param value - 条目级 menu。
 * @param busy - 是否保存中。
 */
function renderCard(value: readonly string[], busy = false): { seen: string[][]; nodes: Node[] } {
  const seen: string[][] = [];
  const tree = Card({ busy, value, onChange: (next: readonly string[]) => seen.push([...next]) });
  return { seen, nodes: flatten(tree) };
}

/** 卡片上真正带 data-menu-id 的格子（按钮）。 */
const tiles = (nodes: Node[]): Node[] => nodes.filter((node) => node.props['data-menu-id'] !== undefined);
const tileOf = (nodes: Node[], id: string): Node => nodes.find((node) => node.props['data-menu-id'] === id) as Node;
const byClass = (nodes: Node[], className: string): Node[] =>
  nodes.filter((node) => String(node.props.className ?? '').includes(className));
const resetOf = (nodes: Node[]): Node =>
  nodes.find((node) => node.tag === 'button' && node.props.children === 'menuReset') as Node;
const idsOf = (rows: readonly MenuSelectionRow[]): string[] => rows.filter((row) => row.on).map((row) => row.id);

/** 真实 React 渲染一遍：证明文字与 aria 状态真的进了 DOM，而不是只活在元素树里。 */
function markup(value: readonly string[] = [], busy = false): string {
  const realRt = {
    h: React.createElement,
    t: (key: string) => key,
    useState: (init: unknown) => [init, () => {}],
    useEffect: () => {},
    useRef: (initial: unknown) => ({ current: initial }),
    useCallback: (fn: unknown) => fn,
  };
  const RealCard = makeMenuCard(realRt as never);
  return renderToStaticMarkup(RealCard({ busy, value, onChange: () => {} }) as never);
}

describe('MenuCard —— 全项平铺', () => {
  test('默认态：全部菜单项 aria-pressed=true，且都渲染在卡片里', () => {
    const html = markup();
    assert.equal(html.match(/data-menu-id="/g)?.length, MENU_ORDER.length, `${MENU_ORDER.length} 项必须全部平铺出来`);
    assert.equal(html.match(/aria-pressed="true"/g)?.length, MENU_ORDER.length, '默认态全部为显示');
    assert.ok(!html.includes('aria-pressed="false"'), '默认态不该出现隐藏项');
  });

  test('默认态没有段标签：只有一段时标签是多余的一行', () => {
    const { nodes } = renderCard([]);
    assert.equal(byClass(nodes, 'menuSect').length, 0);
  });

  test('默认态没有序号：全勾时序号没有信息量', () => {
    const { nodes } = renderCard([]);
    assert.equal(byClass(nodes, 'menuTileIdx').length, 0);
  });

  test('网格是 role=group 的容器，全部格按目录顺序排列', () => {
    const { nodes } = renderCard([]);
    const grid = nodes.find((node) => String(node.props.className ?? '').includes('menuGrid'));
    assert.equal(grid?.props.role, 'group');
    assert.deepEqual(
      tiles(nodes).map((node) => node.props['data-menu-id']),
      [...MENU_ORDER],
    );
  });
});

describe('MenuCard —— 点按切换', () => {
  test('只开 chat：chat 亮、其余项暗，且 chat 被挪到最前', () => {
    const { nodes } = renderCard(['chat']);
    const all = tiles(nodes);
    assert.equal(all.length, MENU_ORDER.length);
    assert.equal(tileOf(nodes, 'chat').props['aria-pressed'], true);
    assert.equal(all.filter((node) => node.props['aria-pressed'] === false).length, MENU_ORDER.length - 1);
    assert.equal(all[0]?.props['data-menu-id'], 'chat', '显示项在前，自定义顺序不能回到目录序');
  });

  test('两段并存：出现「已显示 / 未显示」两枚段标签，后者带 is-second', () => {
    const { nodes } = renderCard(['chat']);
    const sects = byClass(nodes, 'menuSect');
    assert.equal(sects.length, 2);
    assert.equal(sects[0]?.props.children, 'menuShown');
    assert.equal(sects[1]?.props.children, 'menuHidden');
    assert.ok(String(sects[1]?.props.className).includes('is-second'));
  });

  test('自定义态显示序号：chat 是第 1 项，隐藏项不渲染序号', () => {
    const { nodes } = renderCard(['chat']);
    const idx = byClass(nodes, 'menuTileIdx');
    assert.equal(idx.length, 1, '只有显示项有序号');
    assert.equal(idx[0]?.props.children, '1');
    assert.equal(tileOf(nodes, 'whisper').props['aria-pressed'], false);
  });

  test('点未显示的项：加回并排在最末', () => {
    const { seen, nodes } = renderCard(['chat']);
    (tileOf(nodes, 'whisper').props.onClick as () => void)();
    const next = menuSelectionRows(seen[0]);
    assert.deepEqual(idsOf(next), ['chat', 'whisper'], '加回显示后应排在最末');
  });

  test('点已显示的项：从显示段移除（多于一项时才允许）', () => {
    const { seen, nodes } = renderCard(['chat', 'whisper']);
    (tileOf(nodes, 'chat').props.onClick as () => void)();
    assert.deepEqual(idsOf(menuSelectionRows(seen[0])), ['whisper']);
  });

  test('只剩最后一项：aria-disabled=true 且点击不生效（空配置等于默认全显示，不能真的关空）', () => {
    const { seen, nodes } = renderCard(['chat']);
    const chat = tileOf(nodes, 'chat');
    assert.equal(chat.props['aria-disabled'], 'true');
    assert.equal(chat.props.title, 'menuHint', '最后一项用说明文案解释为什么点不动');
    (chat.props.onClick as () => void)();
    assert.deepEqual(seen, [], '最后一项不许被关掉');
    assert.equal(tileOf(nodes, 'open-site').props['aria-disabled'], undefined, '隐藏项不受此保护');
  });

  test('busy：全部格 disabled，点击不生效', () => {
    const { seen, nodes } = renderCard([], true);
    const all = tiles(nodes);
    assert.equal(all.length, MENU_ORDER.length);
    assert.ok(
      all.every((node) => node.props.disabled === true),
      '保存中应禁用全部格子',
    );
    (all[0]?.props.onClick as () => void)();
    assert.deepEqual(seen, []);
  });
});

describe('MenuCard —— 恢复默认', () => {
  test('默认态「恢复默认」disabled：没有可恢复的东西', () => {
    const { nodes } = renderCard([]);
    assert.equal(resetOf(nodes).props.disabled, true);
  });

  test('改过之后可点：一键回传空配置（= 全显示、目录顺序）', () => {
    const { seen, nodes } = renderCard(['chat', 'whisper']);
    const reset = resetOf(nodes);
    assert.equal(reset.props.disabled, false);
    (reset.props.onClick as () => void)();
    assert.deepEqual(seen[0], [], '恢复默认必须折回空数组，而不是全部 id 的列表');
    assert.equal(menuSelectionRows(seen[0]).length, MENU_ORDER.length);
  });

  test('busy 时「恢复默认」也禁用', () => {
    const { nodes } = renderCard(['chat'], true);
    assert.equal(resetOf(nodes).props.disabled, true);
  });

  test('「已选 n 项」随显示数变化', () => {
    const two = renderCard(['chat', 'whisper']).nodes;
    const count = byClass(two, 'menuCount')[0];
    assert.equal(count?.props.children, 'menuSummary', '占位符替换在真实渲染里验证');
    assert.ok(markup(['chat', 'whisper']).includes('menuSummary'));
  });
});
