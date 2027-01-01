/**
 * screen-watch.json 读写契约：缺文件按默认开、只有严格 false 才算关、写只改 auto.enabled 并保留其它字段、坏内容回默认重建。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  SCREEN_WATCH_DEFAULTS,
  readScreenWatchEnabled,
  screenWatchEnabledOf,
  withScreenWatchEnabled,
  writeScreenWatchEnabled,
} from './screen-watch-config.ts';

describe('screenWatchEnabledOf', () => {
  test('缺文件 / 空文本 / 非对象按默认开启（true）', () => {
    assert.equal(screenWatchEnabledOf(undefined), true);
    assert.equal(screenWatchEnabledOf(''), true);
    assert.equal(screenWatchEnabledOf('[]'), true);
    assert.equal(screenWatchEnabledOf('"x"'), true);
  });

  test('auto.enabled 只有严格 false 才算关闭', () => {
    assert.equal(screenWatchEnabledOf('{"auto":{"enabled":false}}'), false);
    assert.equal(screenWatchEnabledOf('{"auto":{"enabled":true}}'), true);
    assert.equal(screenWatchEnabledOf('{"auto":{"enabled":"false"}}'), true);
    assert.equal(screenWatchEnabledOf('{"auto":{}}'), true);
    assert.equal(screenWatchEnabledOf('{"capture":{"maxWidth":1280}}'), true);
  });

  test('非法 JSON 抛错（由路由转成可读失败）', () => {
    assert.throws(() => screenWatchEnabledOf('{oops'));
  });
});

describe('withScreenWatchEnabled', () => {
  test('缺文件：写出默认设置 + 指定的 enabled', () => {
    const parsed = JSON.parse(withScreenWatchEnabled(undefined, false));
    assert.equal(parsed.auto.enabled, false);
    assert.equal(parsed.auto.minIntervalMinutes, SCREEN_WATCH_DEFAULTS.auto.minIntervalMinutes);
    assert.equal(parsed.auto.maxIntervalMinutes, SCREEN_WATCH_DEFAULTS.auto.maxIntervalMinutes);
    assert.equal(parsed.auto.maxIdleSeconds, SCREEN_WATCH_DEFAULTS.auto.maxIdleSeconds);
    assert.equal('quietStart' in parsed.auto, false, '没有安静时段配置');
    assert.equal('quietEnd' in parsed.auto, false, '没有安静时段配置');
    assert.deepEqual(parsed.capture, SCREEN_WATCH_DEFAULTS.capture);
    assert.equal(parsed.save.enabled, true);
    assert.equal('maxDays' in parsed.save, false, '已移除自动清理，默认配置不再带 maxDays');
  });

  test('已有文件：只改 auto.enabled，其它自定义字段原样保留', () => {
    const raw = JSON.stringify({
      auto: { enabled: true, minIntervalMinutes: 25, maxIntervalMinutes: 40, maxIdleSeconds: 600, skipWhenUnchanged: false, custom: 7 },
      capture: { maxWidth: 1600, jpegQuality: 80 },
      note: 'keep me',
    });
    const parsed = JSON.parse(withScreenWatchEnabled(raw, false));
    assert.equal(parsed.auto.enabled, false);
    assert.equal(parsed.auto.minIntervalMinutes, 25);
    assert.equal(parsed.auto.maxIntervalMinutes, 40);
    assert.equal(parsed.auto.maxIdleSeconds, 600);
    assert.equal(parsed.auto.skipWhenUnchanged, false);
    assert.equal(parsed.auto.custom, 7);
    assert.deepEqual(parsed.capture, { maxWidth: 1600, jpegQuality: 80 });
    assert.equal(parsed.note, 'keep me');
  });

  test('坏 JSON：回默认设置并写入指定 enabled', () => {
    const parsed = JSON.parse(withScreenWatchEnabled('{broken', false));
    assert.equal(parsed.auto.enabled, false);
    assert.equal(parsed.auto.minIntervalMinutes, SCREEN_WATCH_DEFAULTS.auto.minIntervalMinutes);
  });
});

describe('readScreenWatchEnabled / writeScreenWatchEnabled', () => {
  test('文件不存在读成 true；写入 false 后读成 false，并落盘为合法 JSON', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-sww-'));
    try {
      const file = join(dir, 'screen-watch.json');
      assert.equal(await readScreenWatchEnabled(file), true);
      assert.equal(await writeScreenWatchEnabled(file, false), false);
      assert.equal(await readScreenWatchEnabled(file), false);
      const onDisk = JSON.parse(await readFile(file, 'utf8'));
      assert.equal(onDisk.auto.enabled, false);
      assert.equal(onDisk.auto.maxIdleSeconds, SCREEN_WATCH_DEFAULTS.auto.maxIdleSeconds);
      // 再写 true，其它值仍保留
      assert.equal(await writeScreenWatchEnabled(file, true), true);
      assert.equal(await readScreenWatchEnabled(file), true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('已有自定义配置时写入开关不会丢字段', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-sww-'));
    try {
      const file = join(dir, 'screen-watch.json');
      await writeFile(file, JSON.stringify({ auto: { enabled: true, minIntervalMinutes: 30 }, capture: { maxWidth: 1024 } }));
      await writeScreenWatchEnabled(file, false);
      const onDisk = JSON.parse(await readFile(file, 'utf8'));
      assert.equal(onDisk.auto.enabled, false);
      assert.equal(onDisk.auto.minIntervalMinutes, 30);
      assert.equal(onDisk.capture.maxWidth, 1024);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
