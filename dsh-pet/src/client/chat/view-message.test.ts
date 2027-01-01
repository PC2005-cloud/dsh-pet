/**
 * 消息头像与消息节点的渲染契约：头像地址必须按素材根与版本号生成。
 *
 * 只钉节点属性，不引 jsdom；用假的 `h` 记录树。
 * 跑法：node --experimental-strip-types --test src/client/chat/view-message.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { avatarNode, eventNode, messageNode } from './view-message.ts';
import { ROUTE_PATH } from '../../shared/constants.ts';
import type { ChatMessageView } from './api.ts';
import type { ChatPanelRuntime } from './runtime.ts';
import type { ChatPanelState } from './types.ts';
import { zh } from './locales/zh.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as ChatPanelRuntime['h'];

/** 中文桩：本文件不断言文案，只用它满足运行时契约。 */
const t = ((key: string) => (zh as Record<string, string>)[key] ?? key) as unknown as ChatPanelRuntime['t'];

const message: ChatMessageView = { role: 'assistant', text: '在的', ts: 1 };

describe('avatarNode', () => {
  test('宠物侧按素材根与版本号拼地址', () => {
    const node = avatarNode(h, false, 'baimao', 7) as unknown as Node;
    assert.equal(node.tag, 'img');
    assert.equal(node.props.className, 'pet-chat-avatar');
    assert.equal(node.props.src, ROUTE_PATH + '/logo?root=baimao&v=7');
  });

  test('没有素材根时只带版本号（宿主回默认 logo）', () => {
    const node = avatarNode(h, false, '', 7) as unknown as Node;
    assert.equal(node.props.src, ROUTE_PATH + '/logo?v=7');
  });

  test('用户侧是内联 SVG，不吃头像地址', () => {
    const node = avatarNode(h, true, 'baimao', 7) as unknown as Node;
    assert.equal(node.tag, 'svg');
    assert.equal(node.props.src, undefined);
  });

  test('版本号变化 → 头像 URL 变化（破缓存靠这一点）', () => {
    const first = avatarNode(h, false, 'baimao', 1) as unknown as Node;
    const second = avatarNode(h, false, 'baimao', 2) as unknown as Node;
    assert.notEqual(first.props.src, second.props.src);
  });
});

describe('messageNode', () => {
  test('宠物消息的头像跟随传入的素材根与版本号', () => {
    const node = messageNode(h, t, {
      message,
      isMe: false,
      assetRoot: 'baimao',
      avatarVersion: 3,
      onOpenImage: () => {},
    }) as unknown as Node;
    const avatar = (node.props.children as unknown[])[0] as Node;
    assert.equal(avatar.props.src, ROUTE_PATH + '/logo?root=baimao&v=3');
  });

  test('用户消息的头像仍是 SVG', () => {
    const node = messageNode(h, t, {
      message: { ...message, role: 'user' },
      isMe: true,
      assetRoot: 'baimao',
      avatarVersion: 3,
      onOpenImage: () => {},
    }) as unknown as Node;
    const avatar = (node.props.children as unknown[])[0] as Node;
    assert.equal(avatar.tag, 'svg');
  });
});

