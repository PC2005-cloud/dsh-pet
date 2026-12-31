/**
 * 看屏幕（仅手动）：POST /glance?pet=&surface= 接收一帧屏幕截图（base64），
 * 交给宿主生成一句看屏回应并写进气泡（pets.<id>.say）。
 * GET /glance-shot?name= 取回归档在工作区的某张看屏幕截图（桌宠对话里回看用）。
 * 主人点右键菜单「看屏幕」或按 S 键触发，必须说一句；睡着时拒绝，不叫醒。
 *
 * 不写对话记忆、不配表情包；图片准入与 /chat 共用同一条路径（./image-admission）。
 * 依赖（PetRouteDeps）显式传入，模块内不读全局；仅保留一个进程内的「同宠物正在看」去重集。
 * @module dsh-pet/src/host/routes/glance
 */
import { readAllConfig } from '../config.ts';
import { archiveGlanceShot, discardGlanceAttachment, resolveGlanceArchivedFile } from '../glance-archive.ts';
import type { PetImageRef } from '../image-attachment.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import type { RouteResult } from '../http.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';
import { admitImage } from './image-admission.ts';

/** 同一只宠物同时只跑一次看屏生成（手动连点时直接拒，避免双份 token 与抢气泡）。 */
const inFlight = new Set<string>();

/** 看屏幕领域：未命中返回 undefined，命中返回应答。 */
export async function handleGlanceRoutes(deps: PetRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  const { body, method, rest, url } = input;
  if (rest === 'glance-shot') {
    if (method !== 'GET') return methodNotAllowed();
    const name = url.searchParams.get('name') ?? '';
    const found = await resolveGlanceArchivedFile(deps.userRoot, name);
    if (found === undefined) return { kind: 'text', status: 404, body: 'dsh-pet: glance shot not found' };
    return { kind: 'file', file: found.file, contentType: found.contentType };
  }
  if (rest !== 'glance') return undefined;
  if (method !== 'POST') return methodNotAllowed();

  let parsed: Record<string, unknown>;
  try {
    parsed = (JSON.parse(body ?? 'null') as Record<string, unknown> | null) ?? {};
  } catch {
    return invalidJson();
  }
  if (parsed.attachment === undefined) return failResult('bad-request', '缺少屏幕截图');

  try {
    const who = deps.requirePet(url.searchParams, () => readAllConfig(deps.configPaths), { surface: true });
    if (!who.ok) return who.res;
    const petId = who.petId;

    // 睡觉：不看屏幕，也不叫醒（主人要先叫醒她，再看）。
    if (deps.sleep.sleeping(petId)) return failResult('sleeping', '桌宠正在睡觉，先叫醒它');

    if (inFlight.has(petId)) return failResult('glance-busy', '正在看屏幕，稍等一下');
    inFlight.add(petId);
    let attachment: PetImageRef | undefined;
    let archivedName: string | undefined;
    try {
      const admitted = await admitImage(deps, parsed.attachment);
      if (!admitted.ok) return admitted.res;
      if (admitted.ref === undefined || admitted.bytes === undefined) return failResult('bad-request', '缺少屏幕截图');
      attachment = admitted.ref;

      // 先在工作区另存一份（方便主人查看/手动删），再交给模型；归档失败只记日志、不影响看屏幕本身。
      try {
        const archived = await archiveGlanceShot({ userRoot: deps.userRoot, bytes: admitted.bytes });
        if (archived.saved) {
          archivedName = archived.name;
          deps.log.info(`[dsh-pet] 看屏幕截图已存 ${archived.path}`);
        }
      } catch (e) {
        deps.log.warn('[dsh-pet] 看屏幕截图归档失败：' + (e instanceof Error ? e.message : String(e)));
      }

      const result = await deps.publishGlance(petId, admitted.ref, archivedName);
      if (!result.ok) return failResult(result.reason, result.message ?? '看屏幕失败');
      return okResult({
        ok: true,
        ...(result.text === undefined ? {} : { text: result.text }),
      });
    } finally {
      // 模型读完这一帧后附件库对象就没用了（引用不进会话/聊天记忆），用完即删，免得附件库越积越大。
      if (attachment !== undefined) await discardGlanceAttachment(deps.optionalService, attachment);
      inFlight.delete(petId);
    }
  } catch (e) {
    return failResult('generate-error', e instanceof Error ? e.message : String(e));
  }
}
