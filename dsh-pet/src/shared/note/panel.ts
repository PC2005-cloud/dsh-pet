/**
 * 笔记面板的装配根：建骨架、接上下文、把渲染 / 动作 / 事件三层接起来，并给出句柄。
 *
 * 本模块只做接线：显隐与槽位优先级归气泡槽（client/note-bubble），渲染在 ./panel-views，
 * 动作在 ./panel-data，监听在 ./panel-bind，保存队列在 ./panel-save。
 * 卸载顺序不能换：先补发最后 600ms 的改动，再摘监听、移除节点——反了就会把用户刚打的字丢掉。
 * @module dsh-pet/src/shared/note/panel
 */
import { NOTES_PATH, patchNote } from './api.ts';
import { createNoteData } from './panel-data.ts';
import { bindPanelEvents } from './panel-bind.ts';
import { createPanelContext } from './panel-context.ts';
import { createNoteSaver } from './panel-save.ts';
import { createNoteViews } from './panel-views.ts';
import { createNoteParts } from './parts.ts';
import { setNoteError } from './render.ts';
import { injectNoteCss, notePanelBoxOf } from './styles.ts';
import { TODOS_PATH } from '../todo/api.ts';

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

  const ctx = createPanelContext(parts, {
    notes: options.baseUrl ?? NOTES_PATH,
    todos: options.todosUrl ?? TODOS_PATH,
  });

  // 面板里的点击一律不外传：桌面端面板与气泡共用同一个 DOM 节点，✕ 关掉面板后槽位会立刻
  // 重算回「工作气泡」，这一下继续冒泡到气泡的点击分流就会被当成「点工作气泡」，把窗口叫到前台。
  const swallowClick = (event: Event): void => event.stopPropagation();
  parts.root.addEventListener('click', swallowClick);

  const saver = createNoteSaver({
    disposed: () => ctx.disposed,
    target: () => ctx.selectedId,
    send: (id, patch) => patchNote(id, patch, ctx.notesUrl),
    onSaved: (note) => {
      // 用服务端返回的那篇覆盖内存里的同一条：updatedAt 与归一后的字段都以服务端为准。
      ctx.notes = ctx.notes.map((item) => (item.id === note.id ? note : item));
      setNoteError(parts, null);
      if (!ctx.editing) views.paintDetail();
      views.paintList();
    },
    onError: (message) => setNoteError(parts, message),
  });

  const views = createNoteViews(ctx, saver);
  const data = createNoteData(ctx, views, saver);
  ctx.actions = { mutate: data.mutate, removeSelected: data.removeSelected };

  const unbind = bindPanelEvents(ctx, views, saver, data, {
    onClose: () => options.onClose?.(),
    onOpenTodo: (todoId) => options.onOpenTodo?.(todoId),
    ...(options.keepOpenOn === undefined ? {} : { keepOpenOn: options.keepOpenOn }),
  });

  views.bootstrap();

  return {
    el: parts.root,
    showNote: views.showNote,
    showNotesForTodo: views.openNotesForTodo,
    dispose: () => {
      if (ctx.disposed) return;
      // 关面板前把最后 600ms 内的改动补发出去。不能走保存队列：那条链第一条就是 disposed 检查，
      // 而这里马上就要置 disposed，于是「点 ✕ / 按 Esc 关面板」会把用户刚打的字丢掉。
      const last = saver.take();
      if (last !== null) void patchNote(last.id, last.patch, ctx.notesUrl);
      ctx.disposed = true;
      // 不摘 root 的 click 吞并：✕ 的那一下是在本函数之后才冒泡的，
      // 摘了就正好让这一下漏到气泡的点击分流——面板要等着把正在派发的这个 click 吞完。
      unbind();
      parts.root.remove();
    },
  };
}
