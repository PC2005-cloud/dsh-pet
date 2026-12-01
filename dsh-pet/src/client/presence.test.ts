/**
 * 浏览器可见性上报的单元测试：初始心跳、visibilitychange、pagehide 与卸载。
 *
 * 跑法：node --experimental-strip-types --test src/client/presence.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installPresenceReporter, type PresenceBody, type PresenceDom } from './presence.ts';

/** 最小 DOM 替身：只实现 installPresenceReporter 用到的监听与 visibilityState。 */
class FakeDom implements PresenceDom {
  visibilityState = 'visible';
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }

  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

describe('installPresenceReporter —— 页面可见性心跳', () => {
  test('安装即上报可见；隐藏/恢复即时上报', () => {
    const doc = new FakeDom();
    const win = new FakeDom();
    const posts: { body: PresenceBody; keepalive: boolean }[] = [];
    const dispose = installPresenceReporter({
      doc,
      win,
      intervalMs: 60_000,
      makeId: () => 'tab-1',
      post: (body, keepalive) => posts.push({ body, keepalive }),
    });

    assert.deepEqual(posts[0], {
      body: { client: 'tab-1', surface: 'web', visible: true },
      keepalive: false,
    });

    doc.visibilityState = 'hidden';
    doc.emit('visibilitychange');
    assert.equal(posts[posts.length - 1]?.body.visible, false);

    doc.visibilityState = 'visible';
    doc.emit('visibilitychange');
    assert.equal(posts[posts.length - 1]?.body.visible, true);

    dispose();
    assert.equal(posts[posts.length - 1]?.body.visible, false, '卸载时补一次不可见让宿主尽快停');
    assert.equal(posts[posts.length - 1]?.keepalive, true);
    assert.equal(doc.count('visibilitychange'), 0);
    assert.equal(win.count('pagehide'), 0);
  });

  test('pagehide 发 keepalive 的不可见', () => {
    const doc = new FakeDom();
    const win = new FakeDom();
    const posts: { body: PresenceBody; keepalive: boolean }[] = [];
    const dispose = installPresenceReporter({
      doc,
      win,
      intervalMs: 60_000,
      makeId: () => 'tab-2',
      post: (body, keepalive) => posts.push({ body, keepalive }),
    });
    win.emit('pagehide');
    assert.deepEqual(posts[posts.length - 1], {
      body: { client: 'tab-2', surface: 'web', visible: false },
      keepalive: true,
    });
    dispose();
  });

  test('没有 document（非浏览器环境）时安装为 no-op', () => {
    const dispose = installPresenceReporter({
      doc: undefined,
      win: undefined,
      post: () => assert.fail('不应上报'),
    });
    assert.doesNotThrow(() => dispose());
  });
});
