/**
 * 笔记路由：`GET/POST /notes` 与 `PATCH/DELETE /notes/{id}`。
 *
 * 只解析与校验输入，存取全走 `deps.notes`；写盘失败归一成 `internal-error`，不把路径带进响应。
 * 业务结论一律 200（与其余动作端点一致），只有协议错误（方法、JSON、体超限）保留真实状态码。
 * @module dsh-pet/src/host/routes/notes
 */
import { failResult, invalidJson, methodNotAllowed, okResult, payloadTooLarge } from './result.ts';
import {
  DEFAULT_NOTE_TITLE,
  normalizeNoteBody,
  normalizeNoteCategory,
  normalizeNoteTitle,
  normalizeNoteTodoId,
  NOTE_BODY_MAX,
  NOTE_BODY_MAX_BYTES,
  NOTE_CATEGORY_MAX,
  NOTE_TITLE_MAX,
} from '../note/types.ts';
import type { RouteResult } from '../http.ts';
import type { NotePatch } from '../note/store.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';

/** 路径前缀：`notes` 或 `notes/<id>`。 */
const PREFIX = 'notes';

/** 笔记 id 的形状：与 ../note/types 的落盘约束同一条规则。 */
const NOTE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Object.prototype.hasOwnProperty 的短别名：PATCH 要把「没传」与「传了 null」分开。 */
const has = (source: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(source, key);

/** 解析请求体：不是 JSON 对象 → null。 */
function parseObjectBody(body: string | undefined): Record<string, unknown> | null {
  if (body === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

/**
 * 关联待办是否存在。
 *
 * 关联是用户可见的语义，指向不存在的待办属于请求错误而不是可以静默吞掉的脏数据——
 * 静默置 null 会让用户以为关联成功、实际什么都没连上。
 *
 * @returns 存在返回 true；`null`（不关联）永远算通过。
 */
async function todoIdAccepted(deps: PetRouteDeps, todoId: string | null): Promise<boolean> {
  if (todoId === null) return true;
  const list = await deps.todos.list();
  return list.some((todo) => todo.id === todoId);
}

/**
 * PATCH 的字段校验：出现的键逐个校验，任一非法整包拒绝。
 *
 * @param raw - 已解析的请求体。
 * @returns 待写入的字段集合；有非法字段时返回 null。
 */
function readPatch(raw: Record<string, unknown>): NotePatch | null {
  const patch: NotePatch = {};
  if (has(raw, 'title')) {
    const title = normalizeNoteTitle(raw.title);
    if (title === null) return null;
    patch.title = title;
  }
  if (has(raw, 'body')) {
    const body = normalizeNoteBody(raw.body);
    if (body === null) return null;
    patch.body = body;
  }
  if (has(raw, 'category')) {
    const category = normalizeNoteCategory(raw.category);
    if (!category.ok) return null;
    patch.category = category.value;
  }
  if (has(raw, 'isPinned')) {
    if (typeof raw.isPinned !== 'boolean') return null;
    patch.isPinned = raw.isPinned;
  }
  if (has(raw, 'isArchived')) {
    if (typeof raw.isArchived !== 'boolean') return null;
    patch.isArchived = raw.isArchived;
  }
  if (has(raw, 'todoId')) {
    const todoId = normalizeNoteTodoId(raw.todoId);
    if (!todoId.ok) return null;
    patch.todoId = todoId.value;
  }
  return patch;
}

/** 笔记领域：未命中返回 undefined，命中返回应答。 */
export async function handleNoteRoutes(deps: PetRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  const { body, method, rest } = input;
  if (rest !== PREFIX && !rest.startsWith(PREFIX + '/')) return undefined;
  const { log, notes } = deps;

  try {
    if (rest === 'notes') {
      if (method === 'GET') return okResult({ ok: true, notes: await notes.list() });
      if (method !== 'POST') return methodNotAllowed();
      if (Buffer.byteLength(body ?? '', 'utf8') > NOTE_BODY_MAX_BYTES) return payloadTooLarge();
      const raw = parseObjectBody(body);
      if (raw === null) return invalidJson();

      const title = has(raw, 'title') ? normalizeNoteTitle(raw.title) : DEFAULT_NOTE_TITLE;
      if (title === null) return failResult('bad-request', `title 必须是不超过 ${NOTE_TITLE_MAX} 个字符的字符串`);
      const noteBody = has(raw, 'body') ? normalizeNoteBody(raw.body) : '';
      if (noteBody === null) return failResult('bad-request', `body 必须是不超过 ${NOTE_BODY_MAX} 个字符的字符串`);
      const category = normalizeNoteCategory(raw.category);
      if (!category.ok)
        return failResult('bad-request', `category 必须是不超过 ${NOTE_CATEGORY_MAX} 个字符的字符串或 null`);
      const todoId = normalizeNoteTodoId(raw.todoId);
      if (!todoId.ok) return failResult('bad-request', 'todoId 必须是字符串或 null');
      if (!(await todoIdAccepted(deps, todoId.value))) return failResult('bad-request', 'todoId 指向的待办不存在');
      if (has(raw, 'isPinned') && typeof raw.isPinned !== 'boolean') {
        return failResult('bad-request', 'isPinned 必须是布尔值');
      }

      const note = await notes.create({
        title,
        body: noteBody,
        category: category.value,
        todoId: todoId.value,
        isPinned: raw.isPinned === true,
      });
      return okResult({ ok: true, note });
    }

    // /notes/{id}：id 是实例内标识，不是文件路径；只做形状校验。
    const id = rest.slice(PREFIX.length + 1);
    if (!NOTE_ID_PATTERN.test(id)) return failResult('bad-request', 'note id 不合法');

    if (method === 'PATCH') {
      if (Buffer.byteLength(body ?? '', 'utf8') > NOTE_BODY_MAX_BYTES) return payloadTooLarge();
      const raw = parseObjectBody(body);
      if (raw === null) return invalidJson();
      const patch = readPatch(raw);
      if (patch === null) {
        return failResult('bad-request', 'title / body / category / isPinned / isArchived / todoId 至少一个字段不合法');
      }
      if (Object.keys(patch).length === 0) return failResult('bad-request', '没有可更新的字段');
      if (patch.todoId !== undefined && !(await todoIdAccepted(deps, patch.todoId))) {
        return failResult('bad-request', 'todoId 指向的待办不存在');
      }
      const note = await notes.update(id, patch);
      if (note === null) return failResult('note-not-found', '没有这篇笔记');
      return okResult({ ok: true, note });
    }

    if (method === 'DELETE') return okResult({ ok: true, removed: await notes.remove(id) });

    return methodNotAllowed();
  } catch (error) {
    // 写盘失败（磁盘满 / 权限）：真实原因只进日志，响应里只回分类文案。
    log.warn(`[dsh-pet] 笔记读写失败：${error instanceof Error ? error.message : String(error)}`);
    return failResult('internal-error', 'dsh-pet: 笔记读写失败');
  }
}
