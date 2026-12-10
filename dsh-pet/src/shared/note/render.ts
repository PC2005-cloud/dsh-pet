/**
 * 笔记面板的两屏渲染与自绘菜单：只往骨架里填内容、挂回调，不取数、不定位、不持有状态。
 *
 * 骨架（一次性建好的元素引用）在 ./parts；本模块每次重画都按当前状态整屏重填，回调一律走入参。
 * 删除做成两步（先变成「确认」再动手），清空归档不在这一层——那是整库操作，走系统确认框。
 * @module dsh-pet/src/shared/note/render
 */
import { parseMarkdown, appendMarkdown } from './markdown.ts';
import { createNoteIcon } from './icons.ts';
import {
  bodyPreview,
  charCount,
  emptyKindFor,
  filterNotes,
  relativeTime,
  type NoteEmptyKind,
  type NoteListQuery,
} from './format.ts';
import { element } from './dom.ts';
import type { NotePanelParts } from './parts.ts';
import { type MarkdownAction } from './toolbar.ts';
import type { NoteItem } from './types.ts';

/** 清单条目上的交互回调。 */
export interface NoteListHandlers {
  /** 打开某一篇。 */
  onOpen: (note: NoteItem) => void;
}

/** 详情屏上除输入之外的交互回调。 */
export interface NoteDetailHandlers {
  onBack: () => void;
  onTogglePin: (next: boolean) => void;
  onToggleArchive: (next: boolean) => void;
  onDelete: () => void;
  onToggleEdit: () => void;
  onToolbar: (action: MarkdownAction) => void;
  onPickTodo: () => void;
}

/** 删除按钮的二次确认窗口（ms）：超时自动复原，避免「确认」态一直挂着。 */
const DELETE_ARM_MS = 2500;

/** 空态的三种文案：与 format.emptyKindFor 的判定一一对应。 */
const EMPTY_TEXT: Record<NoteEmptyKind, { title: string; hint: string }> = {
  'no-notes': { title: '还没有笔记', hint: '点右上角 ＋ 记下第一条' },
  filtered: { title: '没有匹配的笔记', hint: '换个关键词，或把筛选切回「全部」' },
  'archived-empty': { title: '没有已归档的笔记', hint: '归档的笔记会收在这里' },
};

/**
 * 切换两屏。
 *
 * @param parts - 面板元素。
 * @param view - 要显示的那一屏。
 */
export function showNoteView(parts: NotePanelParts, view: 'list' | 'detail'): void {
  parts.listView.classList.toggle('is-on', view === 'list');
  parts.detailView.classList.toggle('is-on', view === 'detail');
  parts.headTitle.textContent = view === 'list' ? '笔记' : '';
}

/** 清单屏的一次绘制输入：元素、数据、条件、回调与时钟。 */
export interface NoteListView {
  /** 面板元素。 */
  parts: NotePanelParts;
  /** 全量清单（未筛选）。 */
  notes: readonly NoteItem[];
  /** 当前查询条件。 */
  query: NoteListQuery;
  /** 条目回调。 */
  handlers: NoteListHandlers;
  /** 当前时刻，用于相对时间。 */
  now: number;
  /** 待办 id → 标题，用于行内显示「关联『xxx』」。 */
  todoTitles: ReadonlyMap<string, string>;
}

/**
 * 画清单（或空态）。
 *
 * @param view - 清单、查询条件、回调与时钟。
 */
export function renderNoteList(view: NoteListView): void {
  const { parts, notes, query, handlers, now, todoTitles } = view;
  const visible = filterNotes(notes, query);
  parts.count.textContent = visible.length === 0 ? '' : `${visible.length} 篇`;

  // 「来自待办」筛选条：只有按待办筛选时才出现。标题取不到（待办已删）就退回一句通用文案，
  // 不能让筛选条凭空消失——那样用户就找不到「清除筛选」的入口了。
  if (query.todoId !== null) {
    parts.chipText.textContent = '来自待办：' + (todoTitles.get(query.todoId) ?? '未命名待办');
    parts.chipRow.hidden = false;
  } else {
    parts.chipRow.hidden = true;
  }
  parts.list.textContent = '';

  const emptyKind = emptyKindFor(notes, query);
  if (emptyKind !== null) {
    const text = EMPTY_TEXT[emptyKind];
    parts.emptyTitle.textContent = text.title;
    parts.emptyHint.textContent = text.hint;
    parts.empty.hidden = false;
    parts.list.hidden = true;
    return;
  }

  parts.empty.hidden = true;
  parts.list.hidden = false;
  for (const note of visible) {
    parts.list.append(noteRowOf(note, now, todoTitles, handlers));
  }
}

