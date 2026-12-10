/**
 * 笔记面板的共享上下文：状态容器、元素引用与两个接口基址。
 *
 * 只装数据与引用，不含行为——行为分在 ./panel-views（渲染与两屏切换）、./panel-data（取数与动作）、
 * ./panel-bind（事件绑定）。这样拆是因为三块的失败模式不同，不是因为行数：渲染错了是视觉问题，
 * 取数错了是数据问题，绑定错了是「点了没反应」。
 * 写入归属写进字段注释：谁改谁负责，别在别处顺手改。
 * @module dsh-pet/src/shared/note/panel-context
 */
import type { NotePanelParts } from './parts.ts';
import type { NoteListQuery } from './format.ts';
import type { NoteItem } from './types.ts';
import type { NoteResult } from './api.ts';
import type { TodoItem } from '../todo/types.ts';

/** 编辑中的草稿：自动保存期间以它为准，避免每次重画覆盖用户正在打的字。 */
export interface Draft {
  title: string;
  body: string;
  category: string;
}

/** 面板对外的两个动作：由 ./panel-data 填充，./panel-views 的回调经它触发。 */
export interface PanelActions {
  /** 执行一次即时动作（置顶 / 归档 / 删除 / 关联）：内部会先落盘再刷新。 */
  mutate(task: () => Promise<NoteResult<unknown>>): Promise<void>;
  /** 删除当前选中并回到列表。 */
  removeSelected(): Promise<void>;
}

/** 一块面板的全部共享状态。 */
export interface NotePanelContext {
  /** 骨架元素；挂载后不再变。 */
  readonly parts: NotePanelParts;
  /** 笔记接口基址（桌面端是绝对地址）。 */
  readonly notesUrl: string;
  /** 待办接口基址：只为取标题与关联菜单。 */
  readonly todosUrl: string;
  /** 全量笔记缓存：./panel-data 刷新，其余只读。 */
  notes: NoteItem[];
  /** 待办缓存：取不到就是空数组，只影响关联展示。 */
  todos: TodoItem[];
  /** 当前查询条件：渲染层与菜单改它。 */
  query: NoteListQuery;
  /** 当前打开的那篇；null = 停在列表。 */
  selectedId: string | null;
  /** 是否编辑态：决定正文区放 textarea 还是渲染结果。 */
  editing: boolean;
  /** 编辑草稿：输入事件写它，保存与重画都读它。 */
  draft: Draft;
  /** 正在提交一次非防抖动作：挡住重复点击。 */
  busy: boolean;
  /** 面板已卸载：所有异步回调据此提前返回，不再碰 DOM。 */
  disposed: boolean;
  /** 清单是否已经成功拉过至少一次：决定「从待办跳进来」要不要等一次取数。 */
  loaded: boolean;
  /** 由 ./panel-data 在构造后填充：渲染层的按钮回调走这里，避免两层互相 import。 */
  actions: PanelActions | null;
}

/**
 * 造一份空上下文。
 *
 * @param parts - 已建好的骨架。
 * @param urls - 笔记与待办接口基址。
 * @returns 初始状态（空清单、无选中、标准排序条件）。
 */
export function createPanelContext(parts: NotePanelParts, urls: { notes: string; todos: string }): NotePanelContext {
  return {
    parts,
    notesUrl: urls.notes,
    todosUrl: urls.todos,
    notes: [],
    todos: [],
    query: { query: '', category: null, archived: false, todoId: null },
    selectedId: null,
    editing: false,
    draft: { title: '', body: '', category: '' },
    busy: false,
    disposed: false,
    loaded: false,
    actions: null,
  };
}

/** 草稿字段 → 提交值：空白一律当「未分类」。 */
export function categoryOrNullOf(draft: Draft): string | null {
  const value = draft.category.trim();
  return value === '' ? null : value;
}

/** 待办 id → 待办正文（待办的正文存在 `text`，不是 `title`）。 */
export function todoTitleOf(context: NotePanelContext, id: string | null): string | undefined {
  if (id === null) return undefined;
  return context.todos.find((todo) => todo.id === id)?.text;
}

/** 待办标题映射：列表行一次渲染要用整张表，避免每行 Linear 查找。 */
export function todoTitlesOf(context: NotePanelContext): Map<string, string> {
  return new Map(context.todos.map((todo) => [todo.id, todo.text]));
}
