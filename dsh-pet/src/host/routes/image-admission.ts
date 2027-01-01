/**
 * 路由层图片准入：校验线上图片形状与大小，再交给 DSH 附件服务保存为 PetImageRef。
 * 不调用模型，也不决定失败时是拒绝还是降级；/chat 与 /whisper 共用。
 * @module dsh-pet/src/host/routes/image-admission
 */
import { parseImageAttachment, type PetImageRef, type PetImageSink } from '../image-attachment.ts';
import type { PetRouteDeps } from './types.ts';

/** 图片准入结论；`ref` 缺省表示这次请求没带图。 */
export type ImageAdmission =
  | { readonly ok: true; readonly ref?: PetImageRef }
  | { readonly ok: false; readonly reason: 'bad-request' | 'generate-error'; readonly message: string };

/**
 * 校验图片入参并交给宿主附件服务落盘。
 *
 * @param deps - 路由依赖（附件服务经 optionalService 软取，不进 inject）。
 * @param raw - 请求体里的 `attachment` 原始值；`undefined` 表示没传图。
 * @returns 已落盘的图片引用，或失败分类与文案。
 */
export async function admitImage(deps: PetRouteDeps, raw: unknown): Promise<ImageAdmission> {
  if (raw === undefined) return { ok: true };
  const parsed = parseImageAttachment(raw);
  if (!parsed.ok) return { ok: false, reason: 'bad-request', message: parsed.message };
  const sink = deps.optionalService('attachments') as PetImageSink | undefined;
  // 独立模式没有附件服务：图片能力直接不可用，不做假存储（契约见 API.md）。
  if (typeof sink?.saveImages !== 'function') {
    return { ok: false, reason: 'bad-request', message: '当前模式不支持图片（缺少附件服务）' };
  }
  const maxBytes = sink.imageLimits?.maxImageBytes;
  if (maxBytes !== undefined && parsed.bytes.length > maxBytes) {
    return { ok: false, reason: 'bad-request', message: `图片过大（上限 ${maxBytes} 字节，请压缩或降低分辨率）` };
  }
  try {
    const [ref] = await sink.saveImages([{ data: parsed.bytes, mediaType: parsed.mediaType }]);
    if (ref === undefined) return { ok: false, reason: 'generate-error', message: '附件服务未返回图片引用' };
    return { ok: true, ref };
  } catch (e) {
    return { ok: false, reason: 'generate-error', message: e instanceof Error ? e.message : String(e) };
  }
}
