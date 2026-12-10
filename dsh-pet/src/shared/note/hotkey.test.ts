/**
 * 笔记面板的悬停快捷键（src/shared/note/hotkey.ts）：只认裸按的 N。
 *
 * 按键的通用规则由 shared/hotkey 的测试钉住，这里只验「哪个键」这一条。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { NOTE_HOTKEY_HINT, isNoteHotkey } from './hotkey.ts';
import type { HotkeyEvent } from '../hotkey.ts';

/** 一个最小的键盘事件替身。 */
function ev(over: Partial<HotkeyEvent> = {}): HotkeyEvent {
  return { key: 'n', ctrlKey: false, metaKey: false, altKey: false, target: null, ...over };
}

describe('isNoteHotkey —— 裸按 N 才开关面板', () => {
  test('n 与 N 都算', () => {
    assert.equal(isNoteHotkey(ev({ key: 'n' })), true);
    assert.equal(isNoteHotkey(ev({ key: 'N' })), true);
  });

  test('已被占用的单字母键不算（d 待办 / z 睡觉 / m 说话 / l 对话 / s 捕获）', () => {
    for (const key of ['d', 'z', 'm', 'l', 's']) {
      assert.equal(isNoteHotkey(ev({ key })), false, `${key} 不该触发笔记面板`);
    }
  });

  test('带修饰键不算', () => {
    assert.equal(isNoteHotkey(ev({ ctrlKey: true })), false);
    assert.equal(isNoteHotkey(ev({ altKey: true })), false);
    assert.equal(isNoteHotkey(ev({ metaKey: true })), false);
  });

  test('在输入框里打字不算', () => {
    const input = { tagName: 'INPUT' } as unknown as EventTarget;
    assert.equal(isNoteHotkey(ev({ target: input })), false);
  });

  test('菜单提示与按键说的是同一个键', () => {
    assert.ok(NOTE_HOTKEY_HINT.startsWith('N'), `提示应写明 N，实得 ${NOTE_HOTKEY_HINT}`);
  });
});
