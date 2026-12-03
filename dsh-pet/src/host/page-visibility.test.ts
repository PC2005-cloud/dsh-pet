import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PAGE_VISIBLE_TTL_MS, PageVisibilityStore } from './page-visibility.ts';

/** 固定的上报时刻：断言不依赖真实时钟。 */
const T0 = 1_000_000;

describe('PageVisibilityStore —— 默认值与上报', () => {
  test('从未上报 → 不可见，且不算过期', () => {
    const store = new PageVisibilityStore();
    assert.deepEqual(store.read(T0), { visible: false, expired: false });
  });

  test('上报可见 → 立即可见', () => {
    const store = new PageVisibilityStore();
    store.set(true, T0);
    assert.deepEqual(store.read(T0), { visible: true, expired: false });
  });

  test('上报不可见 → 不可见，原因不是过期（即使早已超过 TTL）', () => {
    const store = new PageVisibilityStore();
    store.set(false, T0);
    assert.deepEqual(
      store.read(T0 + PAGE_VISIBLE_TTL_MS * 10),
      { visible: false, expired: false },
      '页面主动报过不可见，就不该在日志里算成过期',
    );
  });
});

describe('PageVisibilityStore —— 过期', () => {
  test('TTL 内仍然可见', () => {
    const store = new PageVisibilityStore();
    store.set(true, T0);
    assert.equal(store.read(T0 + PAGE_VISIBLE_TTL_MS - 1).visible, true, '差 1ms 未到期，不能提前判死');
  });

  test('到 TTL 即不可见，且原因为过期', () => {
    const store = new PageVisibilityStore();
    store.set(true, T0);
    assert.deepEqual(store.read(T0 + PAGE_VISIBLE_TTL_MS), { visible: false, expired: true });
  });

  test('再次上报会续命', () => {
    const store = new PageVisibilityStore();
    store.set(true, T0);
    store.set(true, T0 + PAGE_VISIBLE_TTL_MS - 1);
    assert.equal(store.read(T0 + PAGE_VISIBLE_TTL_MS + 1).visible, true, '心跳没断就不该过期');
  });
});