/**
 * 一行笔记。
 *
 * @param note - 这一行的笔记。
 * @param now - 当前时刻，用于相对时间。
 * @param todoTitles - 待办 id → 标题。
 * @param handlers - 条目回调。
 * @returns 尚未挂进清单的 `li`。
 */
function noteRowOf(
  note: NoteItem,
  now: number,
  todoTitles: ReadonlyMap<string, string>,
  handlers: NoteListHandlers,
): HTMLLIElement {
  const row = element('li', 'dsh-pet-note-row');
  row.dataset.id = note.id;
  row.setAttribute('role', 'button');
  row.tabIndex = 0;

  const pin = element('span', 'dsh-pet-note-pin', note.isPinned ? '📌' : '');
  if (!note.isPinned) pin.setAttribute('aria-hidden', 'true');

  const main = element('div', 'dsh-pet-note-row-main');
  const title = element('div', 'dsh-pet-note-row-title', note.title);
  const meta = element('div', 'dsh-pet-note-row-meta');
  if (note.category !== null) meta.append(element('span', 'dsh-pet-note-tag', note.category));
  meta.append(element('span', '', relativeTime(note.updatedAt, now)));
  const todoTitle = note.todoId === null ? undefined : todoTitles.get(note.todoId);
  if (todoTitle !== undefined) {
    const linked = element('span', 'dsh-pet-note-row-todo', `· ${todoTitle}`);
    meta.append(linked);
  } else if (note.body !== '') {
    // 没有关联待办时用正文摘要补位：行内信息不浪费在一行空白上。
    meta.append(element('span', '', bodyPreview(note.body, 24)));
  }
  main.append(title, meta);
  row.append(pin, main);

  row.addEventListener('click', () => handlers.onOpen(note));
  row.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    handlers.onOpen(note);
  });
  return row;
}

/** 详情屏的一次绘制输入。 */
export interface NoteDetailView {
  /** 面板元素。 */
  parts: NotePanelParts;
  /** 当前笔记。 */
  note: NoteItem;
  /** true = 编辑态（title 与正文可改，工具条可见）。 */
  editing: boolean;
  /** 关联待办的标题；undefined 表示未关联或找不到。 */
  todoTitle: string | undefined;
  /** 详情屏回调。 */
  handlers: NoteDetailHandlers;
}

/**
 * 画详情屏。
 *
 * @param view - 笔记、编辑态、关联待办标题与回调。
 */
export function renderNoteDetail(view: NoteDetailView): void {
  const { parts, note, editing, todoTitle, handlers } = view;
  parts.titleInput.value = note.title;
  parts.titleInput.readOnly = !editing;
  parts.categoryInput.value = note.category ?? '';
  parts.categoryInput.readOnly = !editing;
  parts.chars.textContent = `${charCount(note.body)} 字`;
  parts.todoButton.textContent = todoTitle === undefined ? '不关联待办' : `关联「${todoTitle}」`;
  parts.todoButton.classList.toggle('is-on', todoTitle !== undefined);

  parts.pinButton.classList.toggle('is-on', note.isPinned);
  parts.pinButton.setAttribute('aria-pressed', String(note.isPinned));
  // 悬浮文字跟着状态变，写进 data-tip；用 title 的话会再弹一次系统提示，与自绘气泡重复。
  parts.pinButton.dataset.tip = note.isPinned ? '取消置顶' : '置顶';
  parts.archiveButton.classList.toggle('is-on', note.isArchived);
  parts.archiveButton.setAttribute('aria-pressed', String(note.isArchived));
  parts.archiveButton.dataset.tip = note.isArchived ? '取消归档' : '归档';
  parts.editToggle.textContent = '';
  parts.editToggle.appendChild(createNoteIcon(editing ? 'preview' : 'edit'));
  parts.editToggle.setAttribute('aria-label', editing ? '预览' : '编辑');
  parts.editToggle.dataset.tip = editing ? '预览' : '编辑';

  parts.textarea.hidden = !editing;
  parts.preview.hidden = editing;
  parts.tools.hidden = !editing;
  if (editing) {
    parts.textarea.value = note.body;
    syncNoteTextareaHeight(parts.textarea);
  } else {
    parts.preview.textContent = '';
    if (note.body.trim() === '') {
      parts.preview.appendChild(element('p', 'dsh-pet-note-p', '（还没有正文）'));
    } else {
      appendMarkdown(parts.preview, parseMarkdown(note.body));
    }
  }

  // 回调每次重画都换一份：面板持的是最新闭包，节点不会累积监听（这里用 onXxx 属性位）。
  parts.backButton.onclick = () => handlers.onBack();
  parts.pinButton.onclick = () => handlers.onTogglePin(!note.isPinned);
  parts.archiveButton.onclick = () => handlers.onToggleArchive(!note.isArchived);
  parts.editToggle.onclick = () => handlers.onToggleEdit();
  parts.todoButton.onclick = () => handlers.onPickTodo();
  parts.tools.onclick = (event) => {
    // 不写 instanceof HTMLElement：shared 代码会被桌面端 lint 当成无 DOM 全局的脚本检查，
    // HTMLElement / Element / Node 都不在白名单里，只能用类型断言（构建时擦除）。
    const node = (event.target as HTMLElement | null)?.closest('button') as HTMLElement | null;
    const action = node?.dataset.action;
    if (action !== undefined) handlers.onToolbar(action as MarkdownAction);
  };
  applyDeleteArm(parts, handlers.onDelete);
}

