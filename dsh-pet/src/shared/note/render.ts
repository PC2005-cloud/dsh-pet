/**
 * 笔记面板的 DOM 骨架与两屏渲染：只拼元素、绑事件、填内容，不取数、不定位、不关弹窗。
 *
 * 列表屏与详情屏是同一块面板的两个 view，靠 `is-on` 切换显示（不做进出场动画：面板高度固定，
 * 两屏切换是瞬间的，加过渡反而会让人以为卡住）。
 * 删除做成两步（先变成「确认」再动手），清空归档不在这一层——那是整库操作，走系统确认框。
 * @module dsh-pet/src/shared/note/render
 */
import { parseMarkdown, appendMarkdown } from './markdown.ts';
import { createNoteIcon, type NoteIconName } from './icons.ts';
import { bodyPreview, charCount, emptyKindFor, filterNotes, relativeTime, type NoteListQuery } from './format.ts';
import { MARKDOWN_BUTTONS, type MarkdownAction } from './toolbar.ts';
import type { NoteItem } from './types.ts';

/** 面板里需要被面板逻辑持有的元素。 */
export interface NotePanelParts {
  /** 根：面板内容的外框，节点由调用方塞进容器。 */
  root: HTMLElement;
  /** 头部标题（列表屏「笔记」/ 详情屏留空，由返回键承担导航）。 */
  headTitle: HTMLElement;
  /** 顶部计数。 */
  count: HTMLSpanElement;
  /** 右上角关闭按钮。 */
  closeButton: HTMLButtonElement;
  /** 列表屏头部的「跳到待办面板」按钮。 */
  listTodoButton: HTMLButtonElement;
  /** 详情屏头部的「跳到待办面板」按钮。 */
  detailTodoButton: HTMLButtonElement;

  /** 列表屏。 */
  listView: HTMLDivElement;
  /** 搜索框。 */
  search: HTMLInputElement;
  /** 筛选按钮（分类 + 已归档合一个菜单）。 */
  filterButton: HTMLButtonElement;
  /** 新建按钮。 */
  newButton: HTMLButtonElement;
  /** 清单容器。 */
  list: HTMLUListElement;
  /** 来自待办时的筛选条（整行，含清除按钮）；无筛选时隐藏。 */
  chipRow: HTMLDivElement;
  /** 筛选条里的待办标题文字。 */
  chipText: HTMLSpanElement;
  /** 筛选条的清除按钮。 */
  chipClear: HTMLButtonElement;
  /** 空态容器（含两行文案）。 */
  empty: HTMLDivElement;
  emptyTitle: HTMLDivElement;
  emptyHint: HTMLDivElement;

  /** 详情屏。 */
  detailView: HTMLDivElement;
  /** 返回列表。 */
  backButton: HTMLButtonElement;
  /** 置顶开关。 */
  pinButton: HTMLButtonElement;
  /** 归档开关。 */
  archiveButton: HTMLButtonElement;
  /** 删除（两步确认）。 */
  deleteButton: HTMLButtonElement;
  /** 阅读 / 编辑切换。 */
  editToggle: HTMLButtonElement;
  /** 标题输入框。 */
  titleInput: HTMLInputElement;
  /** 分类输入框。 */
  categoryInput: HTMLInputElement;
  /** 关联待办按钮（点开菜单选）。 */
  todoButton: HTMLButtonElement;
  /** 正文容器：编辑态放 textarea，阅读态放渲染结果。 */
  bodyBox: HTMLDivElement;
  /** 正文编辑框。 */
  textarea: HTMLTextAreaElement;
  /** 正文阅读区。 */
  preview: HTMLDivElement;
  /** Markdown 工具条。 */
  tools: HTMLDivElement;
  /** 字数。 */
  chars: HTMLSpanElement;

  /** 错误行（隐藏时为 `hidden`）。 */
  error: HTMLDivElement;
  /** 底部提示行。 */
  foot: HTMLDivElement;
  footText: HTMLElement;

