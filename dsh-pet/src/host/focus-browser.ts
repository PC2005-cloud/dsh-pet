/**
 * web 模式下把浏览器窗口叫回前台（点系统通知时用）。
 *
 * 网页侧只有 `window.focus()`：Wayland 故意不提供跨应用激活协议，浏览器和别的应用都拿不到
 * 把前台窗口抢过来的权限。宿主进程跑在用户桌面会话里，能走 X11 EWMH 或 KDE KWin，所以这一步
 * 交给宿主做。实现直接复用 `runtime/electron-helper/linux-activate.js`，不在宿主侧重写第二份协议。
 * @module dsh-pet/src/host/focus-browser
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 唤起结论：`focused:false` 是结论不是异常，调用方一律按 200 处理。 */
export type FocusBrowserOutcome =
  | { readonly focused: true }
  | { readonly focused: false; readonly reason: 'unsupported' | 'module-missing' | 'not-focused' };

const require = createRequire(import.meta.url);

/**
 * 从起始目录向上找包里的 runtime 模块。
 *
 * 源码跑（`src/host/`）与构建后跑（`lib/index.js`）所在的深度不同，不能写死相对路径；
 * 以 `runtime/electron-helper/linux-activate.js` 为锚点向上找包根，最多 6 层。
 *
 * @param start - 起始目录（通常是当前模块所在目录）。
 * @returns 模块绝对路径；找不到时返回 undefined。
 */
export function locateLinuxActivate(start: string): string | undefined {
  let dir = start;
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(dir, 'runtime', 'electron-helper', 'linux-activate.js');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

/**
 * 把浏览器窗口叫回前台。
 *
 * @param platform - 仅测试注入；缺省取 `process.platform`。
 * @returns 仅 Linux 且激活成功时为 `{focused:true}`；其余给出具体原因，从不抛错。
 */
export async function focusBrowserWindow(platform: NodeJS.Platform = process.platform): Promise<FocusBrowserOutcome> {
  if (platform !== 'linux') return { focused: false, reason: 'unsupported' };
  const modulePath = locateLinuxActivate(dirname(fileURLToPath(import.meta.url)));
  if (!modulePath) return { focused: false, reason: 'module-missing' };
  const runtime = require(modulePath) as { activateLinuxBrowser?: () => Promise<boolean> };
  if (typeof runtime.activateLinuxBrowser !== 'function') return { focused: false, reason: 'module-missing' };
  const focused = await runtime.activateLinuxBrowser();
  return focused ? { focused: true } : { focused: false, reason: 'not-focused' };
}
