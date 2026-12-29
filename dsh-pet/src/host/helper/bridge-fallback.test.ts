/**
 * bridge 回退（runtime/electron-helper/main/bridge.js）的行为测试。
 *
 * 真起本机宿主 HTTP 与回调服务器：回调不可达时直连宿主且不再写协议行；
 * 回调可达时保持桥接并只探测一次；直连的 Range / 流式响应与失败状态必须原样返回。
 */
import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { describe, test, type TestContext } from 'node:test';

const require = createRequire(import.meta.url);

type BridgeResponse = { id: number; status: number; contentType?: string; body?: string; file?: string };
type BridgeRequest = { id: number; method: string; url: string; body?: string; cb: string };

type Bridge = {
  hostRequest: (method: string, url: string, body?: string) => Promise<{ status: number; body?: string }>;
  handle: (request: Request) => Promise<Response>;
  startCallback: () => Server;
  callbackUrl: () => string;
};

type BridgeDeps = {
  isBridge: boolean;
  prefix: string;
  origin: string;
  token?: string;
  callbackToken: string;
  onQuit: () => void;
};

type SeenRequest = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
};

const { createBridge } = require('../../../runtime/electron-helper/main/bridge.js') as {
  createBridge: (deps: BridgeDeps) => Bridge;
};

const BRIDGE_PREFIX = 'dsh-pet-bridge:';

/** 轮询等待条件成立，超时即失败；不依赖固定时长的 sleep。 */
async function waitUntil(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(check(), `条件应在 ${timeoutMs}ms 内成立`);
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function closeServer(server: Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

/** 起一个记录请求的本地宿主替身；测试结束自动关闭。 */
async function startHost(
  t: TestContext,
  respond: (req: SeenRequest, res: ServerResponse) => void,
): Promise<{ origin: string; seen: SeenRequest[] }> {
  const seen: SeenRequest[] = [];
  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      const req: SeenRequest = {
        method: incoming.method ?? 'GET',
        url: incoming.url ?? '',
        headers: incoming.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      seen.push(req);
      respond(req, outgoing);
    });
  });
  const origin = await listen(server);
  t.after(async () => closeServer(server));
  return { origin, seen };
}

/** 截获桥接协议行（不吞掉其它 stdout 输出）。 */
function captureProtocol(t: TestContext, onLine?: (line: string) => void): { lines: string[] } {
  const lines: string[] = [];
  const stream = process.stdout as unknown as {
    write: (chunk: unknown, ...rest: unknown[]) => boolean;
  };
  const originalWrite = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => {
    const text = String(chunk);
    if (!text.startsWith(BRIDGE_PREFIX)) return originalWrite(chunk, ...rest);
    const line = text.trim();
    lines.push(line);
    onLine?.(line);
    return true;
  };
  t.after(() => {
    stream.write = originalWrite;
  });
  return { lines };
}

function makeBridge(origin: string): Bridge {
  return createBridge({
    isBridge: true,
    prefix: BRIDGE_PREFIX,
    origin,
    callbackToken: 'probe-token',
    onQuit: () => {},
  });
}

/** 起回调服务器并立即关闭它：模拟回程端口不可达、探测最终判定失败的路径。 */
async function startAndCloseCallback(bridge: Bridge): Promise<void> {
  const server = bridge.startCallback();
  await waitUntil(() => bridge.callbackUrl() !== '');
  await closeServer(server);
}

