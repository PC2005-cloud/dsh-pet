/**
 * 「指定位置」的悬停快捷键：鼠标停在宠物上时按 `G` 进入选点。
 *
 * 按键规则归 shared/hotkey，本模块只绑定「哪个键 + 菜单文案」。
 * @module dsh-pet/src/shared/pick-position-hotkey
 */
import { isBareKey } from './hotkey.ts';
import type { HotkeyEvent } from './hotkey.ts';

/** 快捷键的显示文案（菜单项右侧灰字）。与 {@link isPickPositionHotkey} 的按键保持同一份事实。 */
export const PICK_POSITION_HOTKEY_HINT = 'G 键';

/**
 * 这次按键该不该进入「指定位置」选点。
 *
 * @param e - 键盘事件。
 * @returns 裸按 `G`（含大写）时为 true，输入框里打字则为 false。
 */
export function isPickPositionHotkey(e: HotkeyEvent): boolean {
  return isBareKey(e, 'g');
}
