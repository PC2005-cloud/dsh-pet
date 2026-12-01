/**
 * 可见性门禁的集成测试：不可见时不生成碎碎念，恢复可见后下一拍补一句，再隐藏后停止。
 *
 * 用 1 秒碎碎念周期的临时配置跑真实定时器（约 4 秒），不 mock 计时器——要钉的正是
 * 「tick 里读到的可见性」与「lastWhisperAt 不推进」这两个调度语义。
 *
 * 跑法：node --experimental-strip-types --test src/host/plugin/loops-presence.test.ts
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { PresenceStore } from '../presence.ts';
import { registerLoops } from './loops.ts';
import type { ConfigPaths } from '../config.ts';
import type { HostContext } from './context.ts';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 临时配置：沿用包内完整配置，只把碎碎念周期改成 1 秒。 */
function tempPaths(): { paths: ConfigPaths; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-presence-'));
  const src = readFileSync(join(import.meta.dirname, '..', '..', '..', 'assets', 'config.jsonc'), 'utf8');
  const config = src.replace('"whisper": 300', '"whisper": 1');
  writeFileSync(join(dir, 'config.jsonc'), config, 'utf8');
  return {
    dir,
    paths: {
      defaultFile: join(dir, 'config.jsonc'),
      userFile: join(dir, 'main-config.jsonc'),
      legacyUserFile: join(dir, 'main-config.json'),
      petDir: join(dir, 'pet'),
    },
  };
}

describe('registerLoops —— 不可见时暂停自动生成', () => {
  const { paths, dir } = tempPaths();
  const cleanups: (() => void)[] = [];

  // 无论断言成功还是失败都停掉定时器，否则 ref 着的 setTimeout 会让测试进程一直不退出。
  after(() => {
    for (const cleanup of cleanups) cleanup();
    rmSync(dir, { recursive: true, force: true });
  });

  test('隐藏 → 不生成；可见 → 补一句；再隐藏 → 停止', async () => {
    const presence = new PresenceStore();
    let whispers = 0;
    const log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };

    registerLoops({
      ctx: {
        effect: (setup: () => (() => void) | void) => {
          const cleanup = setup();
          if (typeof cleanup === 'function') cleanups.push(cleanup);
        },
      } as unknown as HostContext,
      configPaths: paths,
      presence,
      log: log as never,
      lastWhisperAt: new Map<string, number>(),
      lock: { locked: () => false } as never,
      sleep: { sleeping: () => false, ids: () => [] } as never,
      publishWhisper: async () => {
        whispers += 1;
        return { ok: true, text: '嗯。' };
      },
      publishSleepTalk: async () => true,
      refreshBalance: async () => {},
      balancePeriodSec: () => 1800,
      whisperPeriodSec: (conf) => Number((conf.eventsRefreshSec as Record<string, unknown>)?.whisper ?? 300),
      standaloneAiPolicy: () => undefined,
    });

    await sleep(1_300);
    assert.equal(whispers, 0, '没人上报可见时不应生成');

    presence.report('test-web', 'web', true);
    await sleep(1_300);
    assert.equal(whispers, 1, '恢复可见后下一拍应补一句');

    presence.report('test-web', 'web', false);
    await sleep(1_300);
    assert.equal(whispers, 1, '再次隐藏后不再生成');
  });
});
