/**
 * 笔记功能的共享出口：面板构建、接口封装、Markdown 渲染、工具条、展示格式化与 wire 类型。
 *
 * 判据（搜索、筛选、排序、相对时间）都是纯函数；面板只依赖 DOM 与 fetch，两端同一份。
 * 浏览器半侧从气泡外壳直接 import 本模块，桌面 shared-core 经 shared/index 打包同一份。
 * @module dsh-pet/src/shared/note
 */
export { addNote, loadNotes, NOTES_PATH, patchNote, removeNote } from './api.ts';
export type { NoteDraft, NotePatchInput, NoteResult } from './api.ts';
export { createNotePanel } from './panel.ts';
export type { NotePanel, NotePanelOptions } from './panel.ts';
export {
  clampNotePanelScale,
  NOTE_MIN_ROOT_PX,
  NOTE_PANEL_BOX,
  NOTE_PANEL_METRICS,
  NOTE_SCALE_DEFAULT,
  NOTE_SCALE_MAX,
  NOTE_SCALE_MIN,
  NOTE_SCALE_PRESETS,
  notePanelBoxOf,
  notePanelHeightEm,
  notePanelPresetOf,
  notePanelTopMarginPx,
  noteRootFontPx,
} from './styles.ts';
export type { NotePanelPreset } from './styles.ts';
export { NOTE_HOTKEY_HINT, isNoteHotkey } from './hotkey.ts';
export {
  bodyPreview,
  charCount,
  emptyKindFor,
  filterNotes,
  isFiltering,
  listCategories,
  relativeTime,
  sortForDisplay,
} from './format.ts';
export type { NoteEmptyKind, NoteFilterInput, NoteListInput, NoteListQuery, NoteSortInput } from './format.ts';
export { createNoteIcon, NOTE_ICON_SHAPES } from './icons.ts';
export type { NoteIconName, NoteIconShape } from './icons.ts';
export { parseNoteItem, parseNoteList } from './types.ts';
export type { NoteItem } from './types.ts';
export { appendMarkdown, headingTagFor, parseInline, parseMarkdown } from './markdown.ts';
export type { MdBlock, MdInline } from './markdown.ts';
export { applyMarkdownAction, MARKDOWN_BUTTONS } from './toolbar.ts';
export type { MarkdownAction, TextSelection } from './toolbar.ts';
