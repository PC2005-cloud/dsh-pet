/**
 * 消息历史：`GET /history?pet=&limit=&before=&q=&events=` 返回鲸鱼娘说过的消息。
 *
 * 数据来源两处：
 * - 聊天回复：memory.json 里的 assistant 消息（context 带上前一条 user 的内容）；删除聊天会同步消失；
 * - 其它她说的话：messages.jsonl（碎碎念、看屏幕、梦话、投喂、待办提醒）。
 * `events=1` 时只返回 messages.jsonl 里的「宠物主动冒泡」类消息（碎碎念/看屏幕/投喂/待办提醒，
 * 不含聊天回复，也不含刷屏的梦话）——桌宠对话面板用这一支把冒泡消息插进聊天流里。
 * 合并后按时间升序；先按 `before`（不含）与 `q`（不区分大小写的子串，匹配正文或 context）过滤，
 * 再取尾部最多 `limit` 条（最新的那一段），`hasMore` 表示还有更早的。
 * 不绑定某只宠物时 GET 可省略 pet（返回所有宠物）。
 * `DELETE /history?pet=&ts=&ts=`：删除这只宠物 `messages.jsonl` 里的冒泡消息（缺省 ts = 全部），
 * 被删的看屏幕记录若带归档截图且没有其它记录再引用同一张图，一并删除归档文件；不碰 memory.json。
 * 依赖（PetRouteDeps）显式传入，模块内不读全局。
 * @module dsh-pet/src/host/routes/history
 */
import { readAllConfig } from '../config.ts';
import { deleteGlanceArchivedFile } from '../glance-archive.ts';
import { deletePetMessages, readPetMessages, type StoredPetMessage } from '../message-history.ts';
import type { ChatMemoryMessage } from '../chat.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import type { RouteResult } from '../http.ts';
import { failResult, methodNotAllowed, okResult } from './result.ts';

/** 历史里的一条消息（与落盘行的区别：多了来自聊天回复的 kind='chat'）。 */
export type HistoryMessage = StoredPetMessage | {
  readonly ts: number;
  readonly petId: string;
  readonly kind: 'chat';
  readonly text: string;
  readonly image?: string;
  readonly action?: string;
  readonly context?: string;
};

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 300;

/** `events=1` 时允许返回的冒泡类消息（梦话一分钟一条，不进聊天流）。 */
const EVENT_KINDS: ReadonlySet<string> = new Set<string>([
  'whisper',
  'whisper-manual',
  'glance-auto',
  'glance-manual',
  'broadcast',
  'todo',
]);

/** 从 memory.json 里收集聊天回复（assistant），把前一条 user 当 context 带上。 */
function chatMessagesOf(
  memory: Record<string, Record<string, { messages: ChatMemoryMessage[] }>>,
  petId?: string,
): HistoryMessage[] {
  const out: HistoryMessage[] = [];
  for (const entry of Object.keys(memory)) {
    const bucket = memory[entry];
    if (bucket === null || typeof bucket !== 'object') continue;
    for (const pid of Object.keys(bucket)) {
      if (petId !== undefined && pid !== petId) continue;
      const raw = bucket[pid]?.messages;
      if (!Array.isArray(raw)) continue;
      for (let i = 0; i < raw.length; i += 1) {
        const m = raw[i];
        if (!m || m.role !== 'assistant' || typeof m.content !== 'string' || m.content === '') continue;
        const prev = i > 0 ? raw[i - 1] : undefined;
        const context = prev && prev.role === 'user' && typeof prev.content === 'string' ? prev.content : undefined;
        out.push({
          ts: typeof m.ts === 'number' && Number.isFinite(m.ts) ? m.ts : 0,
          petId: pid,
          kind: 'chat',
          text: m.content,
          ...(typeof m.meme === 'string' && m.meme !== '' ? { image: m.meme } : {}),
          ...(typeof m.action === 'string' && m.action !== '' ? { action: m.action } : {}),
          ...(context !== undefined && context !== '' ? { context } : {}),
        });
      }
    }
  }
  return out;
}

