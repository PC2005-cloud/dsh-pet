/**
 * 点击音效文件目录：列出包内与用户可选文件，并按用户优先解析播放文件。
 *
 * 只读扫描，不创建目录、不写文件；两个目录都只认第一层的受支持普通文件。
 * @module dsh-pet/src/host/click-sounds
 */
import { lstatSync, readdirSync } from 'node:fs';
import { isClickSoundFileName } from '../shared/click-sound.ts';
import { resolveExisting } from './http.ts';

/** 一个目录下受支持的普通音效文件，按文件名排序。 */
function soundFilesIn(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && isClickSoundFileName(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/**
 * 列出下拉框可选的音效文件名：内置在前，用户新增在后；同名只出现一次。
 *
 * @param userDir - 用户音效目录。
 * @param packageDir - 包内音效目录。
 * @returns 纯文件名数组，不带路径与来源前缀。
 */
export function listClickSoundFiles(userDir: string, packageDir: string): string[] {
  const builtin = soundFilesIn(packageDir);
  const seen = new Set(builtin);
  const extra = soundFilesIn(userDir).filter((name) => !seen.has(name));
  return [...builtin, ...extra];
}

/**
 * 解析播放文件：先查用户目录，再查包内目录。
 *
 * @param userDir - 用户音效目录。
 * @param packageDir - 包内音效目录。
 * @param fileName - URL 中解出的音效文件名。
 * @returns 命中的普通文件绝对路径；文件名非法或两边都没有时返回 undefined。
 */
export function resolveClickSoundFile(userDir: string, packageDir: string, fileName: string): string | undefined {
  if (!isClickSoundFileName(fileName)) return undefined;
  for (const dir of [userDir, packageDir]) {
    const found = resolveExisting(dir, fileName);
    if (found === undefined) continue;
    try {
      if (lstatSync(found).isFile()) return found;
    } catch {
      // 目录项在读与 stat 之间被删掉：继续查下一个目录。
    }
  }
  return undefined;
}
