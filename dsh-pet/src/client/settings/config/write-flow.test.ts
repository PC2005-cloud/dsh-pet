/**
 * 写流程的「本次覆盖字段」：点「恢复默认」时表单 state 还没生效，
 * 保存必须提交 override 里的新值，否则磁盘上留下的仍是旧值。
 *
 * 只钉这一条；保存 / 同步的其余分支由 http 与 persist 的用例覆盖。
 * 跑法：node --experimental-strip-types --test src/client/settings/config/write-flow.test.ts
 */
import { test, describe, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_FONT } from '../../../shared/fonts.ts';
import { DEFAULT_WEIGHTS } from '../../../shared/weights.ts';
import type { PhysicsParams } from '../../../shared/types.ts';
import { type SaveFields, createWriteFlow } from './index.ts';

const BASE_PHYSICS: PhysicsParams = {
  gravity: 1400,
  restitution: 0.78,
  groundFriction: 2.5,
  ceilingBounce: true,
  throwPower: 1,
  petCollision: true,
};

/** 一份能通过保存前校验的最小表单值。 */
function fields(physics: PhysicsParams = BASE_PHYSICS): SaveFields {
  return {
    pets: [
      {
        id: 'main',
        name: '主宠',
        size: 462,
        balanceEnabled: false,
        whisperEnabled: false,
        workStatusEnabled: false,
        fixedEnabled: false,
        display: 'web',
        position: { corner: 'bottom-right', marginX: 40, marginY: 40 },
      },
    ],
    notificationsEnabled: true,
    notifyWhenFocused: false,
    clickSoundEnabled: true,
    clickSoundVolume: 0.5,
    clickSoundName: 'click-duck.wav',
    nameTooltipEnabled: true,
    automationSilent: false,
    menu: [],
    whisperImageEnabled: true,
    whisperScreenshotEnabled: false,
    chatImageEnabled: true,
    chatAnimationEnabled: true,
    confineToScreen: true,
    alwaysOnTop: true,
    showInTaskbar: false,
    trayEnabled: true,
    voiceEnabled: true,
    voiceVolume: 1,
    voiceWhisperEnabled: true,
    voiceTodoEnabled: true,
    voiceNotifyEnabled: true,
    balanceProvider: '',
    environmentCity: '',
    physics,
    whisperModel: { provider: '', model: '' },
    chatModel: { provider: '', model: '' },
    chatMemoryRounds: 4,
    chatImageLimit: 20,
    notePanelScale: 1,
    font: DEFAULT_FONT,
    animationWeights: DEFAULT_WEIGHTS,
  };
}

/** 造一套只记录 PUT 请求体的写流程。 */
function makeFlow(values: SaveFields): ReturnType<typeof createWriteFlow> {
  return createWriteFlow({
    fields: () => values,
    packWrites: () => [],
    busy: () => false,
    setBusy: () => {},
    setMsg: () => {},
    setDialog: () => {},
    dialog: () => null,
    applyConfig: () => {},
    userFile: () => '',
    t: (key: string) => key,
    onRemove: () => {},
  });
}

/** 本次用例里发出的 PUT 请求体。 */
let putBodies: Record<string, unknown>[] = [];

const originalFetch = globalThis.fetch;

beforeEach(() => {
  putBodies = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT' && typeof init.body === 'string') {
      putBodies.push(JSON.parse(init.body) as Record<string, unknown>);
    }
    return new Response(JSON.stringify({ main: { pets: [] } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('createWriteFlow —— 恢复默认的本次覆盖', () => {
  test('带 override 时提交覆盖后的值，而不是表单里的旧值', async () => {
    const next = { ...BASE_PHYSICS, gravity: 900 };
    await makeFlow(fields()).save({ override: { physics: next } });
    assert.equal(putBodies.length, 1, '应当只发生一次保存');
    assert.deepEqual(putBodies[0]?.physics, next, '提交体应是覆盖后的物理参数');
  });

  test('不带 override 时提交表单当前值（原有行为不变）', async () => {
    await makeFlow(fields()).save();
    assert.deepEqual(putBodies[0]?.physics, BASE_PHYSICS);
  });
});
