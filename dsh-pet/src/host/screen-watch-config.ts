/**
 * 看屏幕截图归档设置（`screen-watch.json` 的 `save` 段）：只保留 `enabled` 与 `dir` 两个开关/路径。
 * 配置文件沿用 `screen-watch.json` 这个名字，已有的 `save.dir` 继续生效。
 * @module dsh-pet/src/host/screen-watch-config
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

/** 设置文件名（位于插件数据根，即 `~/.dsh/dsh-pet/`）。 */
export const SCREEN_WATCH_FILE_NAME = 'screen-watch.json';

/** 看屏幕截图的默认归档目录：用户桌面下的独立文件夹，方便查看与手动删除。 */
export const SCREEN_WATCH_DEFAULT_DIR = join(homedir(), 'Desktop', '桌宠截图');

/** 截图归档的设置。 */
export interface ScreenWatchSaveConfig {
  /** 是否把每次看屏幕的截图另存到工作区。 */
  readonly enabled: boolean;
  /** 归档目录（绝对路径）。 */
  readonly dir: string;
}

/**
 * 解析截图归档设置：缺字段回默认；`enabled` 只有严格 false 才关；配置文件 JSON 非法时按「不归档」处理。
 */
export function screenWatchSaveOf(raw: string | undefined): ScreenWatchSaveConfig {
  const fallback: ScreenWatchSaveConfig = { enabled: true, dir: SCREEN_WATCH_DEFAULT_DIR };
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
