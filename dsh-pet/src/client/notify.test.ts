/**
 * 通知引擎的单元测试：会话名注入与「前台要不要提醒」这条判定。
 *
 * 会话名那组：四种取不到的情形都必须退成 undefined，交给 shared 侧回落固定文案；
 * 抛错也要在这里收住，否则一条取名失败会把弹窗本身带下水。
 * 提醒那组钉住 #357 的四组合：聚焦 / 失焦 × 开关开 / 关。系统通知与工作状态播报共用这条判定。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUTE_PATH } from '../shared/constants.ts';
import { openWorkTarget, sessionTitleFrom, shouldRemind, type SessionNavigator } from './notify.ts';

/** 只实现命名能力的替身；跳转不参与本测试。 */
const namedBy = (title: string): SessionNavigator => ({ openSession: () => {}, sessionTitle: () => title });

describe('sessionTitleFrom', () => {
  test('服务给出了名字时原样返回', () => {
    assert.equal(sessionTitleFrom(namedBy('修复通知标题'), 's1'), '修复通知标题');
  });

  test('帧没带 sessionId 时返回 undefined，不拿空 id 去查', () => {
    assert.equal(sessionTitleFrom(namedBy('任何名字'), undefined), undefined);
  });

  test('没有注入器（旧版宿主）时返回 undefined', () => {
    assert.equal(sessionTitleFrom(undefined, 's1'), undefined);
  });

  test('服务没有命名能力时返回 undefined', () => {
    assert.equal(sessionTitleFrom({ openSession: () => {} }, 's1'), undefined);
  });

  test('服务抛错时收住，不波及弹窗', () => {
    const navigator: SessionNavigator = {
      openSession: () => {},
      sessionTitle: () => {
        throw new Error('会话列表还没加载');
      },
    };
    assert.equal(sessionTitleFrom(navigator, 's1'), undefined);
  });
});

describe('shouldRemind —— 前台聚焦时要不要提醒', () => {
  test('开关关闭 + 页面活跃 → 不提醒（维持原行为）', () => {
    assert.equal(shouldRemind(false, true), false);
  });

  test('开关关闭 + 页面不活跃 → 提醒', () => {
    assert.equal(shouldRemind(false, false), true);
  });

  test('开关打开 + 页面活跃 → 照常提醒', () => {
    assert.equal(shouldRemind(true, true), true);
  });

  test('开关打开 + 页面不活跃 → 照常提醒', () => {
    assert.equal(shouldRemind(true, false), true);
  });
});

/** 等动作里的 Promise 链跑完。 */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe('openWorkTarget —— 第三方目标动作', () => {
  test('向 /open-work-target 发 POST，请求体带 protocol 与 id', async () => {
    const originalFetch = globalThis.fetch;
    const originalWarn = console.warn;
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const warnings: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    console.warn = (...args: unknown[]) => warnings.push(args.join(' '));
    try {
      openWorkTarget('codex', 'thread-1');
      await flush();
      assert.equal(requests.length, 1);
      assert.equal(requests[0]?.url, ROUTE_PATH + '/open-work-target');
      assert.equal(requests[0]?.init?.method, 'POST');
      assert.deepEqual(JSON.parse(String(requests[0]?.init?.body)), { protocol: 'codex', id: 'thread-1' });
      assert.deepEqual(warnings, []);
    } finally {
      globalThis.fetch = originalFetch;
      console.warn = originalWarn;
    }
  });

  test('宿主不接受时只记录失败，不抛错', async () => {
    const originalFetch = globalThis.fetch;
    const originalWarn = console.warn;
    const warnings: string[] = [];
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, reason: 'unsupported', message: '未注册' }), {
        status: 200,
      })) as typeof fetch;
    console.warn = (...args: unknown[]) => warnings.push(args.join(' '));
    try {
      openWorkTarget('codex', 'thread-1');
      await flush();
      assert.equal(warnings.length, 1);
      assert.match(warnings[0] ?? '', /protocol=codex/);
    } finally {
      globalThis.fetch = originalFetch;
      console.warn = originalWarn;
    }
  });
});
