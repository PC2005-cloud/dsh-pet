/**
 * 请 Helper 自己优雅退出：POST 到它 bridge 回调服务器上的 /quit。
 *
 * 为什么需要（托盘幽灵图标）：Windows 上 `child.kill()` 走 TerminateProcess，信号到不了 JS，
 * helper 的 before-quit 不会执行，托盘图标也就没人调 NIM_DELETE 删掉——通知区留一个
 * 「鼠标划过才消失」的图标。宿主改 display / 保存配置都会重启 helper，重启几次就多几个。
 * 先请它自己退，before-quit 里的 tray.destroy() 才有机会跑；请求失败再退回硬杀。
 * @module dsh-pet/src/host/helper/quit
 */

/** 回调服务器只认 /respond 与 /quit，其余 404 */
export const HELPER_QUIT_PATH = '/quit';

/** 请求超时：本地回环正常是毫秒级；发不出去也不影响调用方后续的 kill */
export const HELPER_QUIT_REQUEST_MS = 1000;

/** 发出 /quit 后等它自己退的宽限；超时直接硬杀，配置保存不能被拖住 */
export const HELPER_QUIT_WAIT_MS = 1500;

/** `/respond` 回调地址 → `/quit` 请求地址；形状不对时原样返回（请求会失败，由调用方兜底）。 */
export function quitUrlOf(callbackUrl: string): string {
  return callbackUrl.endsWith('/respond')
    ? `${callbackUrl.slice(0, -'/respond'.length)}${HELPER_QUIT_PATH}`
    : callbackUrl;
}

/** 请求参数；`fetchImpl` 只为测试注入，生产走全局 fetch。 */
export interface HelperQuitOptions {
  callbackUrl?: string;
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * 请求 helper 优雅退出。
 *
 * @returns 是否被受理（2xx）。没有回调地址、没有令牌、网络失败一律 false——调用方据此决定要不要硬杀。
 */
export async function requestHelperQuit(options: HelperQuitOptions): Promise<boolean> {
  const { callbackUrl, token, timeoutMs = HELPER_QUIT_REQUEST_MS, fetchImpl } = options;
  // 令牌是唯一凭据：没有它就等于允许本机任何进程随手关掉桌宠，宁可不请退直接硬杀
  if (!callbackUrl || !token) return false;
  try {
    const resp = await (fetchImpl ?? fetch)(quitUrlOf(callbackUrl), {
      method: 'POST',
      headers: { 'x-dsh-pet-helper-token': token },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return resp.ok;
  } catch {
    // 端口还没起好、进程已经退了、回调服务器被防火墙拦了：都交给调用方的 kill 兜底
    return false;
  }
}