  /** 自绘菜单（挂在根节点里，绝对定位）。 */
  menu: HTMLDivElement;
}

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
const EMPTY_TEXT: Record<string, { title: string; hint: string }> = {
  'no-notes': { title: '还没有笔记', hint: '点右上角 ＋ 记下第一条' },
  filtered: { title: '没有匹配的笔记', hint: '换个关键词，或把筛选切回「全部」' },
  'archived-empty': { title: '没有已归档的笔记', hint: '归档的笔记会收在这里' },
};

/** 造一个带 class 的元素，避免每处都写 createElement + className。 */
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 造一个按钮：一律 `type="button"`，否则在表单里会触发提交。 */
function button(className: string, text: string, label: string): HTMLButtonElement {
  const node = element('button', className, text);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  return node;
}

/**
 * 造一个「只有图标」的按钮。
 *
 * 图标是内联 SVG（见 ./icons）：形状不随系统 emoji 字体变，也能跟随按钮的 `color` 着色
 * ——删除按钮要红色，emoji 做不到这一点。
 *
 * @param className - 额外 class（如危险态）。
 * @param icon - 图标语义名。
 * @param label - 无障碍名与 tooltip。
 */
function iconButton(className: string, icon: NoteIconName, label: string): HTMLButtonElement {
  const node = element('button', 'dsh-pet-note-iconbtn' + (className === '' ? '' : ' ' + className), '');
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.title = label;
  node.appendChild(createNoteIcon(icon));
  return node;
}

/**
 * 造面板骨架（尚未挂进文档）。
 *
 * @returns 面板需要的全部元素引用。
 */
