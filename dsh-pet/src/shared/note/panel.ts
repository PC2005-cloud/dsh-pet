/**
 * 笔记面板的内容与生命周期：取数、两屏切换、自动保存、置顶/归档/删除、关联待办。
 *
 * 不负责定位与显隐：面板是气泡槽的一个槽位，位置与谁显示都由槽位决定。
 * 依赖 ./api 的 HTTP、./render 的骨架、./format 的筛选与 ./styles 的样式；清理只摘自己的节点与监听。
 *
 * 保存策略是「防抖自动保存 + 串行补丁链」：输入停顿 600ms 提交一次，失焦与切到预览前立即 flush；
 * 所有提交串在一条 promise 链上，否则两个补丁可能乱序到达、互相覆盖。
 * @module dsh-pet/src/shared/note/panel
 */
import { NOTES_PATH, addNote, loadNotes, patchNote, removeNote, type NotePatchInput, type NoteResult } from './api.ts';
import { isFiltering, type NoteListQuery } from './format.ts';
import {
  closeNoteMenu,
  createNoteParts,
  openNoteMenu,
  renderNoteDetail,
  renderNoteList,
  setNoteBusy,
  setNoteError,
  showNoteView,
  type NoteMenuEntry,
} from './render.ts';
import { injectNoteCss, notePanelBoxOf } from './styles.ts';
import { applyMarkdownAction, type MarkdownAction } from './toolbar.ts';
import type { NoteItem } from './types.ts';
import { loadTodos, TODOS_PATH } from '../todo/api.ts';
import type { TodoItem } from '../todo/types.ts';

/** 输入停顿多久后自动保存（ms）。 */
const AUTOSAVE_MS = 600;

/** 面板挂载参数。 */
export interface NotePanelOptions {
  /** 笔记接口基址；桌面端可传绝对地址，缺省走同源前缀。 */
  baseUrl?: string;
  /** 待办接口基址：只用来取标题做展示与「关联待办」菜单。 */
  todosUrl?: string;
  /** 点面板外面时调用；显隐由槽位决定，面板不自己收。 */
  onClose?: () => void;
  /** 这次按下的落点是否该让面板留着；两端各判各的命中层。 */
  keepOpenOn?: (target: EventTarget | null) => boolean;
  /** 点笔记里的「关联待办」时回调：把槽位切回待办面板。 */
  onOpenTodo?: (todoId: string) => void;
  /** 尺寸档位（0.85 = 紧凑 / 1 = 标准 / 1.25 = 宽松）；只改面板宽高，不改字号。 */
  scale?: number;
}

/** 面板句柄。 */
export interface NotePanel {
  /** 面板根元素；调用方负责塞进自己的容器。 */
  el: HTMLElement;
  /** 直接打开某一篇（从待办面板点「📝 N」跳过来时用）。 */
  showNote: (noteId: string) => void;
  /** 打开某条待办名下的笔记：取它的第一篇（待办侧只有篇数，没有具体是哪篇）。 */
  showNotesForTodo: (todoId: string) => void;
  /** 关闭并清理（幂等）。 */
  dispose: () => void;
}

/** 编辑中的草稿：自动保存期间以它为准，避免每次重画覆盖用户正在打的字。 */
interface Draft {
  title: string;
  body: string;
  category: string;
}

/**
 * 建一个笔记面板并开始取数。
 *
 * @param options - 接口基址、关闭回调与跳转回调。
 * @returns 面板根元素、跳转方法与清理函数。
 */
