/**
 * 笔记面板的渲染与两屏切换：取数后重画、打开某篇、回列表、编辑态、工具条与两个菜单。
 *
 * 只认上下文与保存器：取数只有 reload 一处，绑定全在 ./panel-bind，本模块不挂任何监听。
 * 状态写入集中在 openDetail / backToList / toggleEdit / openNotesForTodo，别处只读 ctx。
 * @module dsh-pet/src/shared/note/panel-views
 */
import { loadNotes, patchNote } from './api.ts';
import { isFiltering } from './format.ts';
import { categoryOrNullOf, todoTitleOf, todoTitlesOf, type NotePanelContext } from './panel-context.ts';
import { filterEntriesOf, todoLinkEntriesOf } from './panel-menu.ts';
import {
  closeNoteMenu,
  openNoteMenu,
  renderNoteDetail,
  renderNoteList,
  setNoteError,
  showNoteView,
  syncNoteTextareaHeight,
} from './render.ts';
import { applyMarkdownAction, type MarkdownAction } from './toolbar.ts';
import { loadTodos } from '../todo/api.ts';
import type { NoteSaver } from './panel-save.ts';

/** 渲染层对外的面。 */
export interface NoteViews {
  /** 重画列表屏（含计数与筛选按钮的状态）。 */
  paintList(): void;
  /** 重画详情屏；选中项已消失时退回列表。 */
  paintDetail(): void;
  /** 切屏（只动 `is-on`，不改选中项）。 */
  showView(view: 'list' | 'detail'): void;
  /** 打开某一篇；`edit` 为真时直接进编辑态（新建后走这条）。 */
  openDetail(noteId: string, edit: boolean): void;
  /** 回列表：先落盘未提交的改动。 */
  backToList(): Promise<void>;
  /** 切阅读 / 编辑：进阅读态前必须先落盘。 */
  toggleEdit(): Promise<void>;
  /** 工具条动作：纯文本变换后写回 textarea 与草稿。 */
  runToolbar(action: MarkdownAction): void;
  /** 重新拉两份清单并重画。 */
  reload(): Promise<void>;
  /** 按待办筛选：一篇就直达，多篇进筛选列表。 */
  openNotesForTodo(todoId: string): void;
  /** 打开某一篇（清单未就绪时先取一次）。 */
  showNote(noteId: string): void;
  /** 打开筛选项菜单。 */
  openFilterMenu(): void;
  /** 打开关联待办菜单。 */
  openTodoMenu(): void;
  /** 建立 / 解除与待办的关联。 */
  setTodoLink(todoId: string | null): void;
  /** 首次挂载：先摆「加载中…」，再取数。 */
  bootstrap(): void;
}

/**
 * 造渲染层。
 *
 * @param ctx - 共享上下文。
 * @param saver - 自动保存器：回列表与切预览前都要先 flush。
 * @returns 渲染、两屏切换与两个菜单的全部入口。
 */