export function createNoteParts(): NotePanelParts {
  const root = element('div', 'dsh-pet-note');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', '笔记');

  const head = element('div', 'dsh-pet-note-head');
  const headTitle = element('span', 'dsh-pet-note-title', '笔记');
  const count = element('span', 'dsh-pet-note-count', '');
  count.setAttribute('aria-live', 'polite');
  const closeButton = iconButton('', 'close', '关闭笔记面板');
  const listTodoButton = iconButton('', 'todo', '打开待办面板');
  head.append(headTitle, count, listTodoButton, closeButton);

  // ── 列表屏 ──
  const listView = element('div', 'dsh-pet-note-view is-on');
  const searchRow = element('div', 'dsh-pet-note-search');
  const search = element('input', 'dsh-pet-note-input');
  search.type = 'search';
  search.placeholder = '搜索标题与正文…';
  search.autocomplete = 'off';
  search.setAttribute('aria-label', '搜索笔记');
  const filterButton = button('dsh-pet-note-filter', '全部', '筛选笔记');
  const newButton = button('dsh-pet-note-iconbtn', '＋', '新建笔记');
  searchRow.append(search, filterButton, newButton);
  const list = element('ul', 'dsh-pet-note-list');
  list.hidden = true;
  // 「来自待办」筛选条：从待办点 📝 N 进来时显示，点 ✕ 回到全部笔记。
  const chipRow = element('div', 'dsh-pet-note-chiprow');
  const chip = element('span', 'dsh-pet-note-chip');
  const chipText = element('span', 'dsh-pet-note-chip-text', '');
  const chipClear = button('dsh-pet-note-chip-x', '✕', '清除「来自待办」筛选');
  chip.append(chipText, chipClear);
  chipRow.append(chip);
  chipRow.hidden = true;
  const empty = element('div', 'dsh-pet-note-empty');
  const emptyTitle = element('div', 'dsh-pet-note-empty-title', '加载中…');
  const emptyHint = element('div', 'dsh-pet-note-empty-hint', '');
  empty.append(emptyTitle, emptyHint);
  listView.append(searchRow, chipRow, list, empty);

  // ── 详情屏 ──
  const detailView = element('div', 'dsh-pet-note-view');
  const detailHead = element('div', 'dsh-pet-note-head');
  const backButton = iconButton('', 'back', '返回笔记列表');
  const detailTodoButton = iconButton('', 'todo', '打开待办面板');
  const pinButton = iconButton('', 'pin', '置顶');
  const archiveButton = iconButton('', 'archive', '归档');
  const deleteButton = iconButton('dsh-pet-note-danger', 'trash', '删除');
  const editToggle = iconButton('', 'edit', '编辑');
  detailHead.append(backButton, detailTodoButton, pinButton, archiveButton, deleteButton, editToggle);

  const bodyBox = element('div', 'dsh-pet-note-body');
  const titleInput = element('input', 'dsh-pet-note-titleinput');
  titleInput.type = 'text';
  titleInput.placeholder = '未命名笔记';
  titleInput.maxLength = 160;
  titleInput.setAttribute('aria-label', '笔记标题');
  const metaRow = element('div', 'dsh-pet-note-metarow');
  const categoryWrap = element('label', 'dsh-pet-note-mini');
  categoryWrap.append(element('span', 'dsh-pet-note-mini-label', '分类'));
  const categoryInput = element('input', 'dsh-pet-note-input');
  categoryInput.type = 'text';
  categoryInput.placeholder = '未分类';
  categoryInput.maxLength = 40;
  categoryInput.setAttribute('aria-label', '笔记分类');
  categoryWrap.append(categoryInput);
  const todoButton = button('dsh-pet-note-linkbtn', '不关联待办', '关联待办');
  metaRow.append(categoryWrap, todoButton);

  const textarea = element('textarea', 'dsh-pet-note-textarea');
  textarea.placeholder = '写点什么…支持 Markdown';
  textarea.setAttribute('aria-label', '笔记正文');
  textarea.hidden = true;
  const preview = element('div', 'dsh-pet-note-preview');
  preview.hidden = true;
  bodyBox.append(titleInput, metaRow, textarea, preview);

  const tools = element('div', 'dsh-pet-note-tools');
  for (const item of MARKDOWN_BUTTONS) {
    const tool = button('dsh-pet-note-tool', item.label, item.label);
    tool.dataset.action = item.action;
    tools.append(tool);
  }
  const chars = element('span', 'dsh-pet-note-chars', '');
  tools.append(chars);
  tools.hidden = true;

  detailView.append(detailHead, bodyBox, tools);

  const error = element('div', 'dsh-pet-note-error');
  error.hidden = true;

  const foot = element('div', 'dsh-pet-note-foot');
  const footText = element('span', 'dsh-pet-note-foot-text', '');
  foot.append(footText);

  const menu = element('div', 'dsh-pet-note-menu');
  menu.hidden = true;

  root.append(head, listView, detailView, error, foot, menu);

  return {
    root,
    headTitle,
    count,
    closeButton,
    listTodoButton,
    detailTodoButton,
    listView,
    search,
    filterButton,
    newButton,
    list,
    chipRow,
    chipText,
    chipClear,
    empty,
    emptyTitle,
    emptyHint,
    detailView,
    backButton,
    pinButton,
    archiveButton,
    deleteButton,
    editToggle,
    titleInput,
    categoryInput,
    todoButton,
    bodyBox,
    textarea,
    preview,
    tools,
    chars,
    error,
    foot,
    footText,
    menu,
  };
}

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

/**
 * 画清单（或空态）。
 *
 * @param parts - 面板元素。
 * @param notes - 全量清单（未筛选）。
 * @param query - 当前查询条件。
 * @param handlers - 条目回调。
 * @param now - 当前时刻，用于相对时间。
 * @param todoTitles - 待办 id → 标题，用于行内显示「关联『xxx』」。
 */
