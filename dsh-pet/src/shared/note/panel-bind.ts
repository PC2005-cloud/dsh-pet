/**
 * 笔记面板的事件绑定：搜索、筛选、新建、关闭、输入落盘、点外收起与 Esc 逐级返回。
 *
 * 只挂监听并把事件翻译成对外动作；命中判定（点宠物本体不收起）由调用方给的回调决定。
 * 返回一个解绑函数，面板卸载时必须调用：文档级监听不随节点移除而消失。
 * @module dsh-pet/src/shared/note/panel-bind
 */
import { closeNoteMenu, hideNoteTip, isNoteMenuAnchor, showNoteTip, syncNoteTextareaHeight } from './render.ts';
import { categoryOrNullOf, type NotePanelContext } from './panel-context.ts';
import type { NoteData } from './panel-data.ts';
import type { NoteSaver } from './panel-save.ts';
import type { NoteViews } from './panel-views.ts';

/** 面板外壳交给绑定层的两个出口。 */
export interface PanelBindHandlers {
  /** 关闭面板（点 ✕、点面板外、Esc 到顶）。 */
  onClose: () => void;
  /** 切到待办面板；参数是当前笔记关联的待办 id（未关联时为空串）。 */
  onOpenTodo: (todoId: string) => void;
}

/**
 * 挂上全部监听。
 *
 * @param ctx - 共享上下文（含根节点与骨架）。
 * @param views - 渲染层：搜索与筛选改完条件后由它重画。
 * @param saver - 保存器：输入与失焦落到它身上。
 * @param data - 动作层：新建走它。
 * @param handlers - 关闭与跳转待办两个出口，以及「这一下算点在里面吗」的判定。
 * @returns 解绑函数；调用后不再有任何监听留在文档上。
 */
