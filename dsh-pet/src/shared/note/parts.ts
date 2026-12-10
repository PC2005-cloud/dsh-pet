/**
 * 笔记面板的骨架：一次性建好全部元素，交给面板逻辑持有引用。
 *
 * 只建节点、不填内容、不绑数据：内容由 ./render 按当前状态重画，点谁做什么由 ./panel 绑定。
 * 两屏（列表 / 详情）共用同一个根，靠 `is-on` 切换；元素顺序就是 DOM 顺序，不在这里排序。
 * @module dsh-pet/src/shared/note/parts
 */
import { createNoteIcon, type NoteIconName } from './icons.ts';
import { element } from './dom.ts';
import { MARKDOWN_BUTTONS } from './toolbar.ts';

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
  /** 头部右侧的「打开待办面板」按钮。放在根头部而不是详情屏头部：根头部两屏都在，
   *  详情屏再放一颗就成了并排两颗一模一样的按钮。与详情屏那颗「关联待办」的 todoButton 不是一件事。 */
  jumpTodoButton: HTMLButtonElement;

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
  /** 自绘悬浮提示：替代系统 title，随按钮显示在面板内。 */
  tip: HTMLDivElement;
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
 * 悬浮文字走 `data-tip` + 面板自绘气泡，不用 `title`：系统提示由 OS 绘制、样式不受控，
 * 还会盖住面板上边缘。
 *
 * @param className - 额外 class（如危险态）。
 * @param icon - 图标语义名。
 * @param label - 无障碍名，同时作为悬浮文字。
 */
function iconButton(className: string, icon: NoteIconName, label: string): HTMLButtonElement {
  const node = element('button', 'dsh-pet-note-iconbtn' + (className === '' ? '' : ' ' + className), '');
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.dataset.tip = label;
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
  const jumpTodoButton = iconButton('', 'todo', '打开待办面板');
  head.append(headTitle, count, jumpTodoButton, closeButton);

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
  const pinButton = iconButton('', 'pin', '置顶');
  const archiveButton = iconButton('', 'archive', '归档');
  const deleteButton = iconButton('dsh-pet-note-danger', 'trash', '删除');
  const editToggle = iconButton('', 'edit', '编辑');
  detailHead.append(backButton, pinButton, archiveButton, deleteButton, editToggle);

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
  // 标题、分类、关联待办同处一行：面板窄，省下一行能多露一行正文。
  // 标题是弹性项（flex:1 + min-width:0），分类与按钮按内容取宽，窄面板下优先压标题。
  metaRow.append(titleInput, categoryWrap, todoButton);

  const textarea = element('textarea', 'dsh-pet-note-textarea');
  textarea.placeholder = '写点什么…支持 Markdown';
  textarea.setAttribute('aria-label', '笔记正文');
  textarea.hidden = true;
  const preview = element('div', 'dsh-pet-note-preview');
  preview.hidden = true;
  bodyBox.append(metaRow, textarea, preview);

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

  // 悬浮提示与菜单同级、都挂在根上：面板 overflow:hidden，挂在外面会被裁。
  const tip = element('div', 'dsh-pet-note-tip');
  tip.hidden = true;
  tip.setAttribute('role', 'tooltip');

  root.append(head, listView, detailView, error, foot, menu, tip);

  return {
    root,
    headTitle,
    count,
    closeButton,
    jumpTodoButton,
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
    tip,
  };
}
