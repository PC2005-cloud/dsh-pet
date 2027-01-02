/**
 * 消息头像与消息节点的渲染契约：头像地址必须按素材根与版本号生成。
 *
 * 只钉节点属性，不引 jsdom；用假的 `h` 记录树。
 * 跑法：node --experimental-strip-types --test src/client/chat/view-message.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { avatarNode, messageNode } from './view-message.ts';
import { ROUTE_PATH } from '../../shared/constants.ts';
import type { ChatMessageView } from './api.ts';
import type { ChatPanelRuntime } from './runtime.ts';
import { zh } from './locales/zh.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as ChatPanelRuntime['h'];

/** 中文桩：本文件不断言文案，只用它满足运行时契约。 */
const t = ((key: string) => (zh as Record<string, string>)[key] ?? key) as unknown as ChatPanelRuntime['t'];

const message: ChatMessageView = { role: 'assistant', text: '在的', ts: 1 };
const dshImage = {
  attachmentId: 'sha256:' + 'a'.repeat(64),
  mediaType: 'image/png',
  bytes: 24,
  width: 8,
  height: 8,
} as const;
const localImage = {
  attachmentId: 'local:sha256:' + 'b'.repeat(64),
  mediaType: 'image/png',
  bytes: 24,
  width: 8,
  height: 8,
} as const;

function bubbleChildren(node: Node): unknown[] {
  const bubble = (node.props.children as unknown[])[1] as Node;
  return bubble.props.children as unknown[];
}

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

  test('独立模式遇到 DSH 图片：显示文字占位，不渲染 img 或按钮', () => {
    const node = messageNode(h, t, {
      message: { ...message, role: 'user', image: dshImage },
      isMe: true,
      assetRoot: 'baimao',
      avatarVersion: 3,
      onOpenImage: () => {},
      standalone: true,
    }) as unknown as Node;
    const imageNode = bubbleChildren(node)[1] as Node;
    assert.equal(imageNode.tag, 'div');
    assert.equal(imageNode.props.className, 'pet-chat-img-missing');
    assert.equal(imageNode.props.role, 'note');
    assert.equal(imageNode.props.children, 'DSH 图片，无法显示');
  });

  test('DSH 模式仍渲染 DSH 图片按钮与 img', () => {
    const node = messageNode(h, t, {
      message: { ...message, role: 'user', image: dshImage },
      isMe: true,
      assetRoot: 'baimao',
      avatarVersion: 3,
      onOpenImage: () => {},
    }) as unknown as Node;
    const imageNode = bubbleChildren(node)[1] as Node;
    assert.equal(imageNode.tag, 'button');
    const img = imageNode.props.children as Node;
    assert.equal(img.tag, 'img');
    assert.equal(img.props.src, ROUTE_PATH + '/attachment?id=' + encodeURIComponent(dshImage.attachmentId));
  });

  test('独立模式仍正常渲染本地图片', () => {
    const node = messageNode(h, t, {
      message: { ...message, role: 'user', image: localImage },
      isMe: true,
      assetRoot: 'baimao',
      avatarVersion: 3,
      onOpenImage: () => {},
      standalone: true,
    }) as unknown as Node;
    const imageNode = bubbleChildren(node)[1] as Node;
    assert.equal(imageNode.tag, 'button');
    const img = imageNode.props.children as Node;
    assert.equal(img.tag, 'img');
    assert.equal(img.props.src, ROUTE_PATH + '/attachment?id=' + encodeURIComponent(localImage.attachmentId));
  });
});