export function renderNoteList(
  parts: NotePanelParts,
  notes: readonly NoteItem[],
  query: NoteListQuery,
  handlers: NoteListHandlers,
  now: number,
  todoTitles: ReadonlyMap<string, string>,
): void {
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
    const text = EMPTY_TEXT[emptyKind] ?? EMPTY_TEXT['no-notes']!;
    parts.emptyTitle.textContent = text.title;
    parts.emptyHint.textContent = text.hint;
    parts.empty.hidden = false;
    parts.list.hidden = true;
    return;
  }

  parts.empty.hidden = true;
  parts.list.hidden = false;
  for (const note of visible) {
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
    parts.list.append(row);
  }
}

/**
 * 画详情屏。
 *
 * @param parts - 面板元素。
 * @param note - 当前笔记。
 * @param editing - true = 编辑态（title 与正文可改，工具条可见）。
 * @param todoTitle - 关联待办的标题；undefined 表示未关联或找不到。
 * @param handlers - 详情屏回调。
 */
export function renderNoteDetail(
  parts: NotePanelParts,
  note: NoteItem,
  editing: boolean,
  todoTitle: string | undefined,
  handlers: NoteDetailHandlers,
): void {
  parts.titleInput.value = note.title;
  parts.titleInput.readOnly = !editing;
  parts.categoryInput.value = note.category ?? '';
  parts.categoryInput.readOnly = !editing;
  parts.chars.textContent = `${charCount(note.body)} 字`;
  parts.todoButton.textContent = todoTitle === undefined ? '不关联待办' : `关联「${todoTitle}」`;
  parts.todoButton.classList.toggle('is-on', todoTitle !== undefined);

  parts.pinButton.classList.toggle('is-on', note.isPinned);
  parts.pinButton.setAttribute('aria-pressed', String(note.isPinned));
  parts.pinButton.title = note.isPinned ? '取消置顶' : '置顶';
  parts.archiveButton.classList.toggle('is-on', note.isArchived);
  parts.archiveButton.setAttribute('aria-pressed', String(note.isArchived));
  parts.archiveButton.title = note.isArchived ? '取消归档' : '归档';
  parts.editToggle.textContent = '';
  parts.editToggle.appendChild(createNoteIcon(editing ? 'preview' : 'edit'));
  parts.editToggle.setAttribute('aria-label', editing ? '预览' : '编辑');
  parts.editToggle.title = editing ? '预览' : '编辑';

  parts.textarea.hidden = !editing;
  parts.preview.hidden = editing;
  parts.tools.hidden = !editing;
  if (editing) {
    parts.textarea.value = note.body;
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
    node.title = '删除';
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
    node.title = '再点一次删除';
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

/**
 * 在锚点下方打开自绘菜单。
 *
 * 用绝对定位而不是原生 select：原生控件在桌面端会被渲染成系统深色控件，与面板视觉完全不搭。
 *
 * @param parts - 面板元素。
 * @param anchor - 贴着哪个元素展开。
 * @param entries - 菜单项。
 */
export function openNoteMenu(parts: NotePanelParts, anchor: HTMLElement, entries: readonly NoteMenuEntry[]): void {
  const menu = parts.menu;
  menu.textContent = '';
  for (const entry of entries) {
    if (entry.separator === true) {
      menu.append(element('div', 'dsh-pet-note-menu-sep'));
      continue;
    }
    const item = button('dsh-pet-note-menu-item' + (entry.active === true ? ' is-on' : ''), entry.label, entry.label);
    if (entry.danger === true) item.style.color = '#c0392b';
    item.onclick = () => {
      closeNoteMenu(parts);
      entry.onPick();
    };
    menu.append(item);
  }
  menu.hidden = false;
  // 贴锚点左缘、下方 4px；菜单高度有限，超出面板会被面板的 overflow 裁掉，所以夹一下。
  const host = parts.root.getBoundingClientRect();
  const box = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(4, box.left - host.left)}px`;
  menu.style.top = `${box.bottom - host.top + 4}px`;
}

/**
 * 关掉菜单。
 *
 * @param parts - 面板元素。
 */
export function closeNoteMenu(parts: NotePanelParts): void {
  parts.menu.hidden = true;
  parts.menu.textContent = '';
}
