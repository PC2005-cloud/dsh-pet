/**
 * 独立模式「右键菜单」卡：目录读取、选显/排序写回与面板渲染。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { runInNewContext } from 'node:vm';

import { MENU_DESKTOP_ONLY, MENU_LABELS, MENU_ORDER } from '../../shared/menu/catalog.ts';
import { coreScript } from './script/core.ts';
import { menuCardScript } from './script/menu-card.ts';
import { overlayScript } from './script/overlay.ts';
import { widgetsScript } from './script/widgets.ts';

interface FakeNode {
  nodeType: number;
  attrs: Record<string, string>;
  className?: string;
  children: FakeNode[];
  listeners: Record<string, (event?: unknown) => void>;
  textContent: string;
  style: Record<string, string>;
  characterData?: string;
  append(...kids: FakeNode[]): void;
  setAttribute(name: string, value: string): void;
  addEventListener(name: string, fn: (event?: unknown) => void): void;
  removeEventListener(): void;
  remove(): void;
  contains(node: unknown): boolean;
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number };
}

interface Probe {
  state: { globals: { menu: string[] } };
  menuRows(selected: unknown): { id: string; label: string; desktopOnly: boolean; on: boolean }[];
  menuSelectionConfig(rows: unknown[]): string[];
  setMenuRowOn(rows: unknown[], id: string, on: boolean): unknown[];
  moveMenuRow(rows: unknown[], source: string, target: string): unknown[];
  menuCard(): FakeNode;
  body: FakeNode;
}

function probe(): Probe {
  const node = (text = ''): FakeNode => {
    const el: FakeNode = {
      nodeType: 1,
      attrs: {},
      children: [],
      listeners: {},
      textContent: text,
      style: {},
      append(...kids) {
        el.children.push(...kids.filter((kid) => kid !== null && kid !== undefined));
      },
      setAttribute(name, value) {
        el.attrs[name] = String(value);
      },
      addEventListener(name, fn) {
        el.listeners[name] = fn;
      },
      removeEventListener() {},
      remove() {
        el.attrs.removed = 'true';
      },
      contains(target) {
        return target === el || el.children.some((child) => child.contains(target));
      },
      getBoundingClientRect: () => ({ left: 800, top: 40, right: 900, bottom: 68, width: 100, height: 28 }),
    };
    return el;
  };
  const body = node();
  const document = {
    body,
    createElement: () => node(),
    createElementNS: () => node(),
    createTextNode: (text: string) => ({ nodeType: 3, textContent: text, attrs: {}, children: [] }),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  const window = {
    innerWidth: 1000,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
  };
  const script = [
    coreScript('/dsh-pet-7340', {
      voices: [],
      defaultVoice: 'edge/zh-CN-XiaoyiNeural',
      defaultClickSoundName: 'click-duck.wav',
      fonts: [],
      displays: [],
      corners: [],
      portMin: 1,
      portMax: 65535,
      physics: {},
      font: {},
      weights: { idle: 10, turn: 5, move: 5 },
      powerContextProviderId: 'powercontext',
      menu: {
        order: MENU_ORDER,
        labels: MENU_LABELS,
        desktopOnly: [...MENU_DESKTOP_ONLY],
      },
    }),
    widgetsScript(),
    overlayScript(),
    menuCardScript(),
    'globalThis.__probe = { state, menuRows, menuSelectionConfig, setMenuRowOn, moveMenuRow, menuCard, body: document.body };',
  ].join('\n');
  const context: Record<string, unknown> = {
    document,
    window,
    location: { hash: '' },
    history: { replaceState() {} },
    URLSearchParams,
    console,
  };
  runInNewContext(script, context);
  return context.__probe as Probe;
}

function walk(node: FakeNode, out: FakeNode[] = []): FakeNode[] {
  out.push(node);
  for (const child of node.children) walk(child, out);
  return out;
}

describe('独立模式 右键菜单 —— 选显与顺序', () => {
  test('空配置显示全部，自定义选显按配置顺序排在前', () => {
    const api = probe();
    const rows = api.menuRows([]);
    assert.equal(
      rows.every((row) => row.on),
      true,
    );
    assert.deepEqual([...rows.map((row) => row.id)], [...MENU_ORDER]);
    const picked = api.menuRows(['todo', 'chat']);
    assert.deepEqual([...picked.slice(0, 2).map((row) => row.id)], ['todo', 'chat']);
    assert.deepEqual(
      [...picked.filter((row) => !row.on).map((row) => row.id)],
      MENU_ORDER.filter((id) => id !== 'todo' && id !== 'chat'),
    );
  });

  test('全显且目录顺序折回空数组，拖动只在已显示段内移动', () => {
    const api = probe();
    assert.deepEqual([...api.menuSelectionConfig(api.menuRows([]))], []);
    const moved = api.moveMenuRow(api.menuRows([]), 'chat', 'todo');
    assert.deepEqual([...api.menuSelectionConfig(moved).slice(0, 3)], ['open-site', 'show-balance', 'balance-list']);
    assert.ok(api.menuSelectionConfig(moved).indexOf('chat') < api.menuSelectionConfig(moved).indexOf('todo'));
  });

  test('点击面板项可以隐藏，摘要同步更新', () => {
    const api = probe();
    api.state.globals = { menu: [] };
    const card = api.menuCard();
    const summary = walk(card).find((item) => item.attrs['aria-haspopup'] === 'dialog');
    assert.ok(summary, '需要菜单摘要按钮');
    assert.ok(
      walk(summary).some((item) => item.textContent === '已选 ' + MENU_ORDER.length + ' 项'),
      '初始摘要显示全部项',
    );
    summary.listeners.click();
    const panel = walk(api.body).find((item) => item.className === 'dsh-pet-cfg__menuPanel');
    assert.ok(panel, '摘要按钮打开菜单面板');
    const chat = walk(panel).find(
      (item) =>
        item.className === 'dsh-pet-cfg__menuItem' && item.children.some((child) => child.textContent === '对话'),
    );
    assert.ok(chat, '面板里必须有对话项');
    chat.listeners.click();
    assert.equal(api.state.globals.menu.includes('chat'), false);
    assert.equal(api.state.globals.menu.length, MENU_ORDER.length - 1);
    assert.ok(
      walk(summary).some((item) => item.textContent === '已选 ' + (MENU_ORDER.length - 1) + ' 项'),
      '摘要必须跟着选显更新',
    );
  });
});