/** 会话历史领域：未命中返回 undefined，命中返回应答。 */
export async function handleHistoryRoutes(deps: PetRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  const { method, rest, url } = input;
  if (rest !== 'history') return undefined;
  if (method !== 'GET' && method !== 'DELETE') return methodNotAllowed();
  if (method === 'DELETE') return deleteHistoryEvents(deps, url);

  const limitRaw = url.searchParams.get('limit');
  let limit = DEFAULT_LIMIT;
  if (limitRaw !== null && limitRaw.trim() !== '') {
    if (!/^\d+$/.test(limitRaw.trim())) return failResult('bad-request', 'limit 必须是整数');
    limit = Number(limitRaw.trim());
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      return failResult('bad-request', `limit 必须在 1–${MAX_LIMIT} 之间`);
    }
  }
  const beforeRaw = url.searchParams.get('before');
  let before: number | undefined;
  if (beforeRaw !== null && beforeRaw.trim() !== '') {
    before = Number(beforeRaw.trim());
    if (!Number.isFinite(before)) return failResult('bad-request', 'before 必须是毫秒时间戳');
  }
  const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
  const eventsOnly = url.searchParams.get('events') === '1';

  try {
    let petId: string | undefined;
    const petParam = (url.searchParams.get('pet') ?? '').trim();
    if (petParam !== '') {
      const who = deps.requirePet(url.searchParams, () => readAllConfig(deps.configPaths));
      if (!who.ok) return who.res;
      petId = who.petId;
    }

    const stored = await readPetMessages(deps.userRoot);
    const all: HistoryMessage[] = eventsOnly
      ? []
      : chatMessagesOf(await deps.readMemory(), petId);
    for (const s of stored) {
      if (petId !== undefined && s.petId !== petId) continue;
      if (eventsOnly && !EVENT_KINDS.has(s.kind)) continue;
      all.push(s);
    }
    all.sort((a, b) => a.ts - b.ts);
    const filtered = all.filter((m) => {
      if (before !== undefined && !(m.ts < before)) return false;
      if (q === '') return true;
      return m.text.toLowerCase().includes(q) || (m.context ?? '').toLowerCase().includes(q);
    });
    const hasMore = filtered.length > limit;
    return okResult({ ok: true, messages: filtered.slice(-limit), hasMore });
  } catch (e) {
    return failResult('generate-error', e instanceof Error ? e.message : String(e));
  }
}

/**
 * DELETE /history：删冒泡消息，顺手清掉不再被引用的看屏幕归档截图。
 *
 * @param deps - 路由依赖（只用到 userRoot / configPaths / requirePet / log）。
 * @param url - 请求 URL；`pet` 必填，`ts` 可重复（非负整数），缺省 ts = 删这只宠物的全部冒泡消息。
 */
async function deleteHistoryEvents(deps: PetRouteDeps, url: URL): Promise<RouteResult> {
  const tsList: number[] = [];
  for (const raw of url.searchParams.getAll('ts')) {
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isInteger(n) || n < 0) {
      return failResult('bad-request', 'ts 必须是非负整数（毫秒时间戳）');
    }
    tsList.push(n);
  }
  const who = deps.requirePet(url.searchParams, () => readAllConfig(deps.configPaths));
  if (!who.ok) return who.res;
  try {
    const removed = await deletePetMessages(deps.userRoot, who.petId, tsList.length > 0 ? [...new Set(tsList)] : undefined);
    const shotNames = [...new Set(removed.map((one) => one.shot).filter((one): one is string => typeof one === 'string'))];
    let removedShots = 0;
    if (shotNames.length > 0) {
      // 还有任何一条历史（任何宠物）引用同一张图就不删文件：宁可留下孤儿图，也不让还看得见的记录裂图。
      const remaining = await readPetMessages(deps.userRoot);
      for (const name of shotNames) {
        if (remaining.some((one) => one.shot === name)) continue;
        try {
          if (await deleteGlanceArchivedFile(deps.userRoot, name)) removedShots += 1;
        } catch (e) {
          deps.log?.warn('[dsh-pet] 删除看屏幕截图失败：' + (e instanceof Error ? e.message : String(e)));
        }
      }
    }
    return okResult({ ok: true, removed: removed.length, removedShots });
  } catch (e) {
    return failResult('generate-error', e instanceof Error ? e.message : String(e));
  }
}
