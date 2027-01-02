/**
 * 第三方工作目标：`GET /work-platforms` 列出已注册协议，`POST /open-work-target` 按 protocol 交给已注册处理器。
 *
 * 只解析协议与目标 ID，不解释具体协议；DSH 自己的触发继续走原有链路。
 * @module dsh-pet/src/host/routes/open-work-target
 */
import type { RouteResult } from '../http.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';

/** 打开工作目标路由：命中 `/open-work-target` 时给出应答。 */
export async function handleOpenWorkTargetRoutes(
  deps: PetRouteDeps,
  input: RouteInput,
): Promise<RouteResult | undefined> {
  if (input.rest === 'work-platforms') {
    if (input.method !== 'GET') return methodNotAllowed();
    return okResult({ ok: true, platforms: [...deps.listOpenWorkTargets().protocols] });
  }
  if (input.rest === 'open-work-target') {
    if (input.method !== 'POST') return methodNotAllowed();
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.body ?? '');
    } catch {
      return invalidJson();
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalidJson();
    const payload = parsed as { protocol?: unknown; id?: unknown };
    const protocol = typeof payload.protocol === 'string' ? payload.protocol.trim() : '';
    const id = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!protocol || !id) return failResult('bad-request', 'protocol 与 id 必填');
    const outcome = await deps.openWorkTarget(protocol, id);
    return outcome.ok ? okResult({ ok: true }) : failResult(outcome.reason, outcome.message);
  }
  return undefined;
}
