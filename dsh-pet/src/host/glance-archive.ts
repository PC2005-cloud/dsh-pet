/**
 * 看屏幕截图归档：每次 glance 把收到的截图另存一份到工作区目录（`screen-watch.json` 的 `save.*`），
 * 文件名 `<YYYY-MM-DD>_<HHMMSS>_<auto|manual>.<ext>`；不做自动清理（截图保留到用户自己删）。
 * 另提供 discardGlanceAttachment：模型读完这一帧后，把本次 glance 在 DSH 附件库落下的对象删掉，
 * 避免附件库（DSH 从不自动清理）无限累积截图。
 * @module dsh-pet/src/host/glance-archive
 */
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { PetImageRef, PetImageSink } from './image-attachment.ts';
import { SCREEN_WATCH_FILE_NAME, screenWatchSaveOf } from './screen-watch-config.ts';

/** 本功能写出的归档文件名规则：<日期>_<时分秒>[_序号]_<auto|manual>.<ext>。 */
const ARCHIVE_NAME = /^\d{4}-\d{2}-\d{2}_\d{6}(?:-\d+)?_(?:auto|manual)\.(?:jpg|jpeg|png|webp|gif)$/i;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * 归档文件名的时间戳部分（本地时间）。
 *
 * @param now - 时刻。
 * @returns 形如 `2026-12-31_225530`。
 */
export function archiveStamp(now: Date): string {
  return (
    now.getFullYear() +
    '-' +
    pad2(now.getMonth() + 1) +
    '-' +
    pad2(now.getDate()) +
    '_' +
    pad2(now.getHours()) +
    pad2(now.getMinutes()) +
    pad2(now.getSeconds())
  );
}

/**
 * 按字节魔数挑扩展名（glance 的截图是 JPEG；测试/其它来源可能是 PNG/WebP/GIF）。
 *
 * @param bytes - 图片原始字节。
 * @returns 扩展名（不带点）；认不出时用 jpg 兜底（内容仍是原字节）。
 */
export function archiveExtOf(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'gif';
  return 'jpg';
}

/** 一次归档的结果。 */
export interface GlanceArchiveResult {
  readonly saved: boolean;
  readonly path?: string;
  /** 归档文件名（不含目录）——消息历史记这个，回看时按它取图。 */
  readonly name?: string;
}

/** 归档这次看屏幕的截图；`save.enabled=false` 或配置 JSON 写坏时不动，返回 saved:false。 */
export async function archiveGlanceShot(opts: {
  userRoot: string;
  bytes: Uint8Array;
  trigger: 'auto' | 'manual';
  now?: Date;
}): Promise<GlanceArchiveResult> {
  let raw: string | undefined;
  try {
    raw = await readFile(join(opts.userRoot, SCREEN_WATCH_FILE_NAME), 'utf8');
  } catch {
    raw = undefined; // 缺文件用默认配置；其它读错也按默认处理，不让归档失败拖垮看屏幕
  }
  const conf = screenWatchSaveOf(raw);
  if (!conf.enabled) return { saved: false };
  const now = opts.now ?? new Date();
  await mkdir(conf.dir, { recursive: true });
  const ext = archiveExtOf(opts.bytes);
  const base = archiveStamp(now) + '_' + opts.trigger;
  let path = '';
  let name = '';
  for (let i = 0; i < 50; i += 1) {
    const candidateName = i === 0 ? base + '.' + ext : base + '-' + (i + 1) + '.' + ext;
    const candidate = join(conf.dir, candidateName);
    try {
      await writeFile(candidate, opts.bytes, { flag: 'wx' });
      path = candidate;
      name = candidateName;
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  if (path === '') throw new Error('归档文件名冲突过多');
  return { saved: true, path, name };
}

/** 归档图片扩展名 → Content-Type（文件名已被 ARCHIVE_NAME 限定在这四种）。 */
const ARCHIVE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

/** 消息历史里的截图引用解析结果。 */
export interface GlanceArchivedFile {
  readonly file: string;
  readonly contentType: string;
}

/**
 * 按归档文件名找回工作区里的看屏幕截图（`GET /glance-shot?name=` 用）。
 *
 * 只认本功能写出的命名规则（`<日期>_<时分秒>[-序号]_<auto|manual>.<ext>`），
 * 名字必须是不带路径的纯文件名，目录取 `screen-watch.json` 的 `save.dir`（缺省回默认目录）。
 * 是否还允许归档不影响已存的图：关掉开关后旧历史里的图照样能看。
 *
 * @returns 文件绝对路径与 Content-Type；名字非法、文件不存在或不是普通文件时 undefined。
 */
export async function resolveGlanceArchivedFile(
  userRoot: string,
  name: string,
): Promise<GlanceArchivedFile | undefined> {
  if (!ARCHIVE_NAME.test(name) || basename(name) !== name) return undefined;
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const contentType = ARCHIVE_CONTENT_TYPES[ext];
  if (contentType === undefined) return undefined;
  let raw: string | undefined;
  try {
    raw = await readFile(join(userRoot, SCREEN_WATCH_FILE_NAME), 'utf8');
  } catch {
    raw = undefined;
  }
  const dir = screenWatchSaveOf(raw).dir;
  const file = join(dir, name);
  try {
    const info = await stat(file);
    if (!info.isFile()) return undefined;
  } catch {
    return undefined;
  }
  return { file, contentType };
}

/**
 * 删除一张看屏幕归档截图（删除看屏幕记录 / 清空历史时调用）。
 *
 * 与回看走同一套校验：只认本功能写出的归档文件名、只碰 `save.dir` 里的那个普通文件，
 * 绝不按任意路径删除。文件本来就不在（或已被手动删掉）返回 false，不算失败。
 *
 * @returns 真的删掉了文件为 true；名字非法、不存在或不是普通文件为 false。
 */
export async function deleteGlanceArchivedFile(userRoot: string, name: string): Promise<boolean> {
  const found = await resolveGlanceArchivedFile(userRoot, name);
  if (found === undefined) return false;
  try {
    await unlink(found.file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

/**
 * 删掉本次 glance 在 DSH 附件库落下的图片对象。模型已读完、引用也不存进会话/聊天记忆，
 * 该对象不会再有合法读者；删除失败不抛（不影响看屏幕结果）。
 *
 * 注意：附件库按内容哈希去重。若同一份字节恰好已被会话里的其它附件引用（屏幕截图几乎不会），
 * 那一份也会随对象删除而失效。
 */
export async function discardGlanceAttachment(
  optionalService: (name: string) => unknown,
  ref: PetImageRef,
): Promise<boolean> {
  try {
    const sink = optionalService('attachments') as PetImageSink | undefined;
    if (typeof sink?.imageHostPath !== 'function') return false;
    const path = sink.imageHostPath(ref);
    if (typeof path !== 'string' || path === '') return false;
    await unlink(path);
    return true;
  } catch {
    return false;
  }
}
