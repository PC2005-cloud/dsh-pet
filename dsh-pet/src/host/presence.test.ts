/**
 * 可见性登记表的单元测试：心跳、隐藏、过期与 display 映射。
 *
 * 跑法：node --experimental-strip-types --test src/host/presence.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { PRESENCE_TTL_MS, PresenceStore } from './presence.ts';

describe('PresenceStore —— 客户端可见性', () => {
  test('可见上报 → 对应端可见，另一端不受影响', () => {
    const store = new PresenceStore();
    store.report('a', 'web', true, 1_000);
    assert.equal(store.visibleOn('web', 1_000), true);
    assert.equal(store.visibleOn('desktop', 1_000), false);
    assert.equal(store.visibleForDisplay('web', 1_000), true);
    assert.equal(store.visibleForDisplay('desktop', 1_000), false);
    assert.equal(store.visibleForDisplay('both', 1_000), true);
  });

  test('隐藏上报立刻生效，不需要等 TTL', () => {
    const store = new PresenceStore();
    store.report('a', 'web', true, 1_000);
    store.report('a', 'web', false, 2_000);
    assert.equal(store.visibleOn('web', 2_000), false);
  });

  test('多标签页互不覆盖：一个隐藏，另一个可见仍然算可见', () => {
    const store = new PresenceStore();
    store.report('tab-a', 'web', true, 1_000);
    store.report('tab-b', 'web', false, 2_000);
    assert.equal(store.visibleOn('web', 2_000), true);
  });

  test('超过 TTL 的登记自然过期（崩溃/断网兜底）', () => {
    const store = new PresenceStore();
    store.report('a', 'web', true, 1_000);
    assert.equal(store.visibleOn('web', 1_000 + PRESENCE_TTL_MS), true);
    assert.equal(store.visibleOn('web', 1_000 + PRESENCE_TTL_MS + 1), false);
  });

  test('both 只要求任一端可见：桌面还亮着时浏览器最小化不该静音', () => {
    const store = new PresenceStore();
    store.report('desk', 'desktop', true, 1_000);
    assert.equal(store.visibleForDisplay('both', 1_000), true);
    assert.equal(store.visibleForDisplay('web', 1_000), false);
  });

  test('display=none / 未知值一律不可见', () => {
    const store = new PresenceStore();
    store.report('a', 'web', true, 1_000);
    assert.equal(store.visibleForDisplay('none', 1_000), false);
    assert.equal(store.visibleForDisplay('', 1_000), false);
  });

  test('snapshot 只数有效期内的客户端', () => {
    const store = new PresenceStore();
    store.report('a', 'web', true, 1_000);
    store.report('b', 'desktop', true, 1_000);
    assert.deepEqual(store.snapshot(1_000), { web: true, desktop: true, clients: 2 });
    assert.deepEqual(store.snapshot(1_000 + PRESENCE_TTL_MS + 1), {
      web: false,
      desktop: false,
      clients: 0,
    });
  });
});
