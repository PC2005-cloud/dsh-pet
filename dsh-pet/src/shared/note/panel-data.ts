/**
 * 笔记面板的动作层：新建、即时改写（置顶 / 归档 / 关联）、删除。
 *
 * 每个动作都是「先落盘未提交的输入 → 发请求 → 重新取数 → 重画」，顺序不能换：
 * reload 会用服务端返回覆盖草稿，先不等于把用户正在打的字冲掉。
 * 只认上下文、渲染层与保存器；禁用态归 render 的 setNoteBusy，这里只调它。
 * @module dsh-pet/src/shared/note/panel-data
 */
import { addNote, removeNote, type NoteResult } from './api.ts';
import { setNoteBusy, setNoteError } from './render.ts';
import type { NotePanelContext } from './panel-context.ts';
import type { NoteSaver } from './panel-save.ts';
import type { NoteViews } from './panel-views.ts';

/** 数据层对外的面。 */
export interface NoteData {
  /** 执行一次即时动作：先 flush，再发请求，成功后重新取数并按需重画详情。 */
  mutate(task: () => Promise<NoteResult<unknown>>): Promise<void>;
  /** 删除当前选中并回到列表。 */
  removeSelected(): Promise<void>;
  /** 新建一篇并直接进编辑态；有「来自待办」筛选时把关联带过去。 */
  createAndEdit(): Promise<void>;
}

/**
 * 造动作层。
 *
 * @param ctx - 共享上下文。
 * @param views - 渲染层：动作成功后由它重画。
 * @param saver - 保存器：动作前先落盘。
 * @returns 三个动作入口。
 */
export function createNoteData(ctx: NotePanelContext, views: NoteViews, saver: NoteSaver): NoteData {
  const { parts } = ctx;

  const mutate = async (task: () => Promise<NoteResult<unknown>>): Promise<void> => {
    if (ctx.disposed || ctx.busy) return;
    // 同步占位：下面还有 await，晚一步置 busy 会让连点两次同时穿过去。
    ctx.busy = true;
    try {
      await saver.flush();
      if (ctx.disposed) return;
      setNoteBusy(parts, true);
      setNoteError(parts, null);
      const result = await task();
      if (ctx.disposed) return;
      if (!result.ok) {
        setNoteError(parts, result.message);
        return;
      }
      await views.reload();
      if (ctx.disposed || ctx.selectedId === null) return;
      const refreshed = ctx.notes.find((item) => item.id === ctx.selectedId);
      if (refreshed === undefined) return;
      ctx.draft = { title: refreshed.title, body: refreshed.body, category: refreshed.category ?? '' };
      views.paintDetail();
    } finally {
      ctx.busy = false;
      if (!ctx.disposed) setNoteBusy(parts, false);
    }
  };

  const removeSelected = async (): Promise<void> => {
    const id = ctx.selectedId;
    if (id === null) return;
    // 这篇马上要被删掉：未提交的改动没有落点了，别让它跟着下一次输入发出去。
    saver.discard();
    await mutate(async () => {
      const result = await removeNote(id, ctx.notesUrl);
      if (result.ok) {
        ctx.selectedId = null;
        ctx.editing = false;
        views.showView('list');
      }
      return result;
    });
    views.paintList();
  };

  const createAndEdit = async (): Promise<void> => {
    if (ctx.disposed || ctx.busy) return;
    ctx.busy = true;
    try {
      setNoteBusy(parts, true);
      setNoteError(parts, null);
      const result = await addNote(ctx.query.todoId === null ? {} : { todoId: ctx.query.todoId }, ctx.notesUrl);
      if (ctx.disposed) return;
      if (!result.ok) {
        setNoteError(parts, result.message);
        return;
      }
      ctx.notes = [result.value, ...ctx.notes];
      // 新建的笔记一定未归档：停在归档视图时先切回来，否则用户看不到刚建的那篇。
      if (ctx.query.archived) ctx.query = { ...ctx.query, archived: false };
      views.openDetail(result.value.id, true);
    } finally {
      ctx.busy = false;
      if (!ctx.disposed) setNoteBusy(parts, false);
    }
  };

  return { createAndEdit, mutate, removeSelected };
}