describe('bridge 回退 —— 回调不可达时直连宿主', () => {
  test('桥接请求：回调不可达时直连宿主，不写协议行也不等 45 秒', async (t) => {
    const protocol = captureProtocol(t);
    const host = await startHost(t, (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ from: 'direct', url: req.url }));
    });
    const bridge = makeBridge(host.origin);
    await startAndCloseCallback(bridge);

    const response = await bridge.handle(new Request('dsh-pet-bridge://dsh-pet/dsh-pet-7340/config?x=1&from=test'));

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      from: 'direct',
      url: '/dsh-pet-7340/config?x=1&from=test',
    });
    assert.deepEqual(
      host.seen.map((req) => [req.method, req.url]),
      [['GET', '/dsh-pet-7340/config?x=1&from=test']],
      '回调不可达时应由主进程直接请求宿主同源路由',
    );
    assert.equal(protocol.lines.length, 0, '走直连后不得再向宿主写桥接协议行');
  });

  test('宿主请求：回调不可达时 hostRequest 直连并透传方法、路径与 JSON 体', async (t) => {
    const protocol = captureProtocol(t);
    const host = await startHost(t, (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('saved');
    });
    const bridge = makeBridge(host.origin);
    await startAndCloseCallback(bridge);

    const result = await bridge.hostRequest('POST', '/dsh-pet-7340/pet-display', '{"id":"main","display":"web"}');

    assert.deepEqual(result, { status: 200, body: 'saved' });
    const req = host.seen[0]!;
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/dsh-pet-7340/pet-display');
    assert.equal(req.headers['content-type'], 'application/json');
    assert.equal(req.body, '{"id":"main","display":"web"}');
    assert.equal(protocol.lines.length, 0);
  });

  test('直连失败：401/403 原样返回，不切回桥接重试', { timeout: 5000 }, async (t) => {
    const protocol = captureProtocol(t);
    const host = await startHost(t, (req, res) => {
      res.writeHead(req.url.endsWith('/denied401') ? 401 : 403, { 'content-type': 'text/plain' });
      res.end('denied');
    });
    const bridge = makeBridge(host.origin);
    await startAndCloseCallback(bridge);

    const forbidden = await bridge.handle(new Request('dsh-pet-bridge://dsh-pet/dsh-pet-7340/denied403'));
    const unauthorized = await bridge.handle(new Request('dsh-pet-bridge://dsh-pet/dsh-pet-7340/denied401'));

    assert.equal(forbidden.status, 403);
    assert.equal(await forbidden.text(), 'denied');
    assert.equal(unauthorized.status, 401);
    assert.equal(await unauthorized.text(), 'denied');
    assert.equal(host.seen.length, 2);
    assert.equal(protocol.lines.length, 0, '直连 401/403 后不得再写协议行重试桥接');
  });

  test('Range 与流式响应：请求头原样给宿主，范围/缓存头与正文原样给渲染端', async (t) => {
    const host = await startHost(t, (_req, res) => {
      res.writeHead(206, {
        'content-type': 'video/webm',
        'content-range': 'bytes 2-5/10',
        'accept-ranges': 'bytes',
        'cache-control': 'public, max-age=60',
        'x-internal': 'drop',
      });
      res.end(Buffer.from('2345'));
    });
    const bridge = makeBridge(host.origin);
    await startAndCloseCallback(bridge);

    const response = await bridge.handle(
      new Request('dsh-pet-bridge://dsh-pet/dsh-pet-7340/anim/demo.webm?sig=1', {
        headers: { range: 'bytes=2-5' },
      }),
    );

    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-type'), 'video/webm');
    assert.equal(response.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal(response.headers.get('accept-ranges'), 'bytes');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=60');
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.equal(response.headers.get('x-internal'), null, '未在透传白名单的响应头不得外泄');
    assert.equal(await response.text(), '2345');
    assert.equal(host.seen[0]?.headers.range, 'bytes=2-5');
    assert.equal(host.seen[0]?.url, '/dsh-pet-7340/anim/demo.webm?sig=1');
  });
});

describe('bridge 回退 —— 回调可达时保持桥接', () => {
  test('并发首请求：只探测一次，全部继续走桥接且不请求直连路由', { timeout: 5000 }, async (t) => {
    const originalFetch = globalThis.fetch;
    let probeCalls = 0;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      const init = args[1];
      if (typeof init?.body === 'string' && init.body === JSON.stringify({ id: 0 })) probeCalls += 1;
      return originalFetch(...args);
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
    });

    const directHost = await startHost(t, (_req, res) => {
      res.writeHead(500);
      res.end('direct route should not be called');
    });
    const wireRequests: BridgeRequest[] = [];
    const pendingPosts: Array<Promise<string>> = [];
    const protocol = captureProtocol(t, (line) => {
      const req = JSON.parse(line.slice(BRIDGE_PREFIX.length)) as BridgeRequest;
      wireRequests.push(req);
      const response: BridgeResponse = {
        id: req.id,
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ url: req.url }),
      };
      pendingPosts.push(
        originalFetch(req.cb, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(response),
        }).then((res) => res.text()),
      );
    });
    const bridge = makeBridge(directHost.origin);
    const callback = bridge.startCallback();
    t.after(async () => closeServer(callback));
    await waitUntil(() => bridge.callbackUrl() !== '');

    const requests = [1, 2, 3, 4, 5].map((seq) =>
      bridge.handle(new Request(`dsh-pet-bridge://dsh-pet/dsh-pet-7340/state?seq=${seq}`)),
    );
    const responses = await Promise.all(requests);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    await Promise.all(pendingPosts);

    assert.deepEqual(
      bodies,
      [1, 2, 3, 4, 5].map((seq) => ({ url: `/dsh-pet-7340/state?seq=${seq}` })),
    );
    assert.equal(probeCalls, 1, '并发首请求必须共用同一次回调探测');
    assert.equal(wireRequests.length, 5, '每个请求都应走桥接协议行');
    assert.equal(protocol.lines.length, 5);
    assert.equal(directHost.seen.length, 0, '回调可达时不得请求宿主直连路由');
  });
});

describe('bridge 回退 —— 非 bridge 模式保持不变', () => {
  test('直连宿主仍携带独立应用令牌', async (t) => {
    const host = await startHost(t, (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end('{"ok":true}');
    });
    const bridge = createBridge({
      isBridge: false,
      prefix: BRIDGE_PREFIX,
      origin: host.origin,
      token: 'app-token',
      callbackToken: 'probe-token',
      onQuit: () => {},
    });

    const result = await bridge.hostRequest('GET', '/dsh-pet-7340/config');

    assert.deepEqual(result, { status: 200, body: '{"ok":true}' });
    assert.equal(host.seen[0]?.headers['x-dsh-pet-token'], 'app-token');
  });
});