export function createNotePanel(options: NotePanelOptions = {}): NotePanel {
  injectNoteCss();
  const parts = createNoteParts();
  // 档位只写两个几何变量：宽度（--t 的倍数）、内容区高度（em）。一个字号变量都不碰——
  // 面板是用来「一屏多读几行」的，不是用来放大文字的，字号只服从设置里的字号项。
  const box = notePanelBoxOf(options.scale);
  parts.root.style.setProperty('--note-wm', String(box.widthEm));
  parts.root.style.setProperty('--note-ch', String(box.contentEm));
  const notesUrl = options.baseUrl ?? NOTES_PATH;
  const todosUrl = options.todosUrl ?? TODOS_PATH;

  let disposed = false;
  let busy = false;
  let notes: NoteItem[] = [];
  let todos: TodoItem[] = [];
  let query: NoteListQuery = { query: '', category: null, archived: false, todoId: null };
  let selectedId: string | null = null;
  let editing = false;
  let draft: Draft = { title: '', body: '', category: '' };
  /** 待提交的补丁字段；防抖期间不断合并。 */
  let pending: NotePatchInput = {};
  let saveTimer: number | null = null;
  /** 串行补丁链：保证提交按序到达。 */
  let saveChain: Promise<void> = Promise.resolve();

  /** 待办 id → 正文：列表行与详情屏都要用（待办的正文存在 `text`，不是 `title`）。 */
  const todoTitleOf = (id: string | null): string | undefined => {
    if (id === null) return undefined;
    return todos.find((todo) => todo.id === id)?.text;
  };

  /** 当前选中的笔记（未筛选中查找，避免被筛选挡住后详情变空）。 */
  const selectedNote = (): NoteItem | undefined => notes.find((note) => note.id === selectedId);

  /** 重画列表屏。 */
  function paintList(): void {
    renderNoteList(parts, notes, query, { onOpen: (note) => openDetail(note.id, false) }, Date.now(), todoTitles());
    parts.filterButton.textContent = query.archived ? '已归档' : (query.category ?? '全部');
    parts.filterButton.classList.toggle('is-on', isFiltering(query));
    // 计数归 renderNoteList 管：这里再写一次会把它刚算好的「N 篇」覆盖成空字符串。
  }

  /** 待办标题映射。 */
  function todoTitles(): Map<string, string> {
    return new Map(todos.map((todo) => [todo.id, todo.text]));
  }

  /** 重画详情屏。 */
  function paintDetail(): void {
    const note = selectedNote();
    if (note === undefined) {
      showNoteView(parts, 'list');
      selectedId = null;
      paintList();
      return;
    }
    renderNoteDetail(
      parts,
      { ...note, title: draft.title, body: draft.body, category: categoryOrNull() },
      editing,
      todoTitleOf(note.todoId),
      {
        onBack: () => void backToList(),
        onTogglePin: (next) => void mutate(() => patchNote(note.id, { isPinned: next }, notesUrl)),
        onToggleArchive: (next) => void mutate(() => patchNote(note.id, { isArchived: next }, notesUrl)),
        onDelete: () => void removeSelected(),
        onToggleEdit: () => void toggleEdit(),
        onToolbar: (action) => void runToolbar(action),
        onPickTodo: () => openTodoMenu(),
      },
    );
  }

  /** 分类草稿 → 提交值：空白一律当「未分类」。 */
  function categoryOrNull(): string | null {
    const value = draft.category.trim();
    return value === '' ? null : value;
  }

  /** 打开某一篇；`edit` 为真时直接进编辑态（新建后走这条）。 */
  function openDetail(noteId: string, edit: boolean): void {
    const note = notes.find((item) => item.id === noteId);
    if (note === undefined) return;
    selectedId = noteId;
    draft = { title: note.title, body: note.body, category: note.category ?? '' };
    editing = edit;
    pending = {};
    showNoteView(parts, 'detail');
    paintDetail();
    if (edit) {
      parts.titleInput.focus();
      parts.titleInput.select();
    }
  }

  /** 回列表：先落盘未提交的改动。 */
  async function backToList(): Promise<void> {
    await flushSave();
    closeNoteMenu(parts);
    selectedId = null;
    editing = false;
    showNoteView(parts, 'list');
    await reload();
  }

  /** 切阅读 / 编辑：进阅读态前必须先落盘，否则预览看到的是旧内容。 */
  async function toggleEdit(): Promise<void> {
    if (!editing) {
      editing = true;
      paintDetail();
      parts.textarea.focus();
      return;
    }
    await flushSave();
    editing = false;
    paintDetail();
  }

  /** 工具条：纯文本变换后写回 textarea 与草稿。 */
  function runToolbar(action: MarkdownAction): void {
    const box = parts.textarea;
    const result = applyMarkdownAction(action, {
      text: box.value,
      start: box.selectionStart,
      end: box.selectionEnd,
    });
    box.value = result.text;
    draft.body = result.text;
    parts.chars.textContent = `${Array.from(result.text).length} 字`;
    // 变换后浏览器会重排，等一帧再恢复选区，否则在某些引擎上会被重置到末尾。
    requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(result.start, result.end);
    });
    scheduleSave({ body: result.text });
  }

  /** 合并补丁并重置防抖计时。 */
  function scheduleSave(patch: NotePatchInput): void {
    pending = { ...pending, ...patch };
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      void commitPending();
    }, AUTOSAVE_MS);
  }

  /** 立即提交待提交的补丁（失焦、切换视图、关闭前调用）。 */
  async function flushSave(): Promise<void> {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    await commitPending();
  }

  /** 把 pending 提交掉；串在链上，保证顺序。 */
  function commitPending(): Promise<void> {
    if (selectedId === null || Object.keys(pending).length === 0) return Promise.resolve();
    const id = selectedId;
    const patch = pending;
    pending = {};
    saveChain = saveChain.then(async () => {
      if (disposed) return;
      const result = await patchNote(id, patch, notesUrl);
      if (disposed) return;
      if (!result.ok) {
        setNoteError(parts, result.message);
        return;
      }
      // 用服务端返回的那篇覆盖内存里的同一条：updatedAt 与归一后的字段都以服务端为准。
      notes = notes.map((item) => (item.id === result.value.id ? result.value : item));
      setNoteError(parts, null);
      if (!editing) paintDetail();
      paintList();
    });
    return saveChain;
  }

  /** 直接改某字段（置顶 / 归档 / 关联 / 删除后刷新用）：不发防抖，立即提交。 */
  async function mutate(task: () => Promise<NoteResult<unknown>>): Promise<void> {
    if (disposed || busy) return;
    // 先把还在防抖里的输入落盘：下面 reload 会用服务端返回覆盖草稿，
    // 不先 flush 的话「正在打字时点置顶」会把没保存的正文一起冲掉。
    await flushSave();
    if (disposed) return;
    busy = true;
    setNoteBusy(parts, true);
    setNoteError(parts, null);
    const result = await task();
    busy = false;
    if (disposed) return;
    setNoteBusy(parts, false);
    if (!result.ok) {
      setNoteError(parts, result.message);
      return;
    }
    await reload();
    if (selectedId !== null) {
      const note = selectedNote();
      if (note !== undefined) {
        draft = { title: note.title, body: note.body, category: note.category ?? '' };
        paintDetail();
      }
    }
  }

  /** 删除当前选中：删完回列表。 */
  async function removeSelected(): Promise<void> {
    const id = selectedId;
    if (id === null) return;
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    pending = {};
    await mutate(async () => {
      const result = await removeNote(id, notesUrl);
      if (result.ok) {
        selectedId = null;
        editing = false;
        showNoteView(parts, 'list');
      }
      return result;
    });
    paintList();
  }

  /** 重新拉两份清单：笔记给正文，待办只为了标题与关联菜单。 */
  async function reload(): Promise<void> {
    const [notesResult, todosResult] = await Promise.all([loadNotes(notesUrl), loadTodos(todosUrl)]);
    if (disposed) return;
    if (!notesResult.ok) {
      setNoteError(parts, notesResult.message);
      parts.emptyTitle.textContent = '笔记加载失败，关掉面板再开一次试试';
      parts.emptyHint.textContent = '';
      parts.empty.hidden = false;
      return;
    }
    notes = notesResult.value;
    // 待办取不到只影响「关联待办」的展示，不该让整个笔记面板报错。
    todos = todosResult.ok ? todosResult.value : [];
    setNoteError(parts, null);
    paintList();
  }

  /** 筛选菜单：分类 + 已归档，互斥。 */
  function openFilterMenu(): void {
    const categories = [...new Set(notes.map((note) => note.category).filter((c): c is string => c !== null))].sort(
      (a, b) => (a < b ? -1 : a > b ? 1 : 0),
    );
    const archivedCount = notes.filter((note) => note.isArchived).length;
    const entries: NoteMenuEntry[] = [
      {
        label: '全部',
        active: !query.archived && query.category === null,
        onPick: () => {
          query = { ...query, category: null, archived: false };
          paintList();
        },
      },
    ];
    for (const category of categories) {
      entries.push({
        label: category,
        active: !query.archived && query.category === category,
        onPick: () => {
          query = { ...query, category, archived: false };
          paintList();
        },
      });
    }
    if (archivedCount > 0) {
      entries.push({ label: '', separator: true, onPick: () => {} });
      entries.push({
        label: `已归档（${archivedCount}）`,
        active: query.archived,
        onPick: () => {
          query = { ...query, category: null, archived: true };
          paintList();
        },
      });
    }
    openNoteMenu(parts, parts.filterButton, entries);
  }

  /** 关联待办菜单：只列未完成的待办 + 已关联的那条。 */
  function openTodoMenu(): void {
    const current = selectedNote()?.todoId ?? null;
    const entries: NoteMenuEntry[] = [
      {
        label: '不关联',
        active: current === null,
        onPick: () => void setTodoLink(null),
      },
    ];
    for (const todo of todos) {
      if (todo.done && todo.id !== current) continue;
      entries.push({
        label: todo.done ? `✓ ${todo.text}` : todo.text,
        active: todo.id === current,
        onPick: () => void setTodoLink(todo.id),
      });
    }
    openNoteMenu(parts, parts.todoButton, entries);
  }

  /** 建立 / 解除关联。 */
  async function setTodoLink(todoId: string | null): Promise<void> {
    if (selectedId === null) return;
    await mutate(() => patchNote(selectedId!, { todoId }, notesUrl));
  }

  /** 新建一篇并直接进编辑态。 */
  async function createAndEdit(): Promise<void> {
    if (busy) return;
    busy = true;
    setNoteBusy(parts, true);
    setNoteError(parts, null);
    const result = await addNote(query.todoId === null ? {} : { todoId: query.todoId }, notesUrl);
    busy = false;
    if (disposed) return;
    setNoteBusy(parts, false);
    if (!result.ok) {
      setNoteError(parts, result.message);
      return;
    }
    notes = [result.value, ...notes];
    // 新建的笔记一定是未归档的：如果正停在归档视图，先切回来，否则用户看不到刚建的那篇。
    if (query.archived) query = { ...query, archived: false };
    openDetail(result.value.id, true);
  }

  // ── 输入绑定 ──
  parts.search.addEventListener('input', () => {
    query = { ...query, query: parts.search.value };
    paintList();
  });
  parts.filterButton.addEventListener('click', () => openFilterMenu());
  parts.newButton.addEventListener('click', () => void createAndEdit());
  parts.closeButton.addEventListener('click', () => options.onClose?.());

  // 根头部右侧的「打开待办面板」：两屏都在，所以只绑一次。
  // 从详情跳时带上当前笔记关联的待办 id（桌面端目前不按它定位，
  // 但将来要「跳到具体那条待办」时这里已经把信息递过去了）。
  parts.jumpTodoButton.addEventListener('click', () => options.onOpenTodo?.(selectedNote()?.todoId ?? ''));
  // 清除「来自待办」筛选：回到全部笔记。清掉后仍停在列表，用户能立刻看到全集。
  parts.chipClear.addEventListener('click', () => {
    query = { ...query, todoId: null };
    paintList();
  });

  parts.titleInput.addEventListener('input', () => {
    draft.title = parts.titleInput.value;
    scheduleSave({ title: draft.title });
  });
  parts.categoryInput.addEventListener('input', () => {
    draft.category = parts.categoryInput.value;
    scheduleSave({ category: categoryOrNull() });
  });
  parts.textarea.addEventListener('input', () => {
    draft.body = parts.textarea.value;
    parts.chars.textContent = `${Array.from(draft.body).length} 字`;
    scheduleSave({ body: draft.body });
  });
  for (const node of [parts.titleInput, parts.categoryInput, parts.textarea]) {
    node.addEventListener('blur', () => void flushSave());
  }

  // 点面板外面收起：用 mousedown + 捕获阶段，与待办面板同一套理由（拖拽时 pointerdown 会先截走事件）。
  const onDocMouseDown = (event: MouseEvent): void => {
    if (disposed) return;
    const target = event.target as Node | null;
    if (target !== null && parts.root.contains(target)) return;
    if (options.keepOpenOn?.(event.target) === true) return;
    // 菜单开着时，点菜单外但仍在面板内的部分只关菜单，不收起面板。
    if (!parts.menu.hidden) {
      closeNoteMenu(parts);
      return;
    }
    options.onClose?.();
  };
  document.addEventListener('mousedown', onDocMouseDown, true);

  // Esc 逐级返回：先关菜单 → 再退详情 → 再收起面板。输入框里的 Esc 不拦（交给输入法/浏览器）。
  const onKeyDown = (event: KeyboardEvent): void => {
    if (disposed || event.key !== 'Escape') return;
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (!parts.menu.hidden) {
      closeNoteMenu(parts);
      return;
    }
    if (selectedId !== null) {
      void backToList();
      return;
    }
    options.onClose?.();
  };
  document.addEventListener('keydown', onKeyDown, true);

  parts.emptyTitle.textContent = '加载中…';
  parts.emptyHint.textContent = '';
  parts.empty.hidden = false;
  parts.list.hidden = true;
  void reload();

  /** 找到某条待办名下的笔记：只有一篇就直接进，多篇就进「按该待办筛选」的列表让用户挑。 */
  function openNotesForTodo(todoId: string): void {
    const open = (): boolean => {
      // 按展示顺序取：列表怎么排，这里就怎么挑「那唯一一篇」。
      const linked = notes.filter((note) => note.todoId === todoId).sort((a, b) => b.updatedAt - a.updatedAt);
      if (linked.length === 0) {
        // 一条都没有：仍然进筛选列表（用户能据此判断「这条待办确实没笔记」），而不是停在原地什么都不发生。
        query = { ...query, todoId, archived: false };
        selectedId = null;
        editing = false;
        showNoteView(parts, 'list');
        paintList();
        return true;
      }
      if (linked.length === 1) {
        // 只有一篇时没有「选哪篇」的问题，直接进去，省一次点击。
        openDetail(linked[0]!.id, false);
        return true;
      }
      query = { ...query, todoId, archived: false };
      selectedId = null;
      editing = false;
      showNoteView(parts, 'list');
      paintList();
      return true;
    };
    if (open()) return;
    // 清单还没拉到时先跑一次，拉回来再试（从待办跳过来的第一次常常是这种情况）。
    void reload().then(() => {
      if (!disposed) open();
    });
  }

  return {
    el: parts.root,
    showNote: (noteId) => {
      const open = (): void => {
        if (notes.some((note) => note.id === noteId)) {
          openDetail(noteId, false);
          return;
        }
        // 清单还没拉到时先跑一次，拉回来再定位（从待办面板跳过来的第一次常常是这种情况）。
        void reload().then(() => {
          if (!disposed && notes.some((note) => note.id === noteId)) openDetail(noteId, false);
        });
      };
      open();
    },
    showNotesForTodo: (todoId) => {
      openNotesForTodo(todoId);
    },
    dispose: () => {
      if (disposed) return;
      // 关面板前把最后 600ms 内的改动补发出去。
      // 不能走 commitPending：它第一条就是 `if (disposed) return`，而这里马上就要置 disposed，
      // 于是「点 ✕ / 按 Esc 关面板」会把用户刚打的字丢掉。这里直接发一次、不等结果。
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (selectedId !== null && Object.keys(pending).length > 0) {
        const id = selectedId;
        const patch = pending;
        pending = {};
        void patchNote(id, patch, notesUrl);
      }
      disposed = true;
      document.removeEventListener('mousedown', onDocMouseDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      parts.root.remove();
    },
  };
}
