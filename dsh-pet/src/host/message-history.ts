/**
 * 鲸鱼娘说过的话的持久日志（非聊天来源）：`messages.jsonl` 一行一条。
 *
 * 碎碎念、看屏幕、梦话、投喂、待办提醒在落气泡的同时记到这里；聊天回复不重复记——
 * 它们已经在 memory.json 里，由 GET /history 读取时合并。
 * 追加失败只让调用方的 Promise reject（由调用方 catch 记日志），绝不能反过来影响她说话。
 * @module dsh-pet/src/host/message-history
 */
import { appendFile, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** 消息日志文件名（位于插件数据根，即 `~/.dsh/dsh-pet/`）。 */
export const MESSAGE_HISTORY_FILE = 'messages.jsonl';

/** 非聊天来源的消息种类；chat 不在这里（来自 memory.json）。 */
export type StoredMessageKind =
  | 'whisper'
  | 'whisper-manual'
  | 'glance-auto'
  | 'glance-manual'
  | 'sleep-talk'
  | 'broadcast'
  | 'todo';

const STORED_KINDS: ReadonlySet<string> = new Set<StoredMessageKind>([
  'whisper',
  'whisper-manual',
  'glance-auto',
  'glance-manual',
  'sleep-talk',
  'broadcast',
  'todo',
]);

/** 一条落盘的消息。 */
export interface StoredPetMessage {
  readonly ts: number;
  readonly petId: string;
  readonly kind: StoredMessageKind;
  readonly text: string;
  /** 表情包配图名（碎碎念/投喂的配图），只是名字不是图本体。 */
  readonly image?: string;
  /** 看屏幕截图在工作区的归档文件名（`<日期>_<时分秒>_<auto|manual>.jpg`），回看时据此取图。 */
  readonly shot?: string;
  readonly action?: string;
  /** 上下文（目前只有合并进来的聊天回复带：主人那一句）。 */
  readonly context?: string;
}

/** 校验从 JSONL 读回来的一行，形状不对的跳过（手工改坏 / 旧版本行）。 */
export function isStoredPetMessage(value: unknown): value is StoredPetMessage {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const m = value as Record<string, unknown>;
  if (typeof m.ts !== 'number' || !Number.isFinite(m.ts)) return false;
  if (typeof m.petId !== 'string' || m.petId === '') return false;
  if (typeof m.kind !== 'string' || !STORED_KINDS.has(m.kind)) return false;
  if (typeof m.text !== 'string' || m.text === '') return false;
  if (m.image !== undefined && typeof m.image !== 'string') return false;
  if (m.shot !== undefined && (typeof m.shot !== 'string' || m.shot === '')) return false;
  if (m.action !== undefined && typeof m.action !== 'string') return false;
  if (m.context !== undefined && typeof m.context !== 'string') return false;
  return true;
}

/**
 * 所有写操作（追加 / 删除重写）共用一条串行队列：recordMessage 是即发即忘的追加，
 * 删除却是读-改-写；不排队的话「读完之后、写回之前」新追加的那条会被旧快照覆盖掉。
 */
let writeQueue: Promise<unknown> = Promise.resolve();

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task);
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** 追加一条消息到 messages.jsonl；调用方负责 catch（不让写历史影响说话）。 */
export async function appendPetMessage(userRoot: string, message: StoredPetMessage): Promise<void> {
  const file = join(userRoot, MESSAGE_HISTORY_FILE);
  await enqueueWrite(() => appendFile(file, JSON.stringify(message) + '\n', 'utf8'));
}

/**
 * 读全部落盘消息（按文件顺序；跳过坏行与空行）。
 *
 * @param userRoot - 插件数据根。
 * @returns 消息数组；文件不存在返回空数组。
 */
export async function readPetMessages(userRoot: string): Promise<StoredPetMessage[]> {
  let raw: string;
  try {
    raw = await readFile(join(userRoot, MESSAGE_HISTORY_FILE), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const out: StoredPetMessage[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isStoredPetMessage(parsed)) out.push(parsed);
    } catch {
      /* 坏行跳过：一条手改坏的行不该让整份历史读不出来 */
    }
  }
  return out;
}

/**
 * 删除某只宠物的冒泡消息：`ts` 缺省 = 删这只宠物的全部；给了 ts = 只删命中的那些条。
 *
 * 与追加共用同一条串行队列；先写临时文件再原子替换，避免半截 JSONL。
 * 空行丢弃，解析失败或形状不认识的行原样保留（不替用户销毁看不懂的数据）。
 * 没有命中时不动文件。
 *
 * @returns 真正被删掉的那些消息（调用方据此清理看屏幕归档截图）。
 */
export async function deletePetMessages(
  userRoot: string,
  petId: string,
  ts?: readonly number[],
): Promise<StoredPetMessage[]> {
  const file = join(userRoot, MESSAGE_HISTORY_FILE);
  const wanted = ts === undefined ? null : new Set(ts);
  return enqueueWrite(async () => {
    let raw: string;
    try {
      raw = await readFile(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    const kept: string[] = [];
    const removed: StoredPetMessage[] = [];
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (trimmed === '') continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        kept.push(trimmed);
        continue;
      }
      if (isStoredPetMessage(parsed) && parsed.petId === petId && (wanted === null || wanted.has(parsed.ts))) {
        removed.push(parsed);
        continue;
      }
      kept.push(trimmed);
    }
    if (removed.length === 0) return removed;
    const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
    await writeFile(tmp, kept.length > 0 ? kept.join('\n') + '\n' : '', 'utf8');
    await rename(tmp, file);
    return removed;
  });
}

/**
 * 写一条消息历史（带当前时间），失败只调用 onError——调用处可以写 `void recordMessage(...)`。
 *
 * @param userRoot - 插件数据根。
 * @param message - 消息内容（ts 不传 = 现在）。
 * @param onError - 写入失败时的回调（通常是 log.warn）。
 */
export function recordMessage(
  userRoot: string,
  message: Omit<StoredPetMessage, 'ts'> & { ts?: number },
  onError?: (error: unknown) => void,
): void {
  void appendPetMessage(userRoot, { ...message, ts: message.ts ?? Date.now() }).catch((error: unknown) => {
    if (onError) onError(error);
  });
}
