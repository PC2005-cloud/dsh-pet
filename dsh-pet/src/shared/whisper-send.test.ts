/**
 * 碎碎念发送编排测试：按开关与是否指定固定配图决定是否截图，成功带 attachment、失败仍不带截图继续。
 *
 * 全局 fetch 用替身记录请求（不联网）；测试结束恢复原实现。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { EncodedImage } from './chat/encode.ts';
import { requestWhisper } from './whisper-send.ts';

const SHOT: EncodedImage = {
  base64: 'QUJD',
  mediaType: 'image/jpeg',
  bytes: 3,
  width: 2,
  height: 2,
  resized: true,
  previewUrl: 'data:image/jpeg;base64,QUJD',
};

/** 临时接管 fetch，按给定 ok 返回 JSON；记录实际发出的请求。 */
function captureFetch(ok = true): {
  requests: Array<{ url: string; method?: string; body?: string }>;
  restore: () => void;
} {
  const requests: Array<{ url: string; method?: string; body?: string }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: unknown) => {
    const request = (init ?? {}) as { method?: string; body?: string };
    requests.push({ url: String(input), method: request.method, body: request.body });
    return new Response(JSON.stringify({ ok }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  return { requests, restore: () => (globalThis.fetch = original) };
}

describe('requestWhisper —— 显示端发送', () => {
  test('开关关闭：不截图，不传请求体；pet / surface / image / kind 参数照常编码', async () => {
    const captured = captureFetch();
    let captures = 0;
    const warnings: string[] = [];
    try {
      await requestWhisper({
        petId: 'pet-1',
        surface: 'web',
        kind: 'whisper',
        image: '大的 要来啦',
        screenshotEnabled: false,
        capture: async () => {
          captures += 1;
          return SHOT;
        },
        warn: (message) => warnings.push(message),
      });
    } finally {
      captured.restore();
    }

    assert.equal(captures, 0);
    assert.equal(captured.requests.length, 1);
    assert.equal(captured.requests[0]?.method, 'POST');
    assert.equal(captured.requests[0]?.body, undefined);
    const url = new URL(captured.requests[0]?.url ?? '', 'http://127.0.0.1');
    assert.equal(url.pathname, '/dsh-pet-7340/whisper');
    assert.equal(url.searchParams.get('pet'), 'pet-1');
    assert.equal(url.searchParams.get('surface'), 'web');
    assert.equal(url.searchParams.get('kind'), 'whisper');
    assert.equal(url.searchParams.get('image'), '大的 要来啦');
    assert.deepEqual(warnings, []);
  });

  test('开关开启且截图成功：请求体带 attachment，仍只发一次 POST', async () => {
    const captured = captureFetch();
    let captures = 0;
    const warnings: string[] = [];
    try {
      await requestWhisper({
        petId: 'pet-1',
        surface: 'desktop',
        screenshotEnabled: true,
        capture: async () => {
          captures += 1;
          return SHOT;
        },
        warn: (message) => warnings.push(message),
      });
    } finally {
      captured.restore();
    }

    assert.equal(captures, 1);
    assert.equal(captured.requests.length, 1);
    assert.deepEqual(JSON.parse(captured.requests[0]?.body ?? 'null'), {
      attachment: { mediaType: 'image/jpeg', data: 'QUJD' },
    });
    assert.deepEqual(warnings, []);
  });

  test('指定固定配图：即使截图开关开启也不截图，请求只带 image 参数', async () => {
    const captured = captureFetch();
    let captures = 0;
    const warnings: string[] = [];
    try {
      await requestWhisper({
        petId: 'pet-1',
        surface: 'web',
        image: '大的 要来啦',
        screenshotEnabled: true,
        capture: async () => {
          captures += 1;
          return SHOT;
        },
        warn: (message) => warnings.push(message),
      });
    } finally {
      captured.restore();
    }

    assert.equal(captures, 0, '固定配图路线不得调用截图');
    assert.equal(captured.requests.length, 1);
    assert.equal(captured.requests[0]?.body, undefined);
    const url = new URL(captured.requests[0]?.url ?? '', 'http://127.0.0.1');
    assert.equal(url.searchParams.get('image'), '大的 要来啦');
    assert.deepEqual(warnings, []);
  });

  test('截图抛错：记录警告，仍发送不带截图的请求，不吞掉这次碎碎念', async () => {
    const captured = captureFetch();
    const warnings: string[] = [];
    try {
      await requestWhisper({
        petId: 'pet-1',
        surface: 'web',
        screenshotEnabled: true,
        capture: async () => {
          throw new Error('用户取消了');
        },
        warn: (message) => warnings.push(message),
      });
    } finally {
      captured.restore();
    }

    assert.equal(captured.requests.length, 1);
    assert.equal(captured.requests[0]?.body, undefined);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /截图失败，本次不带截图继续：用户取消了/);
  });

  test('请求失败：记录警告；返回的 Promise 不抛错', async () => {
    const captured = captureFetch(false);
    const warnings: string[] = [];
    try {
      await requestWhisper({
        petId: 'pet-9',
        surface: 'web',
        screenshotEnabled: false,
        capture: async () => SHOT,
        warn: (message) => warnings.push(message),
      });
    } finally {
      captured.restore();
    }

    assert.equal(captured.requests.length, 1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /碎碎念请求失败 pet=pet-9/);
  });
});
