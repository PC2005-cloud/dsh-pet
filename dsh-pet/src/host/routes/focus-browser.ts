/**
 * 浏览器窗口唤起：`POST /focus-browser`，web 模式下点系统通知时由浏览器半侧调用。
 *
 * 与 `/reveal` 的分工：`/reveal` 叫的是 DSH 桌面应用主窗口（`dsh://open`），只对桌面宿主有效；
 * 这条叫的是浏览器窗口（X11 EWMH / KDE KWin），只对 web 模式有意义。
 * 失败一律 `200 + focused:false`——这是结论不是协议错误（与 `/reveal` 同一口径）。
 * @module dsh-pet/src/host/routes/focus-browser
 */
import type { PetRouteDeps, RouteInput } from './types.ts';
import type { RouteResult } from '../http.ts';
import { focusBrowserWindow } from '../focus-browser.ts';
import { methodNotAllowed, okResult } from './result.ts';

/** 浏览器窗口唤起领域：未命中返回 undefined，命中返回应答。 */
export async function handleFocusBrowserRoutes(
  _deps: PetRouteDeps,
  input: RouteInput,
): Promise<RouteResult | undefined> {
  if (input.rest === 'focus-browser') {
    // 只有 POST：GET 会被浏览器预取/缓存，激活窗口有副作用，必须是显式动作。
    if (input.method !== 'POST') return methodNotAllowed();
    return okResult(await focusBrowserWindow());
  }
  return undefined;
}