/**
 * 删除按钮的两步确认。
 *
 * 第一次点变成「确认删除？」，{@link DELETE_ARM_MS} 内再点才真的删；超时或重画都复原。
 *
 * @param parts - 面板元素。
 * @param onDelete - 真的执行删除。
 */
function applyDeleteArm(parts: NotePanelParts, onDelete: () => void): void {
  const node = parts.deleteButton;
  if (node.dataset.timer !== undefined) {
    window.clearTimeout(Number(node.dataset.timer));
    delete node.dataset.timer;
  }
  /** 复原成「垃圾桶」形态（含图标重建：确认态会把内容换成文字）。 */
  const restore = (): void => {
    delete node.dataset.armed;
    node.textContent = '';
    node.appendChild(createNoteIcon('trash'));
    node.dataset.tip = '删除';
    node.classList.remove('is-armed');
  };
  restore();
  node.onclick = () => {
    if (node.dataset.armed === '1') {
      onDelete();
      return;
    }
    node.dataset.armed = '1';
    // 二次确认只换文案不换位置：按钮宽度会变，但它在头部最后一位，不会把别的按钮挤走。
    node.textContent = '确认删除？';
    node.dataset.tip = '再点一次删除';
    node.classList.add('is-armed');
    const timer = window.setTimeout(() => {
      if (!node.isConnected) return;
      delete node.dataset.timer;
      restore();
    }, DELETE_ARM_MS);
    node.dataset.timer = String(timer);
  };
}

/**
 * 让正文框按内容长高。
 *
 * 编辑态与阅读态必须共用同一个滚动区（正文容器）：textarea 一旦固定高度就会自己再画一条
 * 竖向滚动条，用户看到的就是「文本框一条 + 整块一条」。所以它不滚，长高，由外层滚。
 *
 * @param box - 正文编辑框。
 */
