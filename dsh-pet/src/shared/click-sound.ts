/** 点击音效文件名、显示名与播放地址的共享规则。 */

/** 内置点击音效；配置值非法或缺省时回落到它。 */
export const DEFAULT_CLICK_SOUND_NAME = 'click-duck.wav';

const CLICK_SOUND_EXTENSIONS = ['.wav', '.mp3', '.ogg', '.m4a'] as const;

/**
 * 是否为可直接使用的点击音效文件名。
 *
 * @param value - 配置值或目录项名称；只接受单段文件名，不接受路径。
 * @returns 允许的扩展名且不含路径分隔符时为 true。
 */
export function isClickSoundFileName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.startsWith('.')) return false;
  if (/[\\/]/.test(value)) return false;
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) < 32) return false;
  }
  const dot = value.lastIndexOf('.');
  if (dot <= 0) return false;
  return (CLICK_SOUND_EXTENSIONS as readonly string[]).includes(value.slice(dot).toLowerCase());
}

/**
 * 下拉框里显示的文件名：去掉最后一个扩展名，不改写原名。
 *
 * @param fileName - 目录扫描得到的音效文件名。
 * @returns 去掉扩展名后的显示文本。
 */
export function clickSoundDisplayName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/**
 * 点击音效的播放地址；非法或缺省文件名回落到内置音效。
 *
 * @param base - 已含插件前缀的地址（网页端是 ROUTE_PATH，桌面端由 BASE 传入）。
 * @param fileName - 配置里的文件名。
 * @returns 可直接赋给 Audio.src 的绝对或同源地址。
 */
export function clickSoundUrl(base: string, fileName: unknown): string {
  const name = isClickSoundFileName(fileName) ? fileName : DEFAULT_CLICK_SOUND_NAME;
  return base + '/sound/' + encodeURIComponent(name);
}
