/**
 * 工作状态叶子解析：DSH 会话 ID 与第三方目标 ID/协议各自保留；老宿主缺字段时归一为空。
 *
 * 只测解析边界——聚合与优先级归 host/work-status.test.ts。
 * 跑法：node --experimental-strip-types --test src/shared/work-status.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveWorkStatusTarget, toWorkStatus } from './work-status.ts';

describe('toWorkStatus —— sessionId 解析', () => {
  test('带 sessionId → 原样保留，供点气泡跳会话', () => {
    const snap = toWorkStatus({ state: 'working', task: '改文件', sessionId: 'session-abc' });
    assert.equal(snap?.sessionId, 'session-abc');
  });

  test('缺字段 / null（老宿主或外部槽）→ null，气泡因此不可点', () => {
    assert.equal(toWorkStatus({ state: 'working', task: null })?.sessionId, null);
    assert.equal(toWorkStatus({ state: 'working', task: null, sessionId: null })?.sessionId, null);
  });

  test('空串 / 哨兵 unknown / 非字符串 → null（不让气泡跳到不存在的地方）', () => {
    for (const sessionId of ['', 'unknown', 42, {}, true]) {
      assert.equal(toWorkStatus({ state: 'working', task: null, sessionId })?.sessionId, null);
    }
  });

  test('空闲快照也带 sessionId: null', () => {
    assert.deepEqual(toWorkStatus({ state: null, task: null }), {
      state: null,
      task: null,
      sessionId: null,
      id: null,
      protocol: null,
    });
  });
});

describe('toWorkStatus —— 第三方目标字段', () => {
  test('id/protocol 原样保留，供第三方点击目标使用', () => {
    const snap = toWorkStatus({
      state: 'working',
      task: null,
      id: 'thread-1',
      protocol: 'codex',
    });
    assert.equal(snap?.id, 'thread-1');
    assert.equal(snap?.protocol, 'codex');
  });

  test('缺字段 / null / 空串 / 非字符串 → null', () => {
    assert.equal(toWorkStatus({ state: 'working', task: null })?.id, null);
    assert.equal(toWorkStatus({ state: 'working', task: null })?.protocol, null);
    for (const value of ['', '   ', null, 42, {}, true]) {
      const snap = toWorkStatus({ state: 'working', task: null, id: value, protocol: value });
      assert.equal(snap?.id, null);
      assert.equal(snap?.protocol, null);
    }
  });
});

describe('resolveWorkStatusTarget —— 工作气泡点击去向', () => {
  test('DSH 会话：只有 sessionId → 走原有会话跳转', () => {
    assert.deepEqual(resolveWorkStatusTarget(toWorkStatus({ state: 'working', task: null, sessionId: 'session-1' })), {
      kind: 'dsh',
      sessionId: 'session-1',
    });
  });

  test('第三方目标：protocol 与 id 都在 → 走第三方打开', () => {
    assert.deepEqual(
      resolveWorkStatusTarget(
        toWorkStatus({
          state: 'working',
          task: null,
          sessionId: 'session-1',
          protocol: 'codex',
          id: 'thread-1',
        }),
      ),
      { kind: 'third-party', protocol: 'codex', id: 'thread-1' },
    );
  });

  test('没有目标：空快照或外部写入无目标 → 不可点', () => {
    assert.deepEqual(resolveWorkStatusTarget(null), { kind: 'none' });
    assert.deepEqual(resolveWorkStatusTarget(toWorkStatus({ state: 'working', task: '外部任务' })), {
      kind: 'none',
    });
  });

  test('protocol 非空但缺 id → 不可点，不回退 DSH', () => {
    assert.deepEqual(
      resolveWorkStatusTarget(
        toWorkStatus({ state: 'working', task: null, sessionId: 'session-1', protocol: 'codex' }),
      ),
      { kind: 'none' },
    );
  });
});
