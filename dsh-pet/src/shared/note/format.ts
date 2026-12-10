/**
 * 笔记的展示格式化与清单判定：按关键字搜索、按分类筛选、归档互斥视图、展示排序、相对时间。
 *
 * 全部是纯函数，当前时刻与查询条件都由调用方传入；面板只负责把结果画出来。
 * 刻意不 import wire 类型：这里只约束「要用到的那几个字段」（{@link NoteFilterInput}），
 * 于是接口字段将来增删都不必回来改这一层，也让测试能直接用最小对象。
 *
 * 排序放在这里而不是 types 层：它是**展示顺序**（置顶优先、再按最近修改），
 * 与「怎么解析响应」是两件事。
 * @module dsh-pet/src/shared/note/format
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** 清单要认得的字段：搜索、筛选、排序、计数都只需要这几个。 */
export interface NoteFilterInput {
  title: string;
  body: string;
  category: string | null;
  isArchived: boolean;
  /** 关联的待办；`null` = 未关联。按待办筛选要看它。 */
  todoId: string | null;
}

/** 展示排序要认得的字段。 */
export interface NoteSortInput {
  isPinned: boolean;
  updatedAt: number;
  createdAt: number;
}

/** 清单渲染需要的全部字段：筛选 + 排序。 */
export type NoteListInput = NoteFilterInput & NoteSortInput;

/** 一次清单查询的条件。 */
export interface NoteListQuery {
  /** 搜索关键字；空串 = 不搜。 */
  query: string;
  /** 分类筛选；null = 不限分类。 */
  category: string | null;
  /** true = 看「已归档」视图；false = 看未归档。两个视图互斥。 */
  archived: boolean;
  /** 只看某条待办名下的笔记；null = 不限待办。从待办行点「📝 N」进来时设它。 */
  todoId: string | null;
}

/** 当天零点的时间戳：跨日比较用它，避开夏令时造成的 23/25 小时日。 */
function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** 两个时刻相差几个自然日。 */
function dayDiff(target: Date, base: Date): number {
  return Math.round((startOfDay(target) - startOfDay(base)) / (24 * HOUR_MS));
}

/**
 * 相对时间：列表行右侧那种「3 小时前」。
 *
 * @param at - 目标时刻（epoch ms）。
 * @param now - 当前时刻。
 * @returns 「刚刚」「5 分钟前」「3 小时前」「昨天」「4 天前」「11月3日」「2025年3月2日」。
 */
export function relativeTime(at: number, now: number): string {
  const diff = now - at;
  // 时钟回拨或未来时间：按「刚刚」处理，不显示「-3 小时前」这种怪东西。
  if (diff < MINUTE_MS) return '刚刚';
  if (diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)} 分钟前`;
  const at$ = new Date(at);
  // 参数顺序是 (较晚, 较早)，得到「过去了几个自然日」；反过来会得到负数。
  const days = dayDiff(new Date(now), at$);
  if (days === 0) return `${Math.floor(diff / HOUR_MS)} 小时前`;
  if (days === 1) return '昨天';
  if (days < 7) return `${days} 天前`;
  const sameYear = at$.getFullYear() === new Date(now).getFullYear();
  const monthDay = `${at$.getMonth() + 1}月${at$.getDate()}日`;
  return sameYear ? monthDay : `${at$.getFullYear()}年${monthDay}`;
}

/**
 * 字数的口径：码点数，与宿主的长度校验一致。
 *
 * 用 `Array.from` 而不是 `length`：一个 emoji 在 UTF-16 里占两个单元，
 * 按 `length` 报数会让「我写了 10 个字」和宿主的 10 个码点对不上。
 *
 * @param text - 正文。
 * @returns 码点个数。
 */
export function charCount(text: string): number {
  return Array.from(text).length;
}

/**
 * 列表行里的正文摘要：剥掉 Markdown 标记再压成一行。
 *
 * @param body - 正文源码。
 * @param max - 最多保留几个码点。
 * @returns 单行摘要；正文为空时返回空串。
 */
export function bodyPreview(body: string, max = 76): string {
  const flat = body
    // 先按行剥掉行首的结构标记（列表符号、标题井号），否则摘要里会剩一堆「-」「##」。
    .replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    // 再压掉行内标记：反引号、星号、引用符、表格竖线。
    .replace(/[`*>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(flat);
  return chars.length <= max ? flat : chars.slice(0, max).join('') + '…';
}

