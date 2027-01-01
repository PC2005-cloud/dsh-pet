/**
 * 窥屏模式卡的接口调用契约：读 GET /screen-watch、写 POST /screen-watch { enabled }。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { ROUTE_PATH } from '../../shared/constants.ts';
import { fetchScreenWatchEnabled, saveScreenWatchEnabled } from './screen-watch-card.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('窥屏模式设置接口', () => {
  test('fetchScreenWatchEnabled：GET 正确地址并读出 enabled', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ ok: true, enabled: false });
    }) as typeof fetch;
    assert.equal(await fetchScreenWatchEnabled(fetchImpl), false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, ROUTE_PATH + '/screen-watch');
  });

  test('fetchScreenWatchEnabled：HTTP 失败或体不对时抛错', async () => {
    const badStatus = (async () => jsonResponse({ ok: true, enabled: true }, 500)) as typeof fetch;
    await assert.rejects(() => fetchScreenWatchEnabled(badStatus));
    const badBody = (async () => jsonResponse({ ok: true, enabled: 'yes' })) as typeof fetch;
    await assert.rejects(() => fetchScreenWatchEnabled(badBody));
    const okFalse = (async () => jsonResponse({ ok: false, reason: 'generate-error' })) as typeof fetch;
    await assert.rejects(() => fetchScreenWatchEnabled(okFalse));
  });

  test('saveScreenWatchEnabled：POST { enabled } 并返回宿主确认的值', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const sent = JSON.parse(String(init?.body ?? 'null')) as { enabled?: unknown };
      return jsonResponse({ ok: true, enabled: sent.enabled === true });
    }) as typeof fetch;
    assert.equal(await saveScreenWatchEnabled(true, fetchImpl), true);
    assert.equal(calls[0]?.url, ROUTE_PATH + '/screen-watch');
    assert.equal(calls[0]?.init?.method, 'POST');
    assert.equal((calls[0]?.init?.headers as Record<string, string>)['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), { enabled: true });
    assert.equal(await saveScreenWatchEnabled(false, fetchImpl), false);
  });
});