export function createNoteViews(ctx: NotePanelContext, saver: NoteSaver): NoteViews {
  const { parts } = ctx;

  /** 当前选中的笔记（未筛选中查找，避免被筛选挡住后详情变空）。 */
  const selectedNote = () => ctx.notes.find((note) => note.id === ctx.selectedId);

  const showView = (view: 'list' | 'detail'): void => showNoteView(parts, view);

  const paintList = (): void => {
    renderNoteList({
      parts,
      notes: ctx.notes,
      query: ctx.query,
      handlers: { onOpen: (note) => openDetail(note.id, false) },
      now: Date.now(),
      todoTitles: todoTitlesOf(ctx),
    });
    parts.filterButton.textContent = ctx.query.archived ? '已归档' : (ctx.query.category ?? '全部');
    parts.filterButton.classList.toggle('is-on', isFiltering(ctx.query));
    // 计数归 renderNoteList 管：这里再写一次会把它刚算好的「N 篇」覆盖成空字符串。
  };

  const paintDetail = (): void => {
    const note = selectedNote();
    if (note === undefined) {
      showView('list');
      ctx.selectedId = null;
      paintList();
      return;
    }
    renderNoteDetail({
      parts,
      note: { ...note, title: ctx.draft.title, body: ctx.draft.body, category: categoryOrNullOf(ctx.draft) },
      editing: ctx.editing,
      todoTitle: todoTitleOf(ctx, note.todoId),
      handlers: {
        onBack: () => void backToList(),
        onTogglePin: (next) => void ctx.actions?.mutate(() => patchNote(note.id, { isPinned: next }, ctx.notesUrl)),
        onToggleArchive: (next) =>
          void ctx.actions?.mutate(() => patchNote(note.id, { isArchived: next }, ctx.notesUrl)),
        onDelete: () => void ctx.actions?.removeSelected(),
        onToggleEdit: () => void toggleEdit(),
        onToolbar: (action) => runToolbar(action),
        onPickTodo: () => openTodoMenu(),
      },
    });
  };

  const openDetail = (noteId: string, edit: boolean): void => {
    const note = ctx.notes.find((item) => item.id === noteId);
    if (note === undefined) return;
    ctx.selectedId = noteId;
    ctx.draft = { title: note.title, body: note.body, category: note.category ?? '' };
    ctx.editing = edit;
    showView('detail');
    paintDetail();
    if (edit) {
      parts.titleInput.focus();
      parts.titleInput.select();
    }
  };

  const backToList = async (): Promise<void> => {
    await saver.flush();
    closeNoteMenu(parts);
    ctx.selectedId = null;
    ctx.editing = false;
    showView('list');
    await reload();
  };

  const toggleEdit = async (): Promise<void> => {
    if (!ctx.editing) {
      // 记下阅读态滚到哪一屏：进编辑态时 renderNoteDetail 会重设 value，光标被移到末尾，
      // 随后的 focus() 会把末尾滚进视口——不还回去的话，一进编辑就沉到最下面。
      const keepScrollTop = parts.bodyBox.scrollTop;
      ctx.editing = true;
      paintDetail();
      parts.textarea.focus();
      parts.bodyBox.scrollTop = keepScrollTop;
      return;
    }
    await saver.flush();
    ctx.editing = false;
    paintDetail();
  };

  const runToolbar = (action: MarkdownAction): void => {
    const box = parts.textarea;
    const result = applyMarkdownAction(action, {
      text: box.value,
      start: box.selectionStart,
      end: box.selectionEnd,
    });
    box.value = result.text;
    syncNoteTextareaHeight(box);
    ctx.draft.body = result.text;
    parts.chars.textContent = `${Array.from(result.text).length} 字`;
    // 变换后浏览器会重排，等一帧再恢复选区，否则在某些引擎上会被重置到末尾。
    requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(result.start, result.end);
    });
    saver.schedule({ body: result.text });
  };

  const reload = async (): Promise<void> => {
    const [notesResult, todosResult] = await Promise.all([loadNotes(ctx.notesUrl), loadTodos(ctx.todosUrl)]);
    if (ctx.disposed) return;
    if (!notesResult.ok) {
      setNoteError(parts, notesResult.message);
      parts.emptyTitle.textContent = '笔记加载失败，关掉面板再开一次试试';
      parts.emptyHint.textContent = '';
      parts.empty.hidden = false;
      return;
    }
    ctx.notes = notesResult.value;
    // 待办取不到只影响「关联待办」的展示，不该让整个笔记面板报错。
    ctx.todos = todosResult.ok ? todosResult.value : [];
    ctx.loaded = true;
    setNoteError(parts, null);
    paintList();
  };

  const openFilterMenu = (): void => {
    openNoteMenu(
      parts,
      parts.filterButton,
      filterEntriesOf(ctx.notes, ctx.query, (next) => {
        ctx.query = next;
        paintList();
      }),
    );
  };

  const openTodoMenu = (): void => {
    const current = ctx.notes.find((note) => note.id === ctx.selectedId)?.todoId ?? null;
    openNoteMenu(parts, parts.todoButton, todoLinkEntriesOf(ctx.todos, current, setTodoLink));
  };

  const setTodoLink = (todoId: string | null): void => {
    const id = ctx.selectedId;
    if (id === null) return;
    void ctx.actions?.mutate(() => patchNote(id, { todoId }, ctx.notesUrl));
  };

  const openNotesForTodo = (todoId: string): void => {
    /** 清单已就绪时的实际动作：一篇直达，多篇（或零篇）进筛选列表。 */
    const open = (): void => {
      // 按展示顺序取：列表怎么排，这里就怎么挑「那唯一一篇」。
      const linked = ctx.notes.filter((note) => note.todoId === todoId).sort((a, b) => b.updatedAt - a.updatedAt);
      if (linked.length === 1) {
        openDetail(linked[0]!.id, false);
        return;
      }
      // 零篇也进筛选列表：用户能据此判断「这条待办确实没笔记」，而不是停在原地什么都不发生。
      ctx.query = { ...ctx.query, todoId, archived: false };
      ctx.selectedId = null;
      ctx.editing = false;
      showView('list');
      paintList();
    };
    if (ctx.loaded) {
      open();
      return;
    }
    // 第一次从待办跳过来时清单常常还没到：取一次再试。
    void reload().then(() => {
      if (!ctx.disposed) open();
    });
  };

  const showNote = (noteId: string): void => {
    const open = (): boolean => {
      if (!ctx.notes.some((note) => note.id === noteId)) return false;
      openDetail(noteId, false);
      return true;
    };
    if (open()) return;
    void reload().then(() => {
      if (!ctx.disposed) open();
    });
  };

  const bootstrap = (): void => {
    parts.emptyTitle.textContent = '加载中…';
    parts.emptyHint.textContent = '';
    parts.empty.hidden = false;
    parts.list.hidden = true;
    void reload();
  };

  return {
    backToList,
    bootstrap,
    openDetail,
    openFilterMenu,
    openNotesForTodo,
    openTodoMenu,
    paintDetail,
    paintList,
    reload,
    runToolbar,
    setTodoLink,
    showNote,
    showView,
    toggleEdit,
  };
}