/**
 * 清单排序：置顶在前，其余按最近修改倒序，修改时刻相同再按创建时刻倒序。
 *
 * 与 host/note/types 的 sortNotes 是同一条规则的两份实现（宿主不 import 共享层），
 * 改其中一侧必须同步另一侧。
 *
 * @param notes - 任意顺序的清单。
 * @returns 排好序的新数组，不改原数组。
 */
export function sortForDisplay<T extends NoteSortInput>(notes: readonly T[]): T[] {
  return [...notes].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return b.createdAt - a.createdAt;
  });
}

/**
 * 按一次查询筛出要显示的笔记。
 *
 * 三层过滤且顺序即语义：先按归档视图二选一，再按分类精确匹配，最后按关键字搜「标题 + 正文」。
 * **分类与关键字都不参与对「分类字段本身」的搜索**——搜「SQL」不该把所有分类是 SQL、
 * 但正文里没提 SQL 的笔记都捞出来。
 *
 * @param notes - 全量清单（未筛选）。
 * @param query - 查询条件。
 * @returns 已排序的筛选结果。
 */
export function filterNotes<T extends NoteListInput>(notes: readonly T[], query: NoteListQuery): T[] {
  const keyword = query.query.trim().toLowerCase();
  const visible = notes.filter((note) => (query.archived ? note.isArchived : !note.isArchived));
  // 先按待办收窄再按分类：从待办跳进来时，「这条待办有哪些笔记」比分类更具体。
  const byTodo = query.todoId === null ? visible : visible.filter((note) => note.todoId === query.todoId);
  const byCategory = query.category === null ? byTodo : byTodo.filter((note) => note.category === query.category);
  const matched =
    keyword === ''
      ? byCategory
      : byCategory.filter((note) => `${note.title}\n${note.body}`.toLowerCase().includes(keyword));
  return sortForDisplay(matched);
}

/**
 * 清单里出现过的分类（去重、按中文排序）。
 *
 * 分类是自由文本，"有哪些分类"只能从现有笔记里归纳，没有独立的分类表。
 *
 * @param notes - 全量清单。
 * @returns 分类名列表；没有分类时返回空数组。
 */
export function listCategories(notes: readonly NoteFilterInput[]): string[] {
  const seen = new Set<string>();
  for (const note of notes) {
    if (note.category !== null && note.category !== '') seen.add(note.category);
  }
  // 按码位比较而不是 localeCompare：localeCompare 依赖运行环境的 ICU 数据，
  // 同一份清单在不同机器上可能给出不同顺序，筛选菜单的项序不该这样飘。
  return [...seen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** 空清单的三种语境：面板据此换文案，不要笼统说「还没有笔记」。 */
export type NoteEmptyKind = 'no-notes' | 'filtered' | 'archived-empty';

/**
 * 判断当前该显示哪种空态。
 *
 * @param notes - 全量清单（未筛选）。
 * @param query - 当前查询条件。
 * @returns 空态语境；清单确实有内容且筛选有结果时返回 null。
 */
export function emptyKindFor(notes: readonly NoteListInput[], query: NoteListQuery): NoteEmptyKind | null {
  if (filterNotes(notes, query).length > 0) return null;
  if (query.archived) {
    const archived = notes.filter((note) => note.isArchived).length;
    return archived === 0 ? 'archived-empty' : 'filtered';
  }
  // 待办筛选也算「筛选」：从待办跳进来说「还没有笔记」会让人以为笔记没存上。
  if (query.query.trim() !== '' || query.category !== null || query.todoId !== null) return 'filtered';
  return 'no-notes';
}

/**
 * 是否处于「正在筛选」状态：筛选按钮据此高亮。
 *
 * @param query - 当前查询条件。
 * @returns 有任一条件生效时为 true。
 */
export function isFiltering(query: NoteListQuery): boolean {
  return query.archived || query.category !== null || query.todoId !== null || query.query.trim() !== '';
}
