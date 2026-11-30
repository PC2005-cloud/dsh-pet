/**
 * mock 合成与识别的契约测试：钉住「注册定义的形状符合 CORDIS.md 现行契约」。
 *
 * 这两处曾经过时：合成缺 `voices`（注册表会拒），识别多引用已不存在的 `language` 参数。
 * 这里按契约断言，形状再变坏时先红。
 *
 * 跑法：node --test tools/cordis-probe/test/mock-providers.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMockSpeechProvider } from '../lib/mock-speech.js';
import { createMockVoiceProvider, testTone } from '../lib/mock-voice.js';

/** 契约要求 id 是小写 kebab-case。 */
const KEBAB = /^[a-z0-9][a-z0-9-]*$/;

test('语音合成：id 为 kebab-case、name 非空、voices 至少一项、synthesize 返回字节', async () => {
  const voice = createMockVoiceProvider();
  assert.match(voice.id, KEBAB);
  assert.ok(voice.name.trim() !== '');
  assert.ok(Array.isArray(voice.voices) && voice.voices.length > 0, 'voices 为空会被注册表拒绝');
  for (const item of voice.voices) {
    assert.match(item.id, KEBAB);
    assert.ok(item.name.trim() !== '');
  }
  const bytes = await voice.synthesize({ text: '你好', voice: voice.voices[0].id, rate: 0, signal: undefined });
  assert.ok(bytes instanceof Uint8Array);
  assert.ok(bytes.byteLength > 0);
});

test('语音合成：每次返回新副本，改它不会污染下一次', () => {
  const first = testTone();
  const second = testTone();
  assert.equal(first.byteLength, second.byteLength);
  first[0] = 0;
  assert.notEqual(second[0], 0);
});

test('语音识别：id 为 kebab-case、name 非空、transcribe 回带字节数的文字', async () => {
  const speech = createMockSpeechProvider();
  assert.match(speech.id, KEBAB);
  assert.ok(speech.name.trim() !== '');
  const text = await speech.transcribe({ audio: new Uint8Array(1234), signal: undefined });
  assert.match(text, /1234/);
});
