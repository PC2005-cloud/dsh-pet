/**
 * 窥屏模式设置：`GET /screen-watch` 读自动窥屏开关，`POST /screen-watch { enabled }` 写
 * `screen-watch.json` 的 `auto.enabled`（helper 每个周期重读，无需重启）。
 *
 * 与 /config 同级：设置页用、不绑定某只宠物；写操作只有自动窥屏开关，不碰时间间隔等其它字段。
 * 依赖（PetRouteDeps）显式传入，模块内不读全局。
 * @module dsh-pet/src/host/routes/screen-watch
 */
import { join } from 'node:path';
import {
  SCREEN_WATCH_FILE_NAME,
  readScreenWatchEnabled,
  writeScreenWatchEnabled,
} from '../screen-watch-config.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import type { RouteResult } from '../http.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';

/** 窥屏设置领域：未命中返回 undefined，命中返回应答。 */
export async function handleScreenWatchRoutes(deps: PetRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  const { body, method, rest } = input;
  if (rest !== 'screen-watch') return undefined;
  if (method !== 'GET' && method !== 'POST') return methodNotAllowed();

  const file = join(deps.userRoot, SCREEN_WATCH_FILE_NAME);
  if (method === 'GET') {
    try {
      return okResult({ ok: true, enabled: await readScreenWatchEnabled(file) });
    } catch (e) {
      return failResult('generate-error', e instanceof Error ? e.message : String(e));
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body ?? 'null');
  } catch {
    return invalidJson();
  }
  const enabled =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as { enabled?: unknown }).enabled
      : undefined;
  if (typeof enabled !== 'boolean') return failResult('bad-request', 'enabled 必须是布尔值');
  try {
    return okResult({ ok: true, enabled: await writeScreenWatchEnabled(file, enabled) });
  } catch (e) {
    return failResult('generate-error', e instanceof Error ? e.message : String(e));
  }
}
