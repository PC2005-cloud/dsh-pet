/**
 * 笔记面板的气泡外壳：把共享面板塞进气泡槽，显隐与优先级都由槽位决定。
 * 只做挂载与卸载，不碰数据与定位；面板本体在 shared/note/panel。
 * @module dsh-pet/src/client/note-bubble
 */
import { createNotePanel, type NotePanel } from '../shared/note/panel.ts';
import type * as ReactNS from 'react';
import type { jsx } from 'react/jsx-runtime';

/** 注入的 react 能力。 */
export interface NoteBubbleRuntime {
  /** 创建元素。 */
  h: typeof jsx;
  /** 引用。 */
  useRef: <T>(initial: T) => ReactNS.MutableRefObject<T>;
  /** 副作用；面板挂载一次，卸载时 dispose。 */
  useEffect: (effect: ReactNS.EffectCallback, deps?: ReactNS.DependencyList) => void;
}

/** 面板气泡的 props。 */
export interface NoteBubbleProps {
  /** 是否显示；槽位为 `note` 时为真。 */
  on: boolean;
  /** 点面板关闭按钮时回调，由槽位收起。 */
  onClose: () => void;
  /** 要直接打开的那一篇；null = 停在列表。 */
  noteId: string | null;
  /** 要按待办打开时给待办 id：面板取它名下的第一篇（待办侧只有篇数，没有具体是哪篇）。 */
  todoId?: string | null;
  /** 点笔记里的「关联待办」时回调，由槽位切回待办面板。 */
  onOpenTodo?: (todoId: string) => void;
  /** 面板整体缩放倍率（配置项）；缺省 1。 */
  scale?: number;
}

/**
 * 制造笔记面板气泡组件（工厂）。
 *
 * @param rt - 注入的 react 能力。
 * @returns 笔记面板的气泡组件。
 */
export function makeNoteBubble(rt: NoteBubbleRuntime) {
  const { h, useRef, useEffect } = rt;

  return function NoteBubble({ on, onClose, noteId, todoId, onOpenTodo, scale }: NoteBubbleProps) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    // 回调存 ref：面板只在挂载时拿一次回调，直接闭包会捕获旧的那份。
    const closeRef = useRef(onClose);
    closeRef.current = onClose;
    const openTodoRef = useRef(onOpenTodo);
    openTodoRef.current = onOpenTodo;
    // 缩放同理存 ref：它只影响面板创建那一刻，放进依赖会重建面板、把正在编辑的内容丢掉。
    const scaleRef = useRef(scale);
    scaleRef.current = scale;
    const panelRef = useRef<NotePanel | null>(null);

    useEffect(() => {
      const host = hostRef.current;
      if (host === null) return;
      const panel = createNotePanel({
        onClose: () => closeRef.current(),
        // 点宠物本体不收起：拖它走是常见需求，收起就没法一边看笔记一边挪位置。
        keepOpenOn: (target) => target instanceof Element && target.closest('.dsh-pet-hit') !== null,
        onOpenTodo: (todoId) => openTodoRef.current?.(todoId),
        ...(scaleRef.current === undefined ? {} : { scale: scaleRef.current }),
      });
      panelRef.current = panel;
      host.appendChild(panel.el);
      return () => {
        panelRef.current = null;
        panel.dispose();
      };
    }, []);

    // 槽位给了具体某一篇就翻过去（从待办点「📝 N」跳进来走这条）。
    useEffect(() => {
      if (noteId !== null) panelRef.current?.showNote(noteId);
    }, [noteId]);

    // 只给了待办 id：让面板自己找它名下的第一篇（面板持有全部笔记，比这里更清楚该挑哪个）。
    useEffect(() => {
      if (todoId !== undefined && todoId !== null) panelRef.current?.showNotesForTodo(todoId);
    }, [todoId]);

    return h('div', {
      ref: hostRef,
      className: 'dsh-pet-bubble dsh-pet-note-bubble' + (on ? ' is-on' : ''),
    });
  };
}