describe('eventNode', () => {
  const state = {
    assetRoot: 'baimao',
    avatarVersion: 2,
    showImage: () => {},
  } as unknown as ChatPanelState;
  const rt = { h, t } as unknown as ChatPanelRuntime;

  test('碎碎念 / 看屏幕等冒泡消息：宠物气泡 + 种类标签 + 时间', () => {
    const node = eventNode(
      rt,
      state,
      { ts: Date.now(), kind: 'glance-auto', text: '屏幕上是什么' },
    ) as unknown as Node;
    assert.equal(node.props.className, 'pet-chat-event');
    assert.equal(node.props['data-kind'], 'glance-auto');
    const [body, meta] = node.props.children as [Node, Node];
    assert.equal(body.props.className, 'pet-chat-msg is-pet');
    const bubble = (body.props.children as unknown[])[1] as Node;
    const text = (bubble.props.children as unknown[])[0] as Node;
    assert.equal(text.props.children, '屏幕上是什么');
    assert.equal(meta.props.className, 'pet-chat-time is-pet pet-chat-event-meta');
    const [kind, stamp] = meta.props.children as [Node, string];
    assert.equal(kind.props.children, '看屏幕·自动');
    assert.match(stamp, /^\d{2}:\d{2}:\d{2}$/);
  });

  test('看屏幕记录带「删除」按钮，点击请求确认；碎碎念不渲染删除按钮', () => {
    const asked: unknown[] = [];
    const stateWithDelete = {
      ...state,
      askDeleteEvent: (event: unknown) => asked.push(event),
    } as unknown as ChatPanelState;
    const event = { ts: 123, kind: 'glance-manual', text: '看屏幕', shot: '2027-01-01_090131_manual.jpg' };
    const node = eventNode(rt, stateWithDelete, event) as unknown as Node;
    const meta = (node.props.children as unknown[])[1] as Node;
    const children = meta.props.children as unknown[];
    const del = children[2] as Node;
    assert.equal(del.tag, 'button');
    assert.equal(del.props.className, 'pet-chat-event-del');
    assert.equal(del.props.children, '删除');
    assert.match(String(del.props.title), /看屏幕/);
    (del.props.onClick as () => void)();
    assert.deepEqual(asked, [event]);

    const whisper = eventNode(rt, stateWithDelete, { ts: 124, kind: 'whisper', text: '碎碎念' }) as unknown as Node;
    const whisperMeta = (whisper.props.children as unknown[])[1] as Node;
    assert.equal((whisperMeta.props.children as unknown[])[2], null);
  });

  test('配图走表情包地址；手动看屏幕 / 投喂 / 待办各有标签', () => {
    const node = eventNode(
      rt,
      state,
      { ts: 1, kind: 'whisper', text: '开饭了', image: '热米饭' },
    ) as unknown as Node;
    const body = (node.props.children as unknown[])[0] as Node;
    const bubble = (body.props.children as unknown[])[1] as Node;
    const imgBtn = (bubble.props.children as unknown[])[1] as Node;
    const img = imgBtn.props.children as Node;
    assert.match(decodeURIComponent(String(img.props.src)), /热米饭/);
    const labelOf = (kind: string): unknown => {
      const built = eventNode(rt, state, { ts: 1, kind, text: 'x' }) as unknown as Node;
      const meta = (built.props.children as unknown[])[1] as Node;
      const kindNode = (meta.props.children as unknown[])[0] as Node;
      return kindNode.props.children;
    };
    assert.equal(labelOf('glance-manual'), '看屏幕·手动');
    assert.equal(labelOf('whisper-manual'), '碎碎念');
    assert.equal(labelOf('broadcast'), '投喂');
    assert.equal(labelOf('todo'), '待办提醒');
    assert.equal(labelOf('future-kind'), 'future-kind', '未知种类原样显示');
  });

  test('看屏幕回复带归档截图：气泡里显示截图缩略图，点开走大图预览', () => {
    const shown: string[] = [];
    const stateWithPreview = {
      ...state,
      showImage: (url: string) => shown.push(url),
    } as unknown as ChatPanelState;
    const node = eventNode(rt, stateWithPreview, {
      ts: Date.now(),
      kind: 'glance-manual',
      text: '屏幕上是代码',
      shot: '2026-12-31_234752_manual.jpg',
    }) as unknown as Node;
    const body = (node.props.children as unknown[])[0] as Node;
    const bubble = (body.props.children as unknown[])[1] as Node;
    const imgBtn = (bubble.props.children as unknown[])[1] as Node;
    assert.equal(imgBtn.tag, 'button');
    const img = imgBtn.props.children as Node;
    assert.equal(img.tag, 'img');
    assert.equal(img.props.src, '/dsh-pet-7340/glance-shot?name=2026-12-31_234752_manual.jpg');
    (imgBtn.props.onClick as () => void)();
    assert.deepEqual(shown, ['/dsh-pet-7340/glance-shot?name=2026-12-31_234752_manual.jpg']);
  });
});
