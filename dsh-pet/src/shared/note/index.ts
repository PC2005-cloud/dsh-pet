/**
 * 笔记功能的对外出口：只导出两端真正要用的东西。
 *
 * 这里不是「把所有文件再导一遍」：面板内部模块分得很细（views / data / bind / save），
 * 那些是彼此的私有依赖，跟着本出口一起变只会让调用方误以为它们是稳定接口。
 * 判据与渲染细节仍在各自模块里，需要时直接深路径 import（同包内部）。
 * @module dsh-pet/src/shared/note
 */
export { createNotePanel } from './panel.ts';
export type { NotePanel, NotePanelOptions } from './panel.ts';
export { isNoteHotkey, NOTE_HOTKEY_HINT } from './hotkey.ts';
export { NOTE_SCALE_DEFAULT, NOTE_SCALE_PRESETS, notePanelTopMarginPx } from './styles.ts';
export { parseNoteItem, parseNoteList } from './types.ts';
export type { NoteItem } from './types.ts';
