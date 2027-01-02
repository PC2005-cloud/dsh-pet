/**
 * 路由层图片准入：校验线上图片形状与大小；DSH 模式交给附件服务保存为 PetImageRef，
 * 独立模式的聊天保存到本地图片目录，碎碎念仍可在无附件服务时返回本次内存图片。
 * 不调用模型，也不决定失败时是拒绝还是降级；/chat 与 /whisper 共用。
 * @module dsh-pet/src/host/routes/image-admission
 */
import { parseImageAttachment, type PetImageData, type PetImageRef, type PetImageSink } from '../image-attachment.ts';
import { saveLocalImages } from '../local-image-store.ts';
import type { PetRouteDeps } from './types.ts';

/** 图片准入结论；`ref` / `inline` 都缺省表示这次请求没带图。 */
export type ImageAdmission =
  | { readonly ok: true; readonly ref?: PetImageRef; readonly inline?: PetImageData }
  | { readonly ok: false; readonly reason: 'bad-request' | 'generate-error'; readonly message: string };

/** 图片准入选项。 */
export interface ImageAdmissionOptions {
  /** 无附件服务时允许返回内存图片；只有独立模式的碎碎念会打开。 */
  readonly allowInline?: boolean;
  /** 无附件服务时允许保存到本地图片目录；只有独立模式的聊天会打开。 */
  readonly allowLocal?: boolean;
}

/**
 * 校验图片入参并按模式落盘或返回内存图片。
 *
 * @param deps - 路由依赖（附件服务经 optionalService 软取，不进 inject）。
 * @param raw - 请求体里的 `attachment` 原始值；`undefined` 表示没传图。
 * @param options - 独立模式图片准入开关（聊天本地存储 / 碎碎念内存图片）。
 * @returns 已落盘的图片引用，或失败分类与文案。
 */
export async function admitImage(
  deps: PetRouteDeps,
  raw: unknown,
  options: ImageAdmissionOptions = {},
): Promise<ImageAdmission> {
  if (raw === undefined) return { ok: true };
  const parsed = parseImageAttachment(raw);
  if (!parsed.ok) return { ok: false, reason: 'bad-request', message: parsed.message };
  const sink = deps.optionalService('attachments') as PetImageSink | undefined;
  if (typeof sink?.saveImages !== 'function') {
    if (options.allowLocal === true && deps.optionalService('standaloneAi') !== undefined) {
      try {
        const [ref] = await saveLocalImages(deps.userRoot, [{ data: parsed.bytes, mediaType: parsed.mediaType }]);
        if (ref === undefined) return { ok: false, reason: 'generate-error', message: '本地图片存储未返回引用' };
        return { ok: true, ref };
      } catch (e) {
        return { ok: false, reason: 'generate-error', message: e instanceof Error ? e.message : String(e) };
      }
    }
    if (options.allowInline === true && deps.optionalService('standaloneAi') !== undefined) {
      return {
        ok: true,
        inline: { mediaType: parsed.mediaType, data: Buffer.from(parsed.bytes).toString('base64') },
      };
    }
    // 独立模式主聊天没有附件服务：图片能力直接不可用，不做假存储。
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
