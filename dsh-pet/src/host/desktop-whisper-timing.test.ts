/**
 * 桌面 helper 的说话气泡计时接线测试：用 vm 装载真实 events.js，驱动共享状态机与语音订阅。
 *
 * 覆盖文本基础时长下限、语音失败后的收尾以及说话标识隔离；不启动 Electron，也不依赖真实语音接口。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { BUBBLE_HOLD_IDLE, bubbleHoldRemainingMs, reduceBubbleHold, utteranceToHold } from '../shared/bubble-hold.ts';
import { readSay } from '../shared/state.ts';

const readHelper = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const T0 = 1_000_000;

/** 装载真实 helper，并只提供 events.js 用到的外部对象。 */
function setupDesktop(initialNowMs = T0) {
  class PetSprite {}
  let nowMs = initialNowMs;
  class FakeDate extends Date {
    constructor(value?: number | string) {
      super(value ?? nowMs);
    }
    static override now(): number {
      return nowMs;
    }
  }
  const timers = new Map<number, { delayMs: number; run: () => void }>();
  let nextId = 1;
  const voiceListeners: Array<(event: unknown) => void> = [];
  const spoken: Array<{ text: string; token?: string }> = [];
  const warnings: string[] = [];
  const sprite = Object.create(PetSprite.prototype) as Record<string, unknown> & {
    pet: { id: string };
    whisperOn: boolean;
    whisperToken: string;
    whisperTimer: number | null;
    whisperHold: unknown;
  };
  Object.assign(sprite, {
    pet: { id: 'main' },
    whisperOn: false,
    whisperToken: '',
    whisperTimer: null,
    whisperHold: BUBBLE_HOLD_IDLE,
    whisperView: null,
    whisperImage: '',
    whisperUrl: '',
    sleeping: false,
    bubble: { classList: { remove: (): void => undefined, add: (): void => undefined } },
    renderBubble: (): void => undefined,
    animations: { events: { whisper: [] } },
  });
  const context = {
    PetSprite,
    sprites: [sprite],
    BASE: 'http://127.0.0.1:3080/dsh-pet-7340',
    STATE_URL: 'http://127.0.0.1:3080/dsh-pet-7340/state',
    STATE_WAIT_MS: 1000,
    loopsStarted: false,
    Date: FakeDate,
    window: {
      setTimeout(callback: () => void, delayMs: number): number {
        const id = nextId++;
        timers.set(id, { delayMs, run: callback });
        return id;
      },
      clearTimeout(id: number): void {
        timers.delete(id);
      },
    },
    console: {
      log: (): void => undefined,
      warn: (...args: unknown[]): void => {
        warnings.push(args.join(' '));
      },
      error: (): void => undefined,
    },
    S: {
      BUBBLE_HOLD_IDLE,
      reduceBubbleHold,
      bubbleHoldRemainingMs,
      utteranceToHold,
      readSay,
      whisperBubbleView: (value: unknown) => value,
      subscribeVoiceState: () => (): void => undefined,
      subscribeVoiceUtterance: (listener: (event: unknown) => void) => {
        voiceListeners.push(listener);
        return (): void => undefined;
      },
      fetchState: () => new Promise(() => undefined),
      playSayVoice: (said: { text: string }, token?: string) => spoken.push({ text: said.text, token }),
    },
  };
  const helper = vm.runInNewContext(
    readHelper('../../runtime/electron-helper/events.js') + '\n({ applySayLeaf, startLoops })',
    context,
  ) as {
    applySayLeaf: (petId: string, leaf: unknown) => void;
    startLoops: () => void;
  };
  helper.startLoops();
  return {
    helper,
    sprite,
    timers,
    spoken,
    warnings,
    emitVoice(event: unknown): void {
      for (const listener of voiceListeners) listener(event);
    },
    setNow(nextNowMs: number): void {
      nowMs = nextNowMs;
    },
    say(text: string, counter: number): void {
      helper.applySayLeaf('main', { counter, data: { text, duration: 10_000, anim: false } });
    },
    fireOnlyTimer(): void {
      const entry = [...timers.entries()][0];
      assert.ok(entry, '应该有一个待执行的说话气泡计时器');
      timers.delete(entry[0]);
      entry[1].run();
    },
  };
}

test('桌面 helper：语音 1 秒快速失败后，气泡仍展示满 10 秒', () => {
  const desktop = setupDesktop();
  desktop.say('这一句不能提前消失', 1);
  const token = desktop.spoken[0]?.token;
  assert.ok(token, '说话指令应生成与语音共用的标识');
  assert.equal(desktop.sprite.whisperToken, token);
  assert.deepEqual(
    [...desktop.timers.values()].map((timer) => timer.delayMs),
    [10_000],
  );

  desktop.emitVoice({ kind: 'start', seq: 1, text: '这一句不能提前消失', token });
  assert.notEqual([...desktop.timers.values()][0]?.delayMs, 1_500, '语音开始后不能马上缩到尾巴');

  desktop.setNow(T0 + 1_000);
  desktop.emitVoice({ kind: 'end', seq: 1, text: '这一句不能提前消失', token });
  assert.equal(desktop.sprite.whisperOn, true, '语音失败后气泡仍然可见');
  assert.deepEqual(
    [...desktop.timers.values()].map((timer) => timer.delayMs),
    [9_000],
    '失败发生在第 1 秒，仍应展示到完整的第 10 秒',
  );

  desktop.setNow(T0 + 10_000);
  desktop.fireOnlyTimer();
  assert.equal(desktop.sprite.whisperOn, false, '到基础截止点才收起');
});

test('桌面 helper：同文本但标识更早的语音事件不影响新气泡', () => {
  const desktop = setupDesktop();
  desktop.say('同一句', 1);
  const oldToken = desktop.spoken[0]?.token;
  desktop.say('同一句', 2);
  const newToken = desktop.spoken[1]?.token;
  assert.ok(oldToken && newToken && oldToken !== newToken, '两次说话应得到不同标识');
  const before = [...desktop.timers.entries()][0];

  desktop.emitVoice({ kind: 'start', seq: 1, text: '同一句', token: oldToken });
  desktop.emitVoice({ kind: 'end', seq: 1, text: '同一句', token: oldToken });
  const after = [...desktop.timers.entries()][0];
  assert.equal(desktop.sprite.whisperToken, newToken);
  assert.deepEqual(after, before, '旧标识的开始与结束都不能改动当前气泡的计时器');
});
