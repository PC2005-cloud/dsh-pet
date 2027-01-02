/**
 * 面板图片预览的渲染契约：独立模式缺失平台原语时走本地灯箱，DSH 模式仍用 ImageLightbox。
 *
 * 只钉节点属性与回调接线，不启动 react。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { ROUTE_PATH } from '../../shared/constants.ts';
import type { ChatPanelRuntime } from './runtime.ts';
import type { ChatPanelState } from './types.ts';
import { buildPanel } from './view.ts';
import { zh } from './locales/zh.ts';

interface Node {
  readonly tag: unknown;
  readonly props: Record<string, unknown>;
}

const h = ((tag: unknown, props?: Record<string, unknown> | null): Node => ({
  tag,
  props: props ?? {},
})) as unknown as ChatPanelRuntime['h'];

const t = ((key: string, params?: Record<string, unknown>) => {
  const text = (zh as Record<string, string>)[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_match: string, name: string) => String(params?.[name] ?? ''));
}) as unknown as ChatPanelRuntime['t'];

const baseRuntime = { h, t } as unknown as ChatPanelRuntime;
const previewUrl = ROUTE_PATH + '/attachment?id=' + encodeURIComponent('local:sha256:' + 'a'.repeat(64));

function walk(node: unknown, visit: (one: Node) => void): void {
  if (node === null || typeof node !== 'object') return;
  const one = node as Node;
  visit(one);
  const children = one.props.children;
  if (Array.isArray(children)) {
    for (const child of children) walk(child, visit);
    return;
  }
  walk(children, visit);
}

function byClass(root: unknown, className: string): Node | undefined {
  let found: Node | undefined;
  walk(root, (one) => {
    if (one.props.className === className) found = one;
  });
  return found;
}

function byTag(root: unknown, tag: unknown): Node | undefined {
  let found: Node | undefined;
  walk(root, (one) => {
    if (one.tag === tag) found = one;
  });
  return found;
}

function stateOf(overrides: Partial<ChatPanelState> = {}): ChatPanelState {
  return {
    pets: [],
    petId: 'main',
    messages: [],
    draft: '',
    attachment: undefined,
    busy: false,
    loading: false,
    error: '',
    selected: [],
    selecting: false,
    orphans: [],
    pending: null,
    visibleRounds: 10,
    previewUrl: undefined,
    roundsByEntry: {},
    personas: {},
    personaOpen: false,
    speaking: null,
    rounds: [],
    hasOlder: false,
    petName: '鲸鲸',
    assetRoot: '',
    memoryRounds: 5,
    hasMemoryLine: true,
    persona: '',
    onDraftKeyDown: () => {},
    onDraftCompositionStart: () => {},
    onDraftCompositionEnd: () => {},
    ...overrides,
  } as unknown as ChatPanelState;
}

describe('buildPanel —— 图片预览', () => {
  test('独立模式没有 ui：渲染本地灯箱与关闭按钮', () => {
    const root = buildPanel(baseRuntime, stateOf({ previewUrl, closeImage: () => {} }));
    const overlay = byClass(root, 'pet-chat-lightbox');
    assert.ok(overlay, '缺少平台原语时应渲染本地灯箱');
    assert.equal(overlay?.props.role, 'dialog');
    assert.equal(overlay?.props['aria-modal'], 'true');
    assert.equal(overlay?.props['aria-label'], '图片预览');
    const image = byClass(root, 'pet-chat-lightbox-img');
    assert.equal(image?.tag, 'img');
    assert.equal(image?.props.src, previewUrl);
    assert.equal(image?.props.alt, '对话图片');
    const close = byClass(root, 'pet-chat-lightbox-close');
    assert.equal(close?.tag, 'button');
    assert.equal(close?.props.children, '关闭');
    assert.equal(close?.props['aria-label'], '关闭');
    assert.equal(close?.props.autoFocus, true);
  });

  test('本地灯箱：点遮罩、关闭按钮或 Esc 关闭，点图片不关闭', () => {
    let closed = 0;
    const root = buildPanel(baseRuntime, stateOf({ previewUrl, closeImage: () => (closed += 1) }));
    const overlay = byClass(root, 'pet-chat-lightbox');
    const image = byClass(root, 'pet-chat-lightbox-img');
    const close = byClass(root, 'pet-chat-lightbox-close');
    assert.ok(overlay && image && close);
    let imageStopped = false;
    (image.props.onClick as (event: { stopPropagation: () => void }) => void)({
      stopPropagation: () => {
        imageStopped = true;
      },
    });
    assert.equal(imageStopped, true);
    assert.equal(closed, 0);
    (overlay.props.onClick as () => void)();
    assert.equal(closed, 1);
    let closeStopped = false;
    (close.props.onClick as (event: { stopPropagation: () => void }) => void)({
      stopPropagation: () => {
        closeStopped = true;
      },
    });
    assert.equal(closeStopped, true);
    assert.equal(closed, 2);
    let escapeStopped = false;
    (overlay.props.onKeyDown as (event: { key: string; stopPropagation: () => void }) => void)({
      key: 'Escape',
      stopPropagation: () => {
        escapeStopped = true;
      },
    });
    assert.equal(escapeStopped, true);
    assert.equal(closed, 3);
    (overlay.props.onKeyDown as (event: { key: string; stopPropagation: () => void }) => void)({
      key: 'Enter',
      stopPropagation: () => {},
    });
    assert.equal(closed, 3);
  });

  test('独立模式焦点不在灯箱内时，面板根节点 Esc 也能关闭预览', () => {
    let closed = 0;
    const root = buildPanel(baseRuntime, stateOf({ previewUrl, closeImage: () => (closed += 1) })) as Node;
    (root.props.onKeyDown as (event: { key: string }) => void)({ key: 'Escape' });
    assert.equal(closed, 1);
  });

  test('DSH 模式有 ui：仍渲染平台 ImageLightbox，不走本地灯箱', () => {
    let closed = 0;
    const runtime = {
      h,
      t,
      ui: { Modal: 'Modal', Button: 'Button', ImageLightbox: 'ImageLightbox' },
    } as unknown as ChatPanelRuntime;
    const root = buildPanel(runtime, stateOf({ previewUrl, closeImage: () => (closed += 1) }));
    const lightbox = byTag(root, 'ImageLightbox');
    assert.ok(lightbox, 'DSH 模式应继续使用平台灯箱');
    assert.equal(lightbox?.props.src, previewUrl);
    assert.deepEqual(lightbox?.props.labels, { dialog: '图片预览', close: '关闭' });
    (lightbox?.props.onClose as () => void)();
    assert.equal(closed, 1);
    assert.equal(byClass(root, 'pet-chat-lightbox'), undefined);
  });
});
