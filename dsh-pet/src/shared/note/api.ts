/**
 * 笔记接口的浏览器侧封装：取清单、新建、修改、删除。
 *
 * 只做 HTTP 与响应收窄，不碰 DOM；失败统一成 `{ ok: false, message }` 让面板原样展示。
 * 数据只有 `/notes` 一个出口：修改成功后由调用方重新拉一次清单，不靠本地拼装猜结果
 * （自动保存会连发多次补丁，本地拼装很容易与服务端最终状态脱节）。
 * @module dsh-pet/src/shared/note/api
 */
import { ROUTE_PATH } from '../constants.ts';
import { parseNoteItem, parseNoteList, type NoteItem } from './types.ts';

/** 笔记接口的基址（与宿主路由同一前缀）。 */
export const NOTES_PATH = ROUTE_PATH + '/notes';

/** 一次调用的结论：成功带解析后的值，失败带一句能直接展示的中文原因。 */
export type NoteResult<T> = { ok: true; value: T } | { ok: false; message: string };

/** 新建时可以给的字段：全部可选，缺省由宿主填默认值。 */
export interface NoteDraft {
  title?: string;
  body?: string;
  category?: string | null;
  todoId?: string | null;
  isPinned?: boolean;
}

/** 修改时可以给的字段：没出现的键保持不变，`null` 表示清空。 */
export interface NotePatchInput {
  title?: string;
  body?: string;
  category?: string | null;
  isPinned?: boolean;
  isArchived?: boolean;
  todoId?: string | null;
}

/** 内部：HTTP 成功且业务 ok 时的响应体。 */
type OkBody = Record<string, unknown>;

/** 单次请求超时（ms）：与宿主其余出站请求同一量级；缺了它，服务端僵死会让面板永久停在「加载中…」。 */
const REQUEST_TIMEOUT_MS = 15_000;

/** 内部发送结论：用独立的判别字段，避免与业务体的 `ok` 撞在一起。 */
type SendResult = { failed: false; body: OkBody } | { failed: true; message: string };

/** 发一次请求并收窄最外层：协议失败、业务失败、非 JSON 都归成失败。 */
async function send(url: string, method: string, body?: unknown): Promise<SendResult> {
  try {
    const response = await fetch(url, {
      method,
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const payload = (await response.json().catch(() => null)) as OkBody | null;
    if (!response.ok) return { failed: true, message: `请求失败（HTTP ${response.status}）` };
    if (payload === null) return { failed: true, message: '响应不是 JSON' };
    if (payload.ok === false) {
      const reason = typeof payload.message === 'string' ? payload.message : payload.reason;
      return { failed: true, message: typeof reason === 'string' && reason !== '' ? reason : '请求被拒绝' };
    }
    return { failed: false, body: payload };
  } catch (error) {
    return { failed: true, message: '连不上桌宠服务：' + (error instanceof Error ? error.message : String(error)) };
  }
}

/** 单条响应 → 笔记；形状不对时给出可展示的失败。 */
function readNote(body: OkBody): NoteResult<NoteItem> {
  const note = parseNoteItem(body.note);
  return note === null ? { ok: false, message: '响应里没有有效的笔记' } : { ok: true, value: note };
}

/** 读整张清单。 */
export async function loadNotes(baseUrl = NOTES_PATH): Promise<NoteResult<NoteItem[]>> {
  const result = await send(baseUrl, 'GET');
  if (result.failed) return { ok: false, message: result.message };
  return { ok: true, value: parseNoteList(result.body.notes) };
}

/** 新建一篇；`draft` 缺省就是「未命名笔记 + 空正文」。 */
export async function addNote(draft: NoteDraft = {}, baseUrl = NOTES_PATH): Promise<NoteResult<NoteItem>> {
  const result = await send(baseUrl, 'POST', draft);
  if (result.failed) return { ok: false, message: result.message };
  return readNote(result.body);
}

/** 修改一篇：只传要改的字段。 */
export async function patchNote(
  id: string,
  patch: NotePatchInput,
  baseUrl = NOTES_PATH,
): Promise<NoteResult<NoteItem>> {
  const result = await send(baseUrl + '/' + encodeURIComponent(id), 'PATCH', patch);
  if (result.failed) return { ok: false, message: result.message };
  return readNote(result.body);
}

/** 删除一篇；返回删掉的条数（0 = 本来就没有）。 */
export async function removeNote(id: string, baseUrl = NOTES_PATH): Promise<NoteResult<number>> {
  const result = await send(baseUrl + '/' + encodeURIComponent(id), 'DELETE');
  if (result.failed) return { ok: false, message: result.message };
  return { ok: true, value: typeof result.body.removed === 'number' ? result.body.removed : 0 };
}
