/**
 * 桌面悬停 S 键改为看屏幕：命中时只调 glanceFromMenu，不再走旧的截图进对话；
 * 指针不在宠物上时不触发。脚本在 vm 中执行，只加载 onHotkey，不启动 Electron。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const readHelper = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

test('桌面悬停按 S 触发看屏幕（不再截图进对话），指针不在宠物上时不触发', () => {
  const calls: string[] = [];
  class PetSprite {}
  vm.runInNewContext(readHelper('../../runtime/electron-helper/sprite/input.js'), {
    PetSprite,
    S: {
      displayOfHotkey: () => undefined,
      isChatHotkey: () => false,
      isGlanceHotkey: (e: { key: string }) => e.key.toLowerCase() === 's',
      isTodoHotkey: () => false,
      isNoteHotkey: () => false,
      isPickPositionHotkey: () => false,
      isSleepHotkey: () => false,
    },
    console,
  });
  type Sprite = {
    hearHold: { onKeyDown: () => boolean };
    hoverBody: boolean;
    glanceFromMenu: () => Promise<void>;
    screenshotFromShortcut: () => void;
  };
  const sprite = Object.assign(Object.create(PetSprite.prototype) as Sprite, {
    hearHold: { onKeyDown: () => false },
    hoverBody: true,
    glanceFromMenu: () => {
      calls.push('glance');
      return Promise.resolve();
    },
    screenshotFromShortcut: () => calls.push('screenshot'),
  });
  const proto = PetSprite.prototype as unknown as { onHotkey: (this: unknown, e: unknown) => void };
  let prevented = false;
  proto.onHotkey.call(sprite, {
    key: 'S',
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.deepEqual(calls, ['glance'], 'S 键只触发看屏幕，旧截图函数不再调用');

  calls.length = 0;
  prevented = false;
  sprite.hoverBody = false;
  proto.onHotkey.call(sprite, {
    key: 'S',
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, false);
  assert.deepEqual(calls, []);
});

test('桌面右键菜单「看屏幕」带 S 键提示（与 S 键判据同源）', () => {
  const menu = readHelper('../../runtime/electron-helper/sprite/menu.js');
  assert.match(
    menu,
    /label: S\.MENU_LABELS\.glance, action: 'glance', hint: S\.GLANCE_HOTKEY_HINT/,
    '菜单里的 hint 必须取共享常量，别写死成第二份文案',
  );
});
