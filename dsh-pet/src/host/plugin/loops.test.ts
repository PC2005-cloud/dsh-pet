/**
 * 周期调度的单元测试：梦话闸门，以及周期碎碎念只写触发状态、按 15 秒错峰交给显示端调用。
 *
 * 钉住 #355：梦话循环同样要有宠物开关与 display 两道闸。
 * 周期碎碎念用真实配置合并与假时钟，不生成模型、不联网。
 *
 * 跑法：node --experimental-strip-types --test src/host/plugin/loops.test.ts
 */
import { describe, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ConfigPaths } from '../config.ts';
import { PollStateStore } from '../state.ts';
import { registerLoops, shouldSleepTalk, type LoopsInput } from './loops.ts';

/** 用临时配置与最小依赖装配三条循环；用户层只写宠物列表，其余取仓库内置默认。 */
function makeLoops(t: TestContext, pets: Record<string, unknown>[]): PollStateStore {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-loops-test-'));
  const configPaths: ConfigPaths = {
    defaultFile: fileURLToPath(new URL('../../../assets/config.jsonc', import.meta.url)),
    userFile: join(dir, 'main-config.jsonc'),
    petDir: join(dir, 'pet'),
  };
  writeFileSync(configPaths.userFile, JSON.stringify({ pets }), 'utf8');
  const state = new PollStateStore();
  const cleanups: (() => void)[] = [];
  t.after(() => {
    for (const cleanup of cleanups.reverse()) cleanup();
    rmSync(dir, { recursive: true, force: true });
  });
  registerLoops({
    ctx: {
      effect: (fn: () => () => void) => {
        cleanups.push(fn());
      },
    },
    balancePeriodSec: () => 1800,
    configPaths,
    lastWhisperAt: new Map(),
    lock: { locked: () => false },
    log: { info: () => {}, warn: () => {} },
    pageVisibility: { read: () => ({ visible: true, expired: false }) },
    publishSleepTalk: async () => true,
    refreshBalance: async () => {},
    sleep: { ids: () => [], sleeping: () => false },
    standaloneAiPolicy: () => undefined,
    state,
    whisperPeriodSec: () => 300,
  } as unknown as LoopsInput);
  return state;
}

describe('shouldSleepTalk —— 梦话闸门', () => {
  test('开着碎碎念且可见：说梦话', () => {
    assert.equal(shouldSleepTalk({ whisperEnabled: true, display: 'web' }), true);
    assert.equal(shouldSleepTalk({ whisperEnabled: true, display: 'desktop' }), true);
    assert.equal(shouldSleepTalk({ whisperEnabled: true, display: 'both' }), true);
  });

  test('关掉碎碎念：一律不生成，与 display 无关', () => {
    assert.equal(shouldSleepTalk({ whisperEnabled: false, display: 'web' }), false);
    assert.equal(shouldSleepTalk({ whisperEnabled: false, display: 'both' }), false);
  });

  test('没写 whisperEnabled：按关闭处理，不默认开', () => {
    assert.equal(shouldSleepTalk({ display: 'web' }), false);
    assert.equal(shouldSleepTalk({ whisperEnabled: 'true', display: 'web' }), false, '非布尔值不算开启');
  });

  test('配置上不显示：开着碎碎念也不生成（#237 同一口径）', () => {
    assert.equal(shouldSleepTalk({ whisperEnabled: true, display: 'none' }), false);
    assert.equal(shouldSleepTalk({ whisperEnabled: true }), false, '缺 display 等于不可见');
  });
});

describe('周期碎碎念 —— 写 state 触发供显示端调用 /whisper', () => {
  test('启动到点先写第一只；之后每 15 秒写下一只，按显示端选择目标，不生成文本', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const state = makeLoops(t, [
      { id: 'web-a', name: '网页宠物', whisperEnabled: true, display: 'web' },
      { id: 'desktop-b', name: '桌面宠物', whisperEnabled: true, display: 'desktop' },
      { id: 'both-c', name: '双端宠物', whisperEnabled: true, display: 'both' },
    ]);

    assert.deepEqual(state.read().pets['web-a']?.whisper.data, { surface: 'web' });
    assert.equal(state.read().pets['desktop-b'], undefined, '15 秒内下一只还没被触发');
    assert.equal(state.read().pets['web-a']?.say.data, null, '调度器只写触发，不生成气泡文本');

    t.mock.timers.tick(14_999);
    assert.equal(state.read().pets['desktop-b'], undefined);
    t.mock.timers.tick(1);
    assert.deepEqual(state.read().pets['desktop-b']?.whisper.data, { surface: 'desktop' });
    assert.equal(state.read().pets['both-c'], undefined);

    t.mock.timers.tick(15_000);
    assert.deepEqual(state.read().pets['both-c']?.whisper.data, { surface: 'desktop' }, 'both 沿用桌面优先');
  });
});
