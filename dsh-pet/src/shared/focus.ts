/**
 * 叫窗口与「打开软件」去向的共享判定：桌面 helper 与浏览器半侧共用同一份。
 * 只做判定与一次 POST，不持有状态；宿主侧实现见 host/reveal.ts。
 * @module dsh-pet/src/shared/focus
 */

/**
 * 菜单首项与 Ctrl+点击的去向。
 *
 * @param openTarget - 宿主形态；与 helper 的 `DSH_PET_OPEN_TARGET` 三态一致。
 * @returns `reveal` 表示请宿主唤窗口，`site` 表示把已鉴权地址交给系统浏览器。
 */
export function chooseOpenAction(openTarget: 'desktop' | 'standalone' | 'web'): 'reveal' | 'site' {
  return openTarget === 'desktop' ? 'reveal' : 'site';
}

/**
 * `/reveal` 的应答是否算「窗口已（被）唤起」。
 *
 * 宿主把「本该做但没做成」也回 200（`revealed:false`，例如 spawn 失败）：只看状态码会把失败当成功。
 *
 * @param status - HTTP 状态码。
 * @param body - 已解析的 JSON；解析失败时传 `undefined`。
 * @returns 仅当 2xx 且 `revealed === true` 时为 true。
 */
export function revealSucceeded(status: number, body: unknown): boolean {
  if (status < 200 || status >= 300) return false;
  return typeof body === 'object' && body !== null && (body as { revealed?: unknown }).revealed === true;
}

/**
 * 请宿主把窗口叫回前台。
 *
 * 失败不抛：窗口没被点亮不该连累刚刚切好的会话，调用方也不需要为它分支。
 *
 * @param routePath - 宿主路由前缀（浏览器侧 `ROUTE_PATH`，桌面 helper 侧为 `BASE`）。
 * @returns 宿主是否确认已经唤起。
 */
export async function revealHost(routePath: string): Promise<boolean> {
  try {
    const response = await fetch(routePath + '/reveal', { method: 'POST' });
    const body: unknown = await response.json().catch(() => undefined);
    return revealSucceeded(response.status, body);
  } catch {
    // 网络层失败（旧版宿主没有该路由）与「没做成」同一处理：调用方不需要区分。
    return false;
  }
}
