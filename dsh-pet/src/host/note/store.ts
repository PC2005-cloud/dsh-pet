/**
 * 笔记持久化：单个 JSON 文件的读与原子写，全部操作在同一队列里串行。
 *
 * 不负责校验 HTTP 输入（归 ../routes/notes）。
 * 缓存只是磁盘的副本：每次落盘成功后才替换缓存，因此读不到写了一半的状态。
 * 任何一步失败都原样抛出，由路由归一成内部错误；不静默丢用户的笔记。
 * @module dsh-pet/src/host/note/store
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { cloneNote, parseNoteFile, sortNotes, NOTE_FILE_VERSION, type NoteFile, type NoteRecord } from './types.ts';
import type { LoggerLike } from '../log-file.ts';

/** 笔记文件名：落在插件用户数据目录下；宿主建库与设置页展示路径共用这一份。 */
export const NOTE_FILE_NAME = 'notes.json';

/**
 * 一次更新的字段：没出现的键保持不变。
 *
 * `category` 与 `todoId` 显式传 `null` 表示清空，与「没传」区分开。
 */
export interface NotePatch {
  title?: string;
  body?: string;
  category?: string | null;
  isPinned?: boolean;
  isArchived?: boolean;
  todoId?: string | null;
}

/** 构造入参。 */
export interface NoteStoreOptions {
  /** 笔记文件绝对路径（父目录不存在时自动创建）。 */
  file: string;
  /** 读取与写盘失败的告警出口。 */
  log: LoggerLike;
  /** 时间源；测试注入固定时钟。 */
  now?: () => number;
}

