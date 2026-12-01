/**
 * 客户端可见性上报（POST /presence）：浏览器与桌面 Helper 在页面可见/隐藏时各发一拍心跳。
 *
 * 只登记、不生成：登记结果由 `plugin/loops` 决定要不要暂停碎碎念与梦话。
 * 请求体是 `{ client, surface, visible }`；client 是页面生命周期内稳定的随机 id，
 * 多标签页/多桌面窗各自的登记互不覆盖。
 *
 * @module dsh-pet/src/host/routes/presence
 */
import type { RouteResult } from '../http.ts';
import { PRESENCE_TTL_MS, type PresenceSurface } from '../presence.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import { invalidJson, methodNotAllowed, okResult, payloadTooLarge } from './result.ts';

/** 请求体上限：三个短字段，4 KB 已经非常宽松。 */
const BODY_MAX = 4 * 1024;

/** client id 上限：随机串通常 36 字符，留一倍余量。 */
const CLIENT_MAX = 64;

/** 允许的上报来源。 */
const SURFACES: readonly PresenceSurface[] = ['web', 'desktop'];

/**
 * 处理 /presence。
 *
 * @param deps - 路由依赖（可见性登记表）。
 * @param input - 已解析的请求。
 * @returns 命中时给出应答；不是 /presence 时返回 undefined。
 */
export async function handlePresenceRoutes(deps: PetRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  // 写成 `rest ===` 的正向形式：openapi 校验脚本按这个字面量对齐路由文档。
  const isPresence = input.rest === 'presence';
  if (!isPresence) return undefined;
  if (input.method !== 'POST') return methodNotAllowed();
  if (Buffer.byteLength(input.body ?? '', 'utf8') > BODY_MAX) return payloadTooLarge();

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.body ?? '');
  } catch {
    return invalidJson();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalidJson();
  const body = parsed as { client?: unknown; surface?: unknown; visible?: unknown };
  const client = typeof body.client === 'string' ? body.client.trim() : '';
  if (client === '' || client.length > CLIENT_MAX) {
    return invalidJson('client 必须是 1–64 字符的字符串');
  }
  const surface = body.surface;
  if (typeof surface !== 'string' || !SURFACES.includes(surface as PresenceSurface)) {
    return invalidJson(`surface 必须是 ${SURFACES.join(' / ')} 之一`);
  }
  if (typeof body.visible !== 'boolean') return invalidJson('visible 必须是布尔值');

  deps.presence.report(client, surface as PresenceSurface, body.visible);
  return okResult({ ok: true, ttlMs: PRESENCE_TTL_MS, ...deps.presence.snapshot() });
}
