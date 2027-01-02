/**
 * 桌面 helper 的工作目标点击分流：onWorkTick 保存解析结果，openWorkTarget 按 DSH / 第三方分别调用，
 * workClickable 依据气泡槽与目标判断。
 *
 * 用 vm 加载真实运行时脚本并只提供最小桩，不启动 Electron；目标解析规则由 shared/work-status.test.ts 覆盖。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { resolveWorkStatusTarget, WORK_STATUS_INDEX } from '../shared/work-status.ts';

const readHelper = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const FOCUS_URL = 'http://127.0.0.1:3080/dsh-pet-7340/focus-session';
const OPEN_URL = 'http://127.0.0.1:3080/dsh-pet-7340/open-work-target';

/** 装载 events.js 与 sprite/input.js，返回共享的 PetSprite 原型与请求记录。 */
function setupHelper(postOk = true) {
  const posted: Array<{ url: string; body: unknown }> = [];
  const warnings: string[] = [];
  const focused: string[] = [];
  class PetSprite {}
  const S = {
    resolveWorkStatusTarget,
    WORK_STATUS_INDEX,
    pickSlot: (slot: unknown) => String(Array.isArray(slot) ? slot[0] : slot),
    postAction: (url: string, body?: unknown) => {
      posted.push({ url, body });
      return Promise.resolve(postOk);
    },
  };
  const context = {
    PetSprite,
    S,
    FOCUS_SESSION_URL: FOCUS_URL,
    OPEN_WORK_TARGET_URL: OPEN_URL,
    BUBBLE_DURATION_MS: 10_000,
    config: { revealScheme: 'dsh' },
    window: { petBridge: { focusDshHost: (scheme: string) => focused.push(scheme) } },
    console: { warn: (...args: unknown[]) => warnings.push(args.join(' ')), log: () => {}, error: () => {} },
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(readHelper('../../runtime/electron-helper/events.js'), context);
  vm.runInNewContext(readHelper('../../runtime/electron-helper/sprite/input.js'), {
    PetSprite,
    S,
    console: context.console,
  });
  return { PetSprite, posted, warnings, focused };
}

/** 只保留 onWorkTick 需要的字段与方法。 */
function makeSprite(PetSprite: { prototype: object }) {
  return Object.assign(Object.create(PetSprite.prototype), {
    pet: { id: 'main', workStatusEnabled: true, workStatusTexts: [] },
    prevWorkTick: 0,
    frozen: false,
    prevWorkState: null,
    workState: null,
    workOn: false,
    workTimer: null,
    workText: null,
    workTarget: null,
    sleeping: false,
    bubbleSlot: 'work',
    anim: '',
    animations: { events: { workStatus: ['去干活'] } },
    stopMove: () => {},
    renderBubble: () => {},
    switchTo: () => {},
    playOnce: () => {},
  });
}

/** 等 postAction 的 Promise 链跑完。 */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe('桌面 helper —— 工作目标点击', () => {
  test('onWorkTick 保存第三方目标，workClickable 依据槽位与目标判断', () => {
    const { PetSprite } = setupHelper();
    const sprite = makeSprite(PetSprite) as Record<string, unknown> & {
      onWorkTick: (snapshot: unknown, tick: number) => void;
      workClickable: () => boolean;
    };
    sprite.onWorkTick({ state: 'working', task: '跑线程', sessionId: null, protocol: 'codex', id: 'thread-1' }, 1);
    assert.deepEqual(sprite.workTarget, { kind: 'third-party', protocol: 'codex', id: 'thread-1' });
    assert.equal(sprite.workClickable(), true);

    sprite.bubbleSlot = 'none';
    assert.equal(sprite.workClickable(), false);
    sprite.bubbleSlot = 'work';
    sprite.workTarget = { kind: 'none' };
    assert.equal(sprite.workClickable(), false);
  });

  test('第三方目标只请求 /open-work-target，不唤起 DSH', async () => {
    const { PetSprite, posted, focused, warnings } = setupHelper();
    const sprite = makeSprite(PetSprite) as Record<string, unknown> & { openWorkTarget: () => void };
    sprite.workTarget = { kind: 'third-party', protocol: 'codex', id: 'thread-1' };
    sprite.openWorkTarget();
    await flush();
    assert.deepEqual(JSON.parse(JSON.stringify(posted)), [
      { url: OPEN_URL, body: { protocol: 'codex', id: 'thread-1' } },
    ]);
    assert.deepEqual(focused, []);
    assert.deepEqual(warnings, []);
  });

  test('DSH 会话仍请求 /focus-session 并唤起 DSH 主窗口', async () => {
    const { PetSprite, posted, focused, warnings } = setupHelper();
    const sprite = makeSprite(PetSprite) as Record<string, unknown> & { openWorkTarget: () => void };
    sprite.workTarget = { kind: 'dsh', sessionId: 'session-1' };
    sprite.openWorkTarget();
    await flush();
    assert.deepEqual(JSON.parse(JSON.stringify(posted)), [{ url: FOCUS_URL, body: { sessionId: 'session-1' } }]);
    assert.deepEqual(focused, ['dsh']);
    assert.deepEqual(warnings, []);
  });

  test('第三方宿主不接受时只记录失败，不唤起 DSH', async () => {
    const { PetSprite, focused, warnings } = setupHelper(false);
    const sprite = makeSprite(PetSprite) as Record<string, unknown> & { openWorkTarget: () => void };
    sprite.workTarget = { kind: 'third-party', protocol: 'codex', id: 'thread-1' };
    sprite.openWorkTarget();
    await flush();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /protocol=codex/);
    assert.deepEqual(focused, []);
  });
});
