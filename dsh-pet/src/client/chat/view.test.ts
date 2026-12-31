/**
 * 对话面板列表合并契约：聊天轮与冒泡消息（看屏幕/碎碎念…）按时间排序、
 * 记忆线仍只切聊天轮、「加载更早」把更早的冒泡一起放出来、空态不被冒泡消息误触发。
 *
 * 用假 `h` 把节点记成 `{ tag, props }` 树，不启动 react。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { ChatRound } from './api.ts';
import { zh } from './locales/zh.ts';
import type { ChatPanelRuntime } from './runtime.ts';
import type { ChatPanelState } from './types.ts';
import { buildPanel } from './view.ts';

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
  return text.replace(/\{(\w+)\}/g, (_m: string, name: string) => String(params?.[name] ?? ''));
}) as unknown as ChatPanelRuntime['t'];

function stateOf(overrides: Partial<ChatPanelState> = {}): ChatPanelState {
  return {
    pets: [{ id: 'main', name: '鲸鲸', assetRoot: 'main' }],
    petId: 'main',
    messages: [],
    events: [],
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
    avatarVersion: 1,
    rounds: [],
    hasOlder: false,
    petName: '鲸鲸',
    assetRoot: 'main',
    memoryRounds: undefined,
    hasMemoryLine: false,
    persona: '',
    listRef: { current: null },
    draftRef: { current: null },
    showImage: () => {},
    ...overrides,
  } as unknown as ChatPanelState;
}

function roundOf(ts: number, userText: string): ChatRound {
  return {
    ts,
    user: { role: 'user', text: userText, ts },
    assistant: { role: 'assistant', text: '答' + userText, ts },
  };
}

/** 列表的直接子节点 → 可读的 key 序列（轮取 ts，冒泡取 event:ts:kind，记忆线取 memory-line）。 */
function listKeys(state: ChatPanelState): string[] {
  const root = buildPanel({ h, t, useState: (() => {}) as never, useEffect: () => {}, useRef: (() => {}) as never }, state) as unknown as Node;
  const list = (root.props.children as unknown[]).find(
    (one) => one !== null && typeof one === 'object' && (one as Node).props.className === 'pet-chat-list',
  ) as Node;
  return ((list.props.children as unknown[]) ?? [])
    .flat(2)
    .filter((one): one is Node => one !== null && typeof one === 'object' && typeof (one as Node).props.key === 'string')
    .map((one) => String(one.props.key));
}

describe('listNode —— 聊天轮与冒泡消息合并', () => {
  test('按时间把冒泡消息插进聊天轮之间，记忆线仍对在聊天轮的边界上', () => {
    const state = stateOf({
      rounds: [roundOf(100, '早'), roundOf(300, '晚')],
      events: [
        { ts: 50, kind: 'whisper', text: '碎碎念最早' },
        { ts: 200, kind: 'glance-manual', text: '看了屏幕' },
        { ts: 400, kind: 'todo', text: '提醒' },
      ],
      memoryRounds: 1,
      hasMemoryLine: true,
    });
    assert.deepEqual(listKeys(state), [
      'event:50:whisper',
      '100',
      'event:200:glance-manual',
      'memory-line',
      '300',
      'event:400:todo',
    ]);
  });

  test('有更早的轮没放出时，早于窗口起点的冒泡消息先不显示', () => {
    const state = stateOf({
      rounds: [roundOf(100, '窗口起点'), roundOf(300, '后面')],
      events: [
        { ts: 50, kind: 'whisper', text: '更早的冒泡' },
        { ts: 200, kind: 'glance-manual', text: '窗口里的冒泡' },
      ],
      hasOlder: true,
    });
    assert.deepEqual(listKeys(state), ['100', 'event:200:glance-manual', '300']);
  });

  test('只有冒泡消息没有聊天时也正常显示，不落空态', () => {
    const state = stateOf({
      events: [{ ts: 10, kind: 'glance-manual', text: '只剩冒泡' }],
    });
    const root = buildPanel({ h, t, useState: (() => {}) as never, useEffect: () => {}, useRef: (() => {}) as never }, state) as unknown as Node;
    const list = (root.props.children as unknown[]).find(
      (one) => one !== null && typeof one === 'object' && (one as Node).props.className === 'pet-chat-list',
    ) as Node;
    const children = list.props.children as unknown[];
    const hasHint = children.some(
      (one) => one !== null && typeof one === 'object' && (one as Node).props.className === 'pet-chat-hint',
    );
    assert.equal(hasHint, false);
    assert.deepEqual(listKeys(state), ['event:10:glance-manual']);
  });

  test('聊天与冒泡都为空才显示空态', () => {
    const state = stateOf({ loading: false });
    const root = buildPanel({ h, t, useState: (() => {}) as never, useEffect: () => {}, useRef: (() => {}) as never }, state) as unknown as Node;
    const list = (root.props.children as unknown[]).find(
      (one) => one !== null && typeof one === 'object' && (one as Node).props.className === 'pet-chat-list',
    ) as Node;
    const hint = (list.props.children as unknown[])[0] as Node;
    assert.equal(hint.props.className, 'pet-chat-hint');
    assert.equal(hint.props.children, '还没有聊过天');
  });
});
