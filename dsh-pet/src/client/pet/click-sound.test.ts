/**
 * 点击音效（src/client/pet/click-sound.ts）的契约测试：开关关闭时不构造不播放；
 * 打开后播放一次、节流窗口内连点只响一次，音量来自配置；音频构造或播放失败都不外抛。
 * 用假的 Audio 与假时钟，不碰真实设备。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { playClickSound, setClickSoundEnabled, setClickSoundName, setClickSoundVolume } from './click-sound.ts';

/** 假 Audio：记录构造与播放次数。 */
class FakeAudio {
  static constructed = 0;
  static plays = 0;
  static volumes: number[] = [];
  static instances: FakeAudio[] = [];
  private currentVolume = 0;
  currentTime = 0;
  url: string;

  get volume(): number {
    return this.currentVolume;
  }

  set volume(value: number) {
    this.currentVolume = value;
    FakeAudio.volumes.push(value);
  }

  constructor(url?: string) {
    FakeAudio.constructed += 1;
    this.url = String(url ?? '');
    FakeAudio.instances.push(this);
  }

  play(): Promise<void> {
    FakeAudio.plays += 1;
    return Promise.resolve();
  }
}

/** 假时钟；用例直接改 `now` 推进时间。 */
interface Clock {
  now: number;
}

/** 每次进入用例都晚于上一次：模块级的节流时间可能停在上一个用例。 */
let nextClock = 10_000;
function freshClock(): Clock {
  nextClock += 60_000;
  return { now: nextClock };
}

/** 换掉 Audio 与 Date.now，跑一段用例后还原（包括把开关关回去）。 */
function withFakeAudio(run: (clock: Clock) => void): void {
  const previousAudio = globalThis.Audio;
  const previousNow = Date.now;
  const clock = freshClock();
  FakeAudio.constructed = 0;
  FakeAudio.plays = 0;
  FakeAudio.volumes = [];
  FakeAudio.instances = [];
  (globalThis as { Audio?: unknown }).Audio = FakeAudio;
  Date.now = () => clock.now;
  try {
    run(clock);
  } finally {
    (globalThis as { Audio?: unknown }).Audio = previousAudio;
    Date.now = previousNow;
    setClickSoundVolume(0.5);
    setClickSoundName('click-duck.wav');
    setClickSoundEnabled(false);
  }
}

describe('playClickSound —— 点击音效', () => {
  test('开关关闭：不构造、不播放', () => {
    withFakeAudio(() => {
      setClickSoundEnabled(false);
      playClickSound();
      assert.equal(FakeAudio.constructed, 0);
      assert.equal(FakeAudio.plays, 0);
    });
  });

  test('开关打开：播放一次，节流窗口内连点只响一次，audio 实例复用', () => {
    withFakeAudio((clock) => {
      setClickSoundEnabled(true);
      playClickSound();
      assert.equal(FakeAudio.plays, 1, '第一次要响');
      clock.now += 50;
      playClickSound();
      assert.equal(FakeAudio.plays, 1, '节流窗口内连点不重复响');
      clock.now += 200;
      playClickSound();
      assert.equal(FakeAudio.plays, 2, '超过节流窗口后恢复');
      assert.equal(FakeAudio.constructed, 1, 'audio 实例复用，不重复构造');
    });
  });

  test('音频不可用：不抛（没有声音不该变成报错）', () => {
    const previousAudio = globalThis.Audio;
    const previousNow = Date.now;
    const clock = freshClock();
    (globalThis as { Audio?: unknown }).Audio = class {
      volume = 0;
      currentTime = 0;

      play(): Promise<void> {
        throw new Error('设备不可用');
      }
    };
    Date.now = () => clock.now;
    try {
      setClickSoundEnabled(true);
      assert.doesNotThrow(() => playClickSound());
    } finally {
      (globalThis as { Audio?: unknown }).Audio = previousAudio;
      Date.now = previousNow;
      setClickSoundEnabled(false);
      setClickSoundVolume(0.5);
      setClickSoundName('click-duck.wav');
    }
  });

  test('音量来自配置：有效值落到 audio，复用实例也能立即更新', () => {
    withFakeAudio((clock) => {
      setClickSoundEnabled(true);
      setClickSoundVolume(0.2);
      playClickSound();
      clock.now += 200;
      setClickSoundVolume(0.8);
      playClickSound();
      assert.deepEqual(FakeAudio.volumes, [0.2, 0.8]);
      assert.equal(FakeAudio.plays, 2);
    });
  });

  test('音量非法或缺省：回落默认 0.5，不影响开关', () => {
    withFakeAudio((clock) => {
      setClickSoundEnabled(true);
      for (const invalid of [-0.1, 1.1, Number.NaN, '0.3', undefined]) {
        clock.now += 200;
        setClickSoundVolume(invalid);
        playClickSound();
        assert.equal(FakeAudio.volumes[FakeAudio.volumes.length - 1], 0.5, String(invalid) + ' 应回落默认音量');
      }
    });
  });

  test('自定义音效文件名生成对应地址；切换文件名时换 Audio 实例，非法名回落内置', () => {
    withFakeAudio((clock) => {
      setClickSoundEnabled(true);
      setClickSoundName('meow.mp3');
      playClickSound();
      assert.match(FakeAudio.instances[0]?.url ?? '', /\/sound\/meow\.mp3$/);
      clock.now += 200;
      setClickSoundName('猫叫.wav');
      playClickSound();
      assert.equal(FakeAudio.instances.length, 2, '切换音效应新建 Audio');
      assert.match(FakeAudio.instances[1]?.url ?? '', /\/sound\/%E7%8C%AB%E5%8F%AB\.wav$/);
      clock.now += 200;
      setClickSoundName('../evil.mp3');
      playClickSound();
      assert.match(FakeAudio.instances[2]?.url ?? '', /\/sound\/click-duck\.wav$/);
    });
  });
});
