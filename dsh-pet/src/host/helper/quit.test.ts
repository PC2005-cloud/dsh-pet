/**
 * 请 Helper 优雅退出的两条契约：宿主侧的请求构造（./quit.ts）与 helper 侧的 /quit 端点（runtime/bridge.js）。
 *
 * 为什么要有这一条：Windows 上 `child.kill()` 是 TerminateProcess，helper 的 before-quit 不跑，
 * 托盘图标没人删——重启几次通知区就多几个幽灵图标。修复依赖「宿主发 /quit → helper 自己 app.quit()」，
 * 所以两边都必须被钉住：地址怎么拼、令牌怎么校验、不合法时会不会误杀桌宠。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';
import { HELPER_QUIT_PATH, HELPER_QUIT_REQUEST_MS, HELPER_QUIT_WAIT_MS, quitUrlOf, requestHelperQuit } from './quit.ts';

const require = createRequire(import.meta.url);

/** 轮询等待条件成立；超时即失败（不用固定 sleep 等 20ms 的退出定时器）。 */
async function waitUntil(check: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check(), `条件应在 ${timeoutMs}ms 内成立`);
}

/** 造一个记录调用、返回指定状态的 fetch 替身。 */
function makeFetch(status: number, onCall?: (url: string, init: RequestInit) => void): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    onCall?.(String(url), init ?? {});
    return new Response('ok', { status });
  }) as typeof fetch;
}

describe('quitUrlOf —— 回调地址换算成请退地址', () => {
  test('正常回调地址 → 同一端口的 /quit', () => {
    assert.equal(quitUrlOf('http://127.0.0.1:51234/respond'), `http://127.0.0.1:51234${HELPER_QUIT_PATH}`);
  });

  test('形状不认识 → 原样返回（请求会失败，由调用方兜底硬杀）', () => {
    assert.equal(quitUrlOf('http://127.0.0.1:51234/other'), 'http://127.0.0.1:51234/other');
    assert.equal(quitUrlOf(''), '');
  });
});

describe('requestHelperQuit —— 宿主侧请退请求', () => {
  test('没有回调地址 → 不发请求、返回 false', async () => {
    let called = false;
    const fetchImpl = makeFetch(200, () => {
      called = true;
    });
    assert.equal(await requestHelperQuit({ callbackUrl: '', token: 't', fetchImpl }), false);
    assert.equal(called, false);
  });

  test('没有令牌 → 不发请求、返回 false（令牌是唯一凭据，没有它只能硬杀）', async () => {
    let called = false;
    const fetchImpl = makeFetch(200, () => {
      called = true;
    });
    assert.equal(await requestHelperQuit({ callbackUrl: 'http://127.0.0.1:1/respond', fetchImpl }), false);
    assert.equal(called, false);
  });

  test('地址与令牌齐全 → POST 到 /quit 并带退出令牌头', async () => {
    let seenUrl = '';
    let seenInit: RequestInit = {};
    const fetchImpl = makeFetch(200, (url, init) => {
      seenUrl = url;
      seenInit = init;
    });
    const accepted = await requestHelperQuit({
      callbackUrl: 'http://127.0.0.1:51234/respond',
      token: 'abc123',
      fetchImpl,
    });
    assert.equal(accepted, true);
    assert.equal(seenUrl, 'http://127.0.0.1:51234/quit');
    assert.equal(seenInit.method, 'POST');
    assert.equal((seenInit.headers as Record<string, string>)['x-dsh-pet-helper-token'], 'abc123');
  });

  test('helper 回 403 / 500 → false（调用方据此退回硬杀）', async () => {
    for (const status of [403, 500]) {
      const accepted = await requestHelperQuit({
        callbackUrl: 'http://127.0.0.1:51234/respond',
        token: 'abc123',
        fetchImpl: makeFetch(status),
      });
      assert.equal(accepted, false, `status ${status} 不应被当成受理`);
    }
  });

  test('请求抛错 → false，不把异常抛给停止流程', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    const accepted = await requestHelperQuit({
      callbackUrl: 'http://127.0.0.1:51234/respond',
      token: 'abc123',
      fetchImpl,
    });
    assert.equal(accepted, false);
  });

  test('超时取调用方上界，且不超过默认值', async () => {
    let seenInit: RequestInit = {};
    const fetchImpl = makeFetch(200, (_url, init) => {
      seenInit = init;
    });
    await requestHelperQuit({ callbackUrl: 'http://127.0.0.1:51234/respond', token: 't', fetchImpl });
    assert.ok(seenInit.signal instanceof AbortSignal, '必须带超时信号，否则端口不应答会挂住配置保存');
    assert.ok(HELPER_QUIT_REQUEST_MS <= 1000, '请退请求本身必须短超时');
    assert.ok(HELPER_QUIT_WAIT_MS <= 1500, '等它自己退的宽限不能长到拖住保存');
  });
});

describe('runtime bridge /quit 端点 —— 真起回调服务器验证令牌与退出钩子', () => {
  const { createBridge } = require('../../../runtime/electron-helper/main/bridge.js') as {
    createBridge: (deps: Record<string, unknown>) => {
      startCallback: () => unknown;
      callbackUrl: () => string;
    };
  };

  /** 起一个带令牌的 bridge，等回调服务器拿到端口；返回地址与「onQuit 被调了几次」。 */
  async function startBridge(callbackToken: string): Promise<{ url: string; quits: () => number; stop: () => void }> {
    let quits = 0;
    const bridge = createBridge({
      isBridge: true,
      prefix: 'dsh-pet-bridge:',
      origin: 'http://127.0.0.1:1',
      token: undefined,
      callbackToken,
      onQuit: () => {
        quits += 1;
      },
    });
    const server = bridge.startCallback() as { close: (cb?: () => void) => void };
    for (let i = 0; i < 100 && !bridge.callbackUrl(); i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.ok(bridge.callbackUrl(), '回调服务器应在 1s 内就绪');
    return {
      url: quitUrlOf(bridge.callbackUrl()),
      quits: () => quits,
      stop: () => server.close(),
    };
  }

  test('带对令牌 → 200 且触发退出钩子（before-quit 才有机会销毁托盘）', async () => {
    const { url, quits, stop } = await startBridge('secret-token');
    try {
      const resp = await fetch(url, { method: 'POST', headers: { 'x-dsh-pet-helper-token': 'secret-token' } });
      assert.equal(resp.status, 200);
      await waitUntil(() => quits() === 1);
      assert.equal(quits(), 1);
    } finally {
      stop();
    }
  });

  test('令牌不对 → 403 且不退出（本机别的进程不能随手关掉桌宠）', async () => {
    const { url, quits, stop } = await startBridge('secret-token');
    try {
      const resp = await fetch(url, { method: 'POST', headers: { 'x-dsh-pet-helper-token': 'wrong' } });
      assert.equal(resp.status, 403);
      // 403 分支在 onQuit 之前就 return：响应已回，说明它不可能再被调用
      assert.equal(quits(), 0);
    } finally {
      stop();
    }
  });

  test('没配令牌 → 一律 403，不认任何请退请求', async () => {
    const { url, quits, stop } = await startBridge('');
    try {
      const resp = await fetch(url, { method: 'POST' });
      assert.equal(resp.status, 403);
      assert.equal(quits(), 0);
    } finally {
      stop();
    }
  });
});