export function syncNoteTextareaHeight(box: HTMLTextAreaElement): void {
  // 先归零再读 scrollHeight：不归零的话元素只会变高不会变矮，删字后底部会留一片空白。
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight}px`;
}

/**
 * 写一行错误（传 null 清掉）。
 *
 * @param parts - 面板元素。
 * @param message - 要展示的文案；null 表示清空。
 */
export function setNoteError(parts: NotePanelParts, message: string | null): void {
  parts.error.textContent = message ?? '';
  parts.error.hidden = message === null || message === '';
}

/**
 * 忙碌态：把输入与主要按钮禁用，避免自动保存连环触发。
 *
 * @param parts - 面板元素。
 * @param busy - true = 正在提交。
 */
export function setNoteBusy(parts: NotePanelParts, busy: boolean): void {
  for (const node of [parts.titleInput, parts.categoryInput, parts.textarea, parts.newButton]) {
    node.disabled = busy;
  }
  parts.root.classList.toggle('is-busy', busy);
}

/** 菜单条目。 */
export interface NoteMenuEntry {
  label: string;
  active?: boolean;
  danger?: boolean;
  separator?: boolean;
  onPick: () => void;
}

/** 菜单与展开它的锚点：同一个按钮再点一次是收起，换一个按钮是切换。 */
const menuAnchorOf = new WeakMap<HTMLElement, HTMLElement>();

/**
 * 这一下是不是点在「当前菜单的锚点」上。
 *
 * 锚点的点击是开关语义，按下时不能先把菜单关掉：否则 mousedown 关、click 又开，
 * 表现就是「点同一个按钮永远收不起来」。
 *
 * @param parts - 面板元素。
 * @param target - 事件目标。
 * @returns 是锚点时为 true。
 */
export function isNoteMenuAnchor(parts: NotePanelParts, target: EventTarget | null): boolean {
  const anchor = menuAnchorOf.get(parts.menu);
  return anchor !== undefined && target instanceof Node && anchor.contains(target);
}

/**
 * 在锚点下方打开自绘菜单；对同一个锚点再次调用则是收起。
 *
 * 用绝对定位而不是原生 select：原生控件在桌面端会被渲染成系统深色控件，与面板视觉完全不搭。
 * 位置按菜单**自身尺寸**夹进面板：面板 `overflow:hidden`，只夹左缘不够——锚点靠右时
 * 菜单仍会伸出面板被裁掉；下方放不下时翻到锚点上方。
 *
 * @param parts - 面板元素。
 * @param anchor - 贴着哪个元素展开。
 * @param entries - 菜单项。
 */
export function openNoteMenu(parts: NotePanelParts, anchor: HTMLElement, entries: readonly NoteMenuEntry[]): void {
  const menu = parts.menu;
  if (!menu.hidden && menuAnchorOf.get(menu) === anchor) {
    closeNoteMenu(parts);
    return;
  }
  menu.textContent = '';
  for (const entry of entries) {
    if (entry.separator === true) {
      menu.append(element('div', 'dsh-pet-note-menu-sep'));
      continue;
    }
    const item = buttonOf(entry);
    item.onclick = () => {
      closeNoteMenu(parts);
      entry.onPick();
    };
    menu.append(item);
  }
  menu.hidden = false;
  menuAnchorOf.set(menu, anchor);
  // 贴锚点左缘、下方 4px，再按菜单自身尺寸夹进面板：
  // 面板是 overflow:hidden，贴右边界展开时若不夹宽度就会整块伸到面板外被裁掉。
  const host = parts.root.getBoundingClientRect();
  const box = anchor.getBoundingClientRect();
  const maxLeft = Math.max(4, host.width - menu.offsetWidth - 4);
  const left = Math.min(Math.max(4, box.left - host.left), maxLeft);
  // 纵向同理：下方放不下就翻到锚点上方，仍放不下才从面板顶边贴起（宁可盖住锚点也不被切）。
  const maxTop = Math.max(4, host.height - menu.offsetHeight - 4);
  const below = box.bottom - host.top + 4;
  const above = box.top - host.top - menu.offsetHeight - 4;
  const top = below <= maxTop ? below : Math.max(4, Math.min(above, maxTop));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

/**
 * 菜单条目 → 按钮。
 *
 * @param entry - 菜单项；`danger` 走 `is-danger` 而不是内联颜色。
 * @returns 尚未挂进菜单的按钮。
 */
function buttonOf(entry: NoteMenuEntry): HTMLButtonElement {
  const node = element('button', 'dsh-pet-note-menu-item' + (entry.active === true ? ' is-on' : ''), entry.label);
  node.type = 'button';
  node.setAttribute('aria-label', entry.label);
  if (entry.danger === true) node.classList.add('is-danger');
  return node;
}

/**
 * 显示某个按钮的悬浮提示。
 *
 * 文字取按钮的 `data-tip`；位置按提示自身尺寸夹进面板（面板 `overflow:hidden`，超出的会被裁）：
 * 横向以按钮中心对齐后夹回面板，纵向优先贴按钮下方，放不下翻到上方。
 *
 * @param parts - 面板元素。
 * @param anchor - 触发提示的按钮。
 */
export function showNoteTip(parts: NotePanelParts, anchor: HTMLElement): void {
  const text = anchor.dataset.tip ?? '';
  if (text === '') return;
  const tip = parts.tip;
  tip.textContent = text;
  tip.hidden = false;
  const host = parts.root.getBoundingClientRect();
  const box = anchor.getBoundingClientRect();
  const maxLeft = Math.max(4, host.width - tip.offsetWidth - 4);
  const centered = box.left - host.left + box.width / 2 - tip.offsetWidth / 2;
  const below = box.bottom - host.top + 4;
  const maxTop = Math.max(4, host.height - tip.offsetHeight - 4);
  const above = box.top - host.top - tip.offsetHeight - 4;
  tip.style.left = `${Math.min(Math.max(4, centered), maxLeft)}px`;
  tip.style.top = `${below <= maxTop ? below : Math.max(4, Math.min(above, maxTop))}px`;
  tip.classList.add('is-on');
}

/**
 * 收起悬浮提示。
 *
 * @param parts - 面板元素。
 */
export function hideNoteTip(parts: NotePanelParts): void {
  parts.tip.classList.remove('is-on');
  parts.tip.hidden = true;
}

/**
 * 关掉菜单。
 *
 * @param parts - 面板元素。
 */
export function closeNoteMenu(parts: NotePanelParts): void {
  parts.menu.hidden = true;
  parts.menu.textContent = '';
  // 锚点映射一起清掉：留着它会让「已收起」的菜单被当成仍挂在某个按钮上。
  menuAnchorOf.delete(parts.menu);
}