/** 异常 → 一行可读原因（日志用，不外泄给 HTTP 响应）。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class NoteStore {
  // declare：只声明字段、不产出类字段代码。es2020 产物会把类字段降级成 defineProperty，
  // 进而拖出一条 `@oxc-project/runtime` 裸 import，装好的用户 import 插件时直接 ERR_MODULE_NOT_FOUND。
  declare private readonly file: string;
  declare private readonly log: LoggerLike;
  declare private readonly now: () => number;
  /** 串行队列：所有读写排队，避免读改写交错。 */
  declare private queue: Promise<void>;
  /** 磁盘内容的进程内副本；null = 还没读过。 */
  declare private cached: NoteRecord[] | null;
  /** 同一毫秒内建多条时的序号。 */
  declare private seq: number;

  constructor(options: NoteStoreOptions) {
    this.file = options.file;
    this.log = options.log;
    this.now = options.now ?? (() => Date.now());
    this.queue = Promise.resolve();
    this.cached = null;
    this.seq = 0;
  }

  /** 全部笔记（排序后的副本）。 */
  list(): Promise<NoteRecord[]> {
    return this.run(async () => {
      await this.ensureLoaded();
      return sortNotes(this.cached ?? []).map(cloneNote);
    });
  }

  /**
   * 每条待办挂了几篇笔记。
   *
   * `/todos` 用它给清单补 `noteCount`；没被任何笔记关联的待办不出现在结果里。
   *
   * @returns 待办 id → 笔记篇数。
   */
  countsByTodo(): Promise<Record<string, number>> {
    return this.run(async () => {
      await this.ensureLoaded();
      const counts: Record<string, number> = {};
      for (const note of this.cached ?? []) {
        if (note.todoId === null) continue;
        counts[note.todoId] = (counts[note.todoId] ?? 0) + 1;
      }
      return counts;
    });
  }

  /**
   * 新建一条。
   *
   * id 由时间戳 + 进程内序号生成：重启后时间戳不同，旧 id 不会撞。
   *
   * @param input - 已校验并归一化的字段（空标题已在路由层换成默认文案）。
   * @returns 落盘成功后的记录副本。
   */
  create(input: {
    title: string;
    body: string;
    category: string | null;
    todoId: string | null;
    isPinned: boolean;
  }): Promise<NoteRecord> {
    return this.run(async () => {
      await this.ensureLoaded();
      const at = this.now();
      this.seq += 1;
      const note: NoteRecord = {
        id: `note-${at.toString(36)}-${this.seq.toString(36)}`,
        title: input.title,
        body: input.body,
        category: input.category,
        isPinned: input.isPinned,
        // 新建一律不归档：归档是之后在详情里做的动作，不该由创建请求决定。
        isArchived: false,
        todoId: input.todoId,
        createdAt: at,
        updatedAt: at,
      };
      await this.persist([...(this.cached ?? []), note]);
      return cloneNote(note);
    });
  }

  /**
   * 更新一条。
   *
   * 只有真正写进来的字段会被改；`updatedAt` 一律推进（它是排序依据，也是「最近动过」的唯一信号）。
   *
   * @returns 更新后的记录；id 不存在返回 null。
   */
  update(id: string, patch: NotePatch): Promise<NoteRecord | null> {
    return this.run(async () => {
      await this.ensureLoaded();
      const list = this.cached ?? [];
      const index = list.findIndex((note) => note.id === id);
      if (index < 0) return null;
      const prev = list[index]!;
      const next: NoteRecord = { ...prev, updatedAt: this.now() };
      if (patch.title !== undefined) next.title = patch.title;
      if (patch.body !== undefined) next.body = patch.body;
      if (patch.category !== undefined) next.category = patch.category;
      if (patch.isPinned !== undefined) next.isPinned = patch.isPinned;
      if (patch.isArchived !== undefined) next.isArchived = patch.isArchived;
      if (patch.todoId !== undefined) next.todoId = patch.todoId;
      const updated = [...list];
      updated[index] = next;
      await this.persist(updated);
      return cloneNote(next);
    });
  }

  /**
   * 删除一条。
   *
   * @returns 删掉的条数；0 表示本来就没有（幂等，不当成错误）。
   */
  remove(id: string): Promise<number> {
    return this.run(async () => {
      await this.ensureLoaded();
      const list = this.cached ?? [];
      const next = list.filter((note) => note.id !== id);
      if (next.length === list.length) return 0;
      await this.persist(next);
      return 1;
    });
  }

  /**
   * 解除某条待办与全部笔记的关联（待办被删时调用）。
   *
   * 只清 `todoId`，**不推进 `updatedAt`**：笔记内容没变，删待办不是这篇笔记的修改，
   * 推进它会让列表顺序凭空空跳一次。没有任何笔记命中时不写盘。
   *
   * @param todoId - 被删除的待办 id。
   * @returns 受影响的笔记篇数。
   */
  detachTodo(todoId: string): Promise<number> {
    return this.run(async () => {
      await this.ensureLoaded();
      const list = this.cached ?? [];
      const next = list.map((note) => (note.todoId === todoId ? { ...note, todoId: null } : note));
      const detached = next.reduce((acc, note, i) => acc + (note === list[i] ? 0 : 1), 0);
      if (detached === 0) return 0;
      await this.persist(next);
      return detached;
    });
  }

  /** 队列：上一个任务结束后执行下一个；失败不影响后续任务。 */
  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.cached !== null) return;
    this.cached = await this.readDisk();
  }

  private async readDisk(): Promise<NoteRecord[]> {
    let raw: string;
    try {
      raw = await readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.log.warn?.(`[dsh-pet] 笔记文件读取失败，按空清单继续：${messageOf(error)}`);
      }
      return [];
    }
    try {
      return parseNoteFile(JSON.parse(raw));
    } catch (error) {
      // 读不懂的文件先挪走再按空清单跑：留着原路径的话，下一次写入会把它整个盖掉，等于删了用户的笔记。
      await this.quarantine(messageOf(error));
      return [];
    }
  }

  /**
   * 把读不懂的文件挪到旁边。
   *
   * 备份失败不再往上抛：读路径的契约是「拿不到就给空清单」，让路由去归一错误更糟。
   *
   * @param reason - 读失败的原因（进日志，不外泄）。
   */
  private async quarantine(reason: string): Promise<void> {
    const backup = `${this.file}.corrupt-${Date.now()}`;
    try {
      await rename(this.file, backup);
      this.log.warn?.(`[dsh-pet] 笔记文件不可用（${reason}），已备份到 ${backup}，本次按空清单继续`);
    } catch (error) {
      this.log.warn?.(`[dsh-pet] 笔记文件不可用（${reason}），备份失败：${messageOf(error)}`);
    }
  }

  /** 原子写：临时文件写完再 rename，进程中途退出不会留下半个 JSON。 */
  private async persist(next: readonly NoteRecord[]): Promise<void> {
    const file: NoteFile = { version: NOTE_FILE_VERSION, notes: [...next] };
    await mkdir(dirname(this.file), { recursive: true });
    const temp = this.file + '.tmp';
    await writeFile(temp, JSON.stringify(file, null, 2) + '\n', 'utf8');
    await rename(temp, this.file);
    this.cached = [...next];
  }
}
