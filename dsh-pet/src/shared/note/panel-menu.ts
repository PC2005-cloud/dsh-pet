/**
 * 笔记面板的两个自绘菜单条目：筛选项（分类 / 已归档）与关联待办。
 *
 * 只算条目、不碰 DOM——真正弹菜单的是 ./render 的 openNoteMenu，本节返回的是纯数据。
 * 分类与待办都从当前清单现算：没有独立的分类表，待办也不在笔记域里存副本。
 * @module dsh-pet/src/shared/note/panel-menu
 */
import type { NoteMenuEntry } from './render.ts';
import type { NoteListQuery } from './format.ts';
import type { NoteItem } from './types.ts';
import type { TodoItem } from '../todo/types.ts';

/** 分类名排序：按码位而不是 localeCompare，避免不同机器上的 ICU 给出不同项序。 */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 清单里出现过的分类（去重、排序）。 */
function categoriesOf(notes: readonly NoteItem[]): string[] {
  const seen = new Set<string>();
  for (const note of notes) {
    if (note.category !== null && note.category !== '') seen.add(note.category);
  }
  return [...seen].sort(compareText);
}

/**
 * 筛选项：全部 + 每个分类 + （有归档时才出现的）已归档。
 *
 * 分类与「已归档」互斥：选中任一都清掉另一侧，两个视图不会同时生效。
 *
 * @param notes - 全量清单（未筛选）。
 * @param query - 当前条件，用来标出选中项。
 * @param apply - 选中后写回条件；调用方负责重画。
 * @returns 菜单项（含至少一个分隔条，位置在归档项之前）。
 */
export function filterEntriesOf(
  notes: readonly NoteItem[],
  query: NoteListQuery,
  apply: (next: NoteListQuery) => void,
): NoteMenuEntry[] {
  const entries: NoteMenuEntry[] = [
    {
      label: '全部',
      active: !query.archived && query.category === null,
      onPick: () => apply({ ...query, category: null, archived: false }),
    },
  ];
  for (const category of categoriesOf(notes)) {
    entries.push({
      label: category,
      active: !query.archived && query.category === category,
      onPick: () => apply({ ...query, category, archived: false }),
    });
  }
  const archivedCount = notes.filter((note) => note.isArchived).length;
  if (archivedCount > 0) {
    entries.push({ label: '', separator: true, onPick: () => {} });
    entries.push({
      label: `已归档（${archivedCount}）`,
      active: query.archived,
      onPick: () => apply({ ...query, category: null, archived: true }),
    });
  }
  return entries;
}

/**
 * 关联待办菜单：只列未完成的待办 + 已关联的那条（已完成但还被挂着，得能看见才能解除）。
 *
 * @param todos - 待办清单。
 * @param current - 当前笔记关联的待办 id。
 * @param apply - 选中后建立 / 解除关联；null = 解除。
 * @returns 菜单项，「不关联」恒为第一项。
 */
export function todoLinkEntriesOf(
  todos: readonly TodoItem[],
  current: string | null,
  apply: (todoId: string | null) => void,
): NoteMenuEntry[] {
  const entries: NoteMenuEntry[] = [{ label: '不关联', active: current === null, onPick: () => apply(null) }];
  for (const todo of todos) {
    if (todo.done && todo.id !== current) continue;
    entries.push({
      label: todo.done ? `✓ ${todo.text}` : todo.text,
      active: todo.id === current,
      onPick: () => apply(todo.id),
    });
  }
  return entries;
}
