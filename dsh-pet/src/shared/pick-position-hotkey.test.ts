/**
 * 「指定位置」快捷键（G）的判据测试：钉住「裸按才触发、输入框里不抢」与「文案与按键同一份事实」。
 * 跑法：node --experimental-strip-types --test src/shared/pick-position-hotkey.test.ts
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { PICK_POSITION_HOTKEY_HINT, isPickPositionHotkey } from './pick-position-hotkey.ts';
import type { HotkeyEvent } from './hotkey.ts';

/** 只造判据用到的字段，不需要真的 KeyboardEvent。 */
const ev = (over: Partial<HotkeyEvent> = {}): HotkeyEvent => ({
  key: 'g',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  target: null,
  ...over,
});

/** 造一个可编辑焦点目标（tagName 足够判 typing）。 */
const input = (isContentEditable = false): EventTarget =>
  ({ tagName: 'INPUT', isContentEditable }) as unknown as EventTarget;

describe('isPickPositionHotkey —— 裸按 G 才进入选点', () => {
  test('小写与大写都认（Caps Lock 不该让快捷键失效）', () => {
    assert.equal(isPickPositionHotkey(ev({ key: 'g' })), true);
    assert.equal(isPickPositionHotkey(ev({ key: 'G' })), true);
  });

  test('带 Ctrl / Meta / Alt 的组合键不抢', () => {
    assert.equal(isPickPositionHotkey(ev({ ctrlKey: true })), false);
    assert.equal(isPickPositionHotkey(ev({ metaKey: true })), false);
    assert.equal(isPickPositionHotkey(ev({ altKey: true })), false);
  });

  test('焦点在输入框 / contenteditable 里时不抢（那是打字）', () => {
    assert.equal(isPickPositionHotkey(ev({ target: input() })), false);
    assert.equal(isPickPositionHotkey(ev({ target: input(true) })), false);
  });

  test('其它键不命中，已占用的 P / L / S / Z / D / N 不受影响', () => {
    for (const key of ['p', 'l', 's', 'z', 'd', 'n']) {
      assert.equal(isPickPositionHotkey(ev({ key })), false, key);
    }
  });

  test('菜单文案与按键同一份事实', () => {
    assert.equal(PICK_POSITION_HOTKEY_HINT, 'G 键');
  });
});
