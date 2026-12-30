/**
 * 缺失动画下载动作：`POST /anim-download`，转发给宿主下载服务。
 *
 * 不带参数与请求体；完整性检查、下载、解压和不覆盖规则都由服务负责。
 * @module dsh-pet/src/host/routes/anim-download
 */
import type { RouteResult } from '../http.ts';
import { failResult, methodNotAllowed, okResult } from './result.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';

/** 动画下载路由：命中 `/anim-download` 时给出应答。 */
export async function handleAnimDownloadRoutes(
  deps: PetRouteDeps,
  input: RouteInput,
): Promise<RouteResult | undefined> {
  // 正向分支而不是反向返回：check-openapi 只扫描正向的 rest 等值判断。
  if (input.rest === 'anim-download') {
    if (input.method !== 'POST') return methodNotAllowed();
    const result = await deps.downloadAnimations();
    return result.ok ? okResult(result) : failResult(result.reason, result.message);
  }
  return undefined;
}
