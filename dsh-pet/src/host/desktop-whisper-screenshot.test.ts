/**
 * 桌面 helper 的碎碎念截图接线测试：周期触发与普通右键菜单按开关，偷看屏幕强制截图。
 *
 * 用 vm 加载真实运行时脚本并只提供最小桩，不启动 Electron；覆盖的是接线，不重复测共享发送函数。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import type { EncodedImage } from '../shared/chat/encode.ts';

const readHelper = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const SHOT: EncodedImage = {
  base64: 'QUJD',
  mediaType: 'image/jpeg',
  bytes: 3,
  width: 2,
  height: 2,
  resized: true,
  previewUrl: 'data:image/jpeg;base64,QUJD',
};

/** 共享发送函数从桌面端收到的请求。 */
type Requested = {
  url?: string;
  petId: string;
  surface: string;
  kind?: string;
  image?: string;
  screenshotEnabled: boolean;
  capture: () => Promise<EncodedImage>;
  warn: (message: string) => void;
};

/** 装载 events.js，返回它顶层挂出的 applyWhisperLeaf。 */
function setupEvents(screenshotEnabled: boolean) {
  const requests: Requested[] = [];
  const warnings: string[] = [];
  class PetSprite {}
  const sprite = {
    pet: { id: 'main', whisperScreenshotEnabled: screenshotEnabled },
    captureEncoded: async () => SHOT,
  };
  const context = {
    PetSprite,
    sprites: [sprite],
    WHISPER_URL: 'http://127.0.0.1:3080/dsh-pet-7340/whisper',
    S: {
      readWhisperTrigger: () => ({ surface: 'desktop' }),
      requestWhisper: (options: Requested) => {
        requests.push(options);
        return Promise.resolve();
      },
    },
    console: { warn: (...args: unknown[]) => warnings.push(args.join(' ')) },
    window: {},
  };
  vm.runInNewContext(readHelper('../../runtime/electron-helper/events.js'), context);
  return {
    applyWhisperLeaf: (context as unknown as { applyWhisperLeaf: (petId: string, leaf: unknown) => void })
      .applyWhisperLeaf,
    requests,
    warnings,
  };
}

/** 装载 sprite/menu.js，返回原型方法。 */
function setupMenu(screenshotEnabled: boolean) {
  const requests: Requested[] = [];
  const voiceBases: string[] = [];
  class PetSprite {}
  const context = {
    PetSprite,
    BASE: 'http://127.0.0.1:3080/dsh-pet-7340',
    WHISPER_URL: 'http://127.0.0.1:3080/dsh-pet-7340/whisper',
    S: {
      setVoiceBase: (base: string) => voiceBases.push(base),
      requestWhisper: (options: Requested) => {
        requests.push(options);
        return Promise.resolve();
      },
    },
    console: { warn: () => {} },
    window: {},
  };
  vm.runInNewContext(readHelper('../../runtime/electron-helper/sprite/menu.js'), context);
  const sprite = {
    pet: { id: 'main', whisperScreenshotEnabled: screenshotEnabled },
    captureEncoded: async () => SHOT,
  };
  const proto = PetSprite.prototype as unknown as {
    showWhisperFromMenu: (this: typeof sprite, image?: string, forceScreenshot?: boolean) => void;
    onMenuAction: (this: typeof sprite, leaf: { label: string; action?: string; image?: string }) => void;
  };
  return { proto, sprite, requests, voiceBases };
}

describe('桌面 helper —— 周期碎碎念截图接线', () => {
  test('applyWhisperLeaf：按目标宠物的开关把截图函数交给共享发送函数', async () => {
    for (const enabled of [true, false]) {
      const { applyWhisperLeaf, requests } = setupEvents(enabled);
      applyWhisperLeaf('main', {});

      assert.equal(requests.length, 1);
      const options = requests[0] ?? ({} as Requested);
      assert.equal(options.url, 'http://127.0.0.1:3080/dsh-pet-7340/whisper');
      assert.equal(options.petId, 'main');
      assert.equal(options.surface, 'desktop');
      assert.equal(options.kind, 'whisper');
      assert.equal(options.screenshotEnabled, enabled);
      assert.deepEqual(await options.capture(), SHOT, '截图来源仍是该宠物的 captureEncoded');
    }
  });
});

describe('桌面 helper —— 手动碎碎念截图接线', () => {
  test('showWhisperFromMenu：保留指定表情包，并按开关交出桌面截图能力', async () => {
    for (const enabled of [true, false]) {
      const { proto, sprite, requests, voiceBases } = setupMenu(enabled);
      proto.showWhisperFromMenu.call(sprite, '大的 要来啦');

      assert.deepEqual(voiceBases, ['http://127.0.0.1:3080/dsh-pet-7340']);
      assert.equal(requests.length, 1);
      const options = requests[0] ?? ({} as Requested);
      assert.equal(options.url, 'http://127.0.0.1:3080/dsh-pet-7340/whisper');
      assert.equal(options.petId, 'main');
      assert.equal(options.surface, 'desktop');
      assert.equal(options.image, '大的 要来啦');
      assert.equal(options.kind, undefined);
      assert.equal(options.screenshotEnabled, enabled);
      assert.deepEqual(await options.capture(), SHOT, '截图来源仍是该宠物的 captureEncoded');
    }
  });

  test('onMenuAction：偷看屏幕强制截图，不带固定配图', () => {
    const { proto, requests } = setupMenu(false);
    const target = Object.assign(Object.create(proto), {
      pet: { id: 'main', whisperScreenshotEnabled: false },
      captureEncoded: async () => SHOT,
      closeMenu: () => {},
      sleeping: false,
    });
    proto.onMenuAction.call(target, { label: '偷看屏幕', action: 'peek-screen' });
    assert.equal(requests.length, 1);
    assert.equal(requests[0]?.screenshotEnabled, true, '截图开关关闭时偷看屏幕仍强制截图');
    assert.equal(requests[0]?.image, undefined, '偷看屏幕不带固定配图');
  });
});
