/**
 * 桌面窗口唤起：`POST /reveal`，点系统通知、右键「打开软件」、点工作状态气泡都调它。
 *
 * 语义是「把宿主主窗口叫回前台」而不是「把某个窗口句柄置顶」：为什么不自己调窗口 API、
 * 唤起协议名为什么要可配，见 ../reveal.ts 的模块头。
 *
 * 非桌面宿主（`dsh web` / 独立模式）回 `revealed:false, reason:"not-desktop"`，spawn 失败回
 * `reason:"spawn-failed"`；两者都是 200——这是结论不是协议错误（与 `/pet-display` 的动作端点口径一致）。
 * @module dsh-pet/src/host/routes/reveal
 */
import type { PetRouteDeps, RouteInput } from './types.ts';
import type { RouteResult } from '../http.ts';
import { readAllConfig } from '../config.ts';
import { revealDesktopWindow } from '../reveal.ts';
import { methodNotAllowed, okResult } from './result.ts';

/**
 * 唤起协议名：成品配置的 `main.revealScheme` 是唯一真源。
 *
 * @param deps - 路由依赖（用到配置路径）。
 * @returns 协议名；配置读不出来时给 undefined，由唤起侧按缺省处理。
 */
function revealSchemeOf(deps: PetRouteDeps): string | undefined {
  try {
    const scheme = readAllConfig(deps.configPaths).main?.revealScheme;
    return typeof scheme === 'string' ? scheme : undefined;
  } catch {
    // 配置读取失败＝安装损坏；唤起仍按缺省协议走，不把一次读盘故障变成 POST 失败。
    return undefined;
  }
}

/** 桌面窗口唤起领域：未命中返回 undefined，命中返回应答。 */
export async function handleRevealRoutes(deps: PetRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  if (input.rest === 'reveal') {
    // 只有 POST：GET 会被浏览器预取/缓存，唤起窗口有副作用，必须是显式动作。
    if (input.method !== 'POST') return methodNotAllowed();
    const outcome = await revealDesktopWindow(revealSchemeOf(deps), deps.log);
    if (outcome.revealed) return okResult({ revealed: true });
    return okResult({ revealed: false, reason: outcome.reason });
  }
  return undefined;
}