export function bindPanelEvents(
  ctx: NotePanelContext,
  views: NoteViews,
  saver: NoteSaver,
  data: NoteData,
  handlers: PanelBindHandlers & {
    /** 这一下落点是否该让面板留着（点宠物本体不收起）；缺省一律算点在外面。 */
    keepOpenOn?: (target: EventTarget | null) => boolean;
  },
): () => void {
  const { parts } = ctx;
  const keepOpenOn = handlers.keepOpenOn;

  const onSearchInput = (): void => {
    ctx.query = { ...ctx.query, query: parts.search.value };
    views.paintList();
  };
  const onFilterClick = (): void => views.openFilterMenu();
  const onNewClick = (): void => void data.createAndEdit();
  const onCloseClick = (): void => handlers.onClose();
  // 从详情跳时带上当前笔记关联的待办 id（桌面端目前不按它定位，
  // 但将来要「跳到具体那条待办」时这里已经把信息递过去了）。未关联给空串。
  const onJumpTodoClick = (): void =>
    handlers.onOpenTodo(ctx.notes.find((note) => note.id === ctx.selectedId)?.todoId ?? '');

  const onChipClear = (): void => {
    ctx.query = { ...ctx.query, todoId: null };
    views.paintList();
  };

  const onTitleInput = (): void => {
    ctx.draft.title = parts.titleInput.value;
    saver.schedule({ title: ctx.draft.title });
  };
  const onCategoryInput = (): void => {
    ctx.draft.category = parts.categoryInput.value;
    saver.schedule({ category: categoryOrNullOf(ctx.draft) });
  };
  const onBodyInput = (): void => {
    ctx.draft.body = parts.textarea.value;
    parts.chars.textContent = `${Array.from(ctx.draft.body).length} 字`;
    // 框按内容长高，滚动只由正文容器负责（两态共用一个滚动区）。
    syncNoteTextareaHeight(parts.textarea);
    saver.schedule({ body: ctx.draft.body });
  };
  const onBlur = (): void => void saver.flush();

  // 悬浮提示：跟着指针与焦点走，文字取按钮上的 data-tip（系统 title 由 OS 绘制、样式不受控）。
  let tipAnchor: HTMLElement | null = null;
  const anchorOfTip = (target: EventTarget | null): HTMLElement | null =>
    (target as HTMLElement | null)?.closest?.('[data-tip]') ?? null;
  const showTipFor = (target: EventTarget | null): void => {
    const next = anchorOfTip(target);
    if (next === null || next === tipAnchor) return;
    tipAnchor = next;
    showNoteTip(parts, next);
  };
  const hideTip = (): void => {
    if (tipAnchor === null) return;
    tipAnchor = null;
    hideNoteTip(parts);
  };
  const onPointerOver = (event: PointerEvent): void => showTipFor(event.target);
  const onPointerOut = (event: PointerEvent): void => {
    // 只在真正离开这颗按钮时收起：指针在按钮内部移动（图标 → 内边距）也会触发 pointerout。
    if (anchorOfTip(event.target) === tipAnchor) hideTip();
  };
  const onFocusIn = (event: FocusEvent): void => showTipFor(event.target);
  const onFocusOut = (): void => hideTip();

  // 点面板外面收起：用 mousedown + 捕获阶段，与待办面板同一套理由（拖拽时 pointerdown 会先截走事件）。
  const onDocMouseDown = (event: MouseEvent): void => {
    if (ctx.disposed) return;
    const target = event.target as Node | null;
    if (target !== null && parts.root.contains(target)) {
      // 面板内部：菜单开着时，点菜单项交给它自己的 click、点锚点按钮交给它的开关语义，
      // 其余任何位置都收起菜单。少了这一条，面板里怎么点菜单都关不掉。
      const onItem = target !== null && parts.menu.contains(target);
      if (!parts.menu.hidden && !onItem && !isNoteMenuAnchor(parts, target)) closeNoteMenu(parts);
      return;
    }
    if (keepOpenOn?.(event.target) === true) return;
    // 菜单开着时，点菜单外但仍在面板内的部分只关菜单，不收起面板。
    if (!parts.menu.hidden) {
      closeNoteMenu(parts);
      return;
    }
    handlers.onClose();
  };

  // Esc 逐级返回：先关菜单 → 再退详情 → 再收起面板。输入框里的 Esc 不拦（交给输入法/浏览器）。
  const onKeyDown = (event: KeyboardEvent): void => {
    if (ctx.disposed || event.key !== 'Escape') return;
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (!parts.menu.hidden) {
      closeNoteMenu(parts);
      return;
    }
    if (ctx.selectedId !== null) {
      void views.backToList();
      return;
    }
    handlers.onClose();
  };

  parts.search.addEventListener('input', onSearchInput);
  parts.filterButton.addEventListener('click', onFilterClick);
  parts.newButton.addEventListener('click', onNewClick);
  parts.closeButton.addEventListener('click', onCloseClick);
  parts.jumpTodoButton.addEventListener('click', onJumpTodoClick);
  parts.chipClear.addEventListener('click', onChipClear);
  parts.titleInput.addEventListener('input', onTitleInput);
  parts.categoryInput.addEventListener('input', onCategoryInput);
  parts.textarea.addEventListener('input', onBodyInput);
  for (const node of [parts.titleInput, parts.categoryInput, parts.textarea]) {
    node.addEventListener('blur', onBlur);
  }
  parts.root.addEventListener('pointerover', onPointerOver);
  parts.root.addEventListener('pointerout', onPointerOut);
  parts.root.addEventListener('focusin', onFocusIn);
  parts.root.addEventListener('focusout', onFocusOut);
  // 按下按钮时立刻收掉提示：提示悬在按钮旁边，按下去后会挡视线。
  parts.root.addEventListener('pointerdown', hideTip);
  document.addEventListener('mousedown', onDocMouseDown, true);
  document.addEventListener('keydown', onKeyDown, true);

  return () => {
    parts.search.removeEventListener('input', onSearchInput);
    parts.filterButton.removeEventListener('click', onFilterClick);
    parts.newButton.removeEventListener('click', onNewClick);
    parts.closeButton.removeEventListener('click', onCloseClick);
    parts.jumpTodoButton.removeEventListener('click', onJumpTodoClick);
    parts.chipClear.removeEventListener('click', onChipClear);
    parts.titleInput.removeEventListener('input', onTitleInput);
    parts.categoryInput.removeEventListener('input', onCategoryInput);
    parts.textarea.removeEventListener('input', onBodyInput);
    for (const node of [parts.titleInput, parts.categoryInput, parts.textarea]) {
      node.removeEventListener('blur', onBlur);
    }
    parts.root.removeEventListener('pointerover', onPointerOver);
    parts.root.removeEventListener('pointerout', onPointerOut);
    parts.root.removeEventListener('focusin', onFocusIn);
    parts.root.removeEventListener('focusout', onFocusOut);
    parts.root.removeEventListener('pointerdown', hideTip);
    document.removeEventListener('mousedown', onDocMouseDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
  };
}
