/**
 * Codex 工作目标协议的契约测试：thread_id 转深链、opener 调用、错误传递和内置注册。
 */
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { CODEX_PROTOCOL, codexThreadUrl, createCodexWorkTarget, ensureCodexWorkTarget } from './codex-work-target.ts';
import {
  listOpenWorkTargets,
  openWorkTarget,
  registerOpenWorkTarget,
  resetOpenWorkTargets,
} from './open-work-target.ts';

afterEach(() => resetOpenWorkTargets());

describe('codexThreadUrl —— thread_id 转官方深链', () => {
  test('生成 codex://threads/<thread-id>', () => {
    assert.equal(codexThreadUrl('019e3983-a93a-...'), 'codex://threads/019e3983-a93a-...');
    assert.equal(CODEX_PROTOCOL, 'codex');
  });

  test('thread_id 始终作为单个路径段编码', () => {
    const id = 'thread 1/a?b#c';
    assert.equal(codexThreadUrl(id), 'codex://threads/' + encodeURIComponent(id));
  });

  test('空串、控制字符和超长 ID 被拒绝', () => {
    assert.throws(() => codexThreadUrl('   '), /codex thread id 无效/);
    assert.throws(() => codexThreadUrl('thread\nid'), /codex thread id 无效/);
    assert.throws(() => codexThreadUrl('a'.repeat(257)), /codex thread id 无效/);
  });
});

describe('createCodexWorkTarget —— open-work-target 处理器', () => {
  test('把生成好的深链交给注入的 opener', async () => {
    const opened: string[] = [];
    const target = createCodexWorkTarget(async (url) => {
      opened.push(url);
    });
    assert.equal(target.protocol, 'codex');
    await target.open({ id: 'thread-1' });
    assert.deepEqual(opened, ['codex://threads/thread-1']);
  });

  test('opener 抛错时原样拒绝，由路由转成 generate-error', async () => {
    const target = createCodexWorkTarget(async () => {
      throw new Error('opener failed');
    });
    await assert.rejects(async () => {
      await target.open({ id: 'thread-1' });
    }, /opener failed/);
  });
});

describe('ensureCodexWorkTarget —— 内置业务注册', () => {
  test('注册一次 codex，重复装配不抛错且不会重复列出', () => {
    ensureCodexWorkTarget();
    ensureCodexWorkTarget();
    assert.deepEqual(
      listOpenWorkTargets().protocols.filter((protocol) => protocol === 'codex'),
      ['codex'],
    );
  });

  test('已有同协议处理器时不覆盖，仍调用原处理器', async () => {
    const seen: string[] = [];
    const dispose = registerOpenWorkTarget({
      protocol: 'codex',
      open: ({ id }) => {
        seen.push(id);
      },
    });
    try {
      ensureCodexWorkTarget();
      assert.deepEqual(await openWorkTarget('codex', 'thread-1'), { ok: true });
      assert.deepEqual(seen, ['thread-1']);
    } finally {
      dispose();
    }
  });
});
