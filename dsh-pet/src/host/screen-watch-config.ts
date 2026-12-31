/**
 * 窥屏（自动看屏幕）设置文件 `screen-watch.json` 的读写：设置页开关只改 `auto.enabled`，
 * 其余字段（时间间隔、安静时段、截图尺寸…）原样保留；helper 每个周期重读同一份文件。
 *
 * 读口径与 helper 一致：文件不存在 / 空文件按默认开启；只有严格 `false` 才算关闭。
 * 写用临时文件 + 改名（原子替换），避免 helper 恰好读进半截 JSON。
 * @module dsh-pet/src/host/screen-watch-config
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** 设置文件名（位于插件数据根，即 `~/.dsh/dsh-pet/`）。 */
export const SCREEN_WATCH_FILE_NAME = 'screen-watch.json';

/** 看屏幕截图的默认归档目录：用户工作区里的独立文件夹，方便查看与手动删除。 */
export const SCREEN_WATCH_DEFAULT_DIR = join(homedir(), 'Desktop', '桌宠截图');

/** 默认设置；与 helper 的 DEFAULTS 同值。文件缺失时写盘从这一份起步。 */
export const SCREEN_WATCH_DEFAULTS = {
  auto: {
    enabled: true,
    minIntervalMinutes: 10,
    maxIntervalMinutes: 20,
    quietStart: '00:00',
    quietEnd: '07:00',
    maxIdleSeconds: 300,
    skipWhenUnchanged: true,
  },
  capture: { maxWidth: 1280, jpegQuality: 65 },
  save: { enabled: true, dir: SCREEN_WATCH_DEFAULT_DIR },
} as const;

/** 截图归档（工作区副本）的设置。 */
export interface ScreenWatchSaveConfig {
  /** 是否把每次看屏幕的截图另存到工作区。 */
  readonly enabled: boolean;
  /** 归档目录（绝对路径）。 */
  readonly dir: string;
}

/** 配置文件的对象形状：保留未知字段。 */
export type ScreenWatchSettings = {
  auto?: Record<string, unknown>;
  capture?: Record<string, unknown>;
  [key: string]: unknown;
};

/** 从 JSON 文本解析自动窥屏开关；缺文件 / 空文本按默认 true；JSON 非法时抛错。 */
export function screenWatchEnabledOf(raw: string | undefined): boolean {
  if (raw === undefined || raw.trim() === '') return true;
  const data: unknown = JSON.parse(raw);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return true;
  const auto = (data as { auto?: unknown }).auto;
  if (auto === null || typeof auto !== 'object' || Array.isArray(auto)) return true;
  return (auto as { enabled?: unknown }).enabled !== false;
}

/** 读取自动窥屏开关；文件不存在按默认 true；其余读盘错误原样抛出。 */
export async function readScreenWatchEnabled(file: string): Promise<boolean> {
  try {
    return screenWatchEnabledOf(await readFile(file, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw e;
  }
}

/** 合并出要写入的 JSON 文本：已有对象保留其它字段、只改 auto.enabled；缺文件 / 坏内容从默认值起步。 */
export function withScreenWatchEnabled(raw: string | undefined, enabled: boolean): string {
  let data: ScreenWatchSettings;
  if (raw !== undefined && raw.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(raw);
      data =
        parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as ScreenWatchSettings)
          : (structuredClone(SCREEN_WATCH_DEFAULTS) as ScreenWatchSettings);
    } catch {
      data = structuredClone(SCREEN_WATCH_DEFAULTS) as ScreenWatchSettings;
    }
  } else {
    data = structuredClone(SCREEN_WATCH_DEFAULTS) as ScreenWatchSettings;
  }
  const auto =
    data.auto !== null && typeof data.auto === 'object' && !Array.isArray(data.auto) ? data.auto : {};
  return JSON.stringify({ ...data, auto: { ...auto, enabled } }, null, 2) + '\n';
}

/** 写入自动窥屏开关（原子替换），返回写入后的值。 */
export async function writeScreenWatchEnabled(file: string, enabled: boolean): Promise<boolean> {
  let raw: string | undefined;
  try {
    raw = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  await mkdir(dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  await writeFile(tmp, withScreenWatchEnabled(raw, enabled), 'utf8');
  await rename(tmp, file);
  return enabled;
}

/**
 * 解析截图归档设置：缺字段回默认；`enabled` 只有严格 false 才关（旧配置里的 `maxDays` 等其它字段忽略）。
 * 配置文件 JSON 非法时按「不归档」处理（不往未知目录写文件）。
 */
export function screenWatchSaveOf(raw: string | undefined): ScreenWatchSaveConfig {
  const fallback: ScreenWatchSaveConfig = {
    enabled: true,
    dir: SCREEN_WATCH_DEFAULT_DIR,
  };
  if (raw === undefined || raw.trim() === '') return fallback;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ...fallback, enabled: false };
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return fallback;
  const save = (data as { save?: unknown }).save;
  if (save === null || typeof save !== 'object' || Array.isArray(save)) return fallback;
  const s = save as Record<string, unknown>;
  const dir = typeof s.dir === 'string' && s.dir.trim() !== '' ? s.dir.trim() : fallback.dir;
  return { enabled: s.enabled !== false, dir };
}
