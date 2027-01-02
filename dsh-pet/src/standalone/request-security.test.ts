import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequestSecurity } from './request-security.ts';

function request(headers: Record<string, string> = {}, url = '/private', method = 'GET'): IncomingMessage {
  return {
    headers: { host: '127.0.0.1:3080', ...headers },
    socket: { localPort: 3080 },
    method,
    url,
  } as IncomingMessage;
}
function response() {
  return {
    status: 0,
    headers: {} as Record<string, string>,
    writeHead(status: number, headers: Record<string, string>) {
      this.status = status;
      Object.assign(this.headers, headers);
    },
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = String(value);
    },
    end() {},
  };
}

test('只接受当前回环地址与同源请求', () => {
  const security = createRequestSecurity();
  const blocked: Array<Record<string, string>> = [
    { host: 'evil.test:3080' },
    { host: '127.0.0.1:9999' },
    { host: '' },
    { host: '127.0.0.1:3080.evil.test' },
    { origin: 'null' },
    { origin: 'http://evil.test' },
    { origin: 'http://localhost:3080' },
    { 'sec-fetch-site': 'cross-site' },
  ];
  for (const headers of blocked) {
    const res = response();
    assert.equal(
      security.authorize(request(headers), res as unknown as ServerResponse),
      false,
      JSON.stringify(headers),
    );
    assert.equal(res.status, 403);
  }
  assert.equal(
    security.authorize(request({ origin: 'http://127.0.0.1:3080' }), response() as unknown as ServerResponse),
    true,
  );
  assert.equal(security.authorize(request(), response() as unknown as ServerResponse), true);
});

test('同源读写请求都进入路由', () => {
  const security = createRequestSecurity();
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal(
      security.authorize(request({}, '/dsh-pet-7340/work-status', method), response() as unknown as ServerResponse),
      true,
      method,
    );
  }
});

test('桌面文件渲染器的来源例外仅在显式开启时生效', () => {
  const security = createRequestSecurity();
  for (const origin of ['null', 'file://', undefined]) {
    const headers: Record<string, string> =
      origin === undefined ? { 'sec-fetch-site': 'cross-site' } : { origin, 'sec-fetch-site': 'cross-site' };
    assert.equal(
      security.authorize(request(headers), response() as unknown as ServerResponse, true),
      true,
      String(origin),
    );
    assert.equal(security.authorize(request(headers), response() as unknown as ServerResponse), false, String(origin));
  }
  assert.equal(
    security.authorize(
      request({ origin: 'file://', host: 'evil.test:3080' }),
      response() as unknown as ServerResponse,
      true,
    ),
    false,
  );
  assert.equal(
    security.authorize(request({ origin: 'https://evil.test' }), response() as unknown as ServerResponse, true),
    false,
  );
});

test('畸形路径编码返回 400', () => {
  const security = createRequestSecurity();
  for (const method of ['GET', 'POST']) {
    const res = response();
    assert.equal(security.authorize(request({}, '/dsh-pet-7340/%ZZ', method), res as unknown as ServerResponse), false);
    assert.equal(res.status, 400);
  }
});
