/**
 * 笔记面板的悬停快捷键：鼠标停在宠物上时按 `N` 开关面板。
 *
 * 按键规则归 shared/hotkey，本模块只绑定「哪个键 + 菜单文案」。
 * `N` 是目前唯一空闲的单字母键：`d`(待办) `z`(睡觉) `m`(按住说话) `l`(对话) `s`(捕获) 与数字键(显示位置)
 * 都已被占用，新增热键前先在这里对一遍。
 * @module dsh-pet/src/shared/note/hotkey
 */
import { isBareKey } from '../hotkey.ts';
import type { HotkeyEvent } from '../hotkey.ts';

/** 快捷键的显示文案（菜单项右侧灰字）。与 {@link isNoteHotkey} 的按键保持同一份事实。 */
export const NOTE_HOTKEY_HINT = 'N 键';

/**
 * 这次按键该不该开关笔记面板。
 *
 * @param e - 键盘事件。
 * @returns 裸按 `N`（含大写）时为 true，输入框里打字则为 false。
 */
export function isNoteHotkey(e: HotkeyEvent): boolean {
  return isBareKey(e, 'n');
}
