/**
 * 带图请求的图片准入：校验 attachment 的形状、大小并交给宿主附件服务落盘。
 *
 * /chat 与 /glance 共用同一条路径；`ref` 缺省表示这次请求没带图。
 * 依赖（PetRouteDeps）显式传入，模块内不读全局、不建状态。
 * @module dsh-pet/src/host/routes/image-admission
 */
import {
  parseImageAttachment,
  type PetImageMediaType,
  type PetImageRef,
  type PetImageSink,
} from '../image-attachment.ts';
import type { PetRouteDeps } from './types.ts';
import type { RouteResult } from '../http.ts';
import { failResult } from './result.ts';

/** 图片准入结论；`ref` 缺省表示这次请求没带图。 */
export type ImageAdmission =
  | {
      readonly ok: true;
      readonly ref?: PetImageRef;
      /** 原始上传字节与媒体类型（未规范化前）；/glance 的本地归档用。缺省表示这次没带图。 */
      readonly bytes?: Uint8Array;
      readonly mediaType?: PetImageMediaType;
    }
  | { readonly ok: false; readonly res: RouteResult };

/**
 * 校验图片入参并交给宿主附件服务落盘。
 *
 * @param deps - 路由依赖（附件服务经 optionalService 软取，不进 inject）。
 * @param raw - 请求体里的 `attachment` 原始值；`undefined` 表示没传图。
 * @returns 已落盘的图片引用，或可直接返回的失败应答。
 */
export async function admitImage(deps: PetRouteDeps, raw: unknown): Promise<ImageAdmission> {
  if (raw === undefined) return { ok: true };
  const parsed = parseImageAttachment(raw);
  if (!parsed.ok) return { ok: false, res: failResult('bad-request', parsed.message) };
  const sink = deps.optionalService('attachments') as PetImageSink | undefined;
  // 独立模式没有附件服务：图片能力直接不可用，不做假存储（契约见 API.md）
  if (typeof sink?.saveImages !== 'function') {
    return { ok: false, res: failResult('bad-request', '当前模式不支持图片（缺少附件服务）') };
  }
  const maxBytes = sink.imageLimits?.maxImageBytes;
  if (maxBytes !== undefined && parsed.bytes.length > maxBytes) {
    return { ok: false, res: failResult('bad-request', `图片过大（上限 ${maxBytes} 字节，请压缩或降低分辨率）`) };
  }
  try {
    const [ref] = await sink.saveImages([{ data: parsed.bytes, mediaType: parsed.mediaType }]);
    if (ref === undefined) return { ok: false, res: failResult('generate-error', '附件服务未返回图片引用') };
    return { ok: true, ref, bytes: parsed.bytes, mediaType: parsed.mediaType };
  } catch (e) {
    // 存储失败不是调用方的参数问题：回 generate-error，避免被当成 bad-request 而排错方向
    return { ok: false, res: failResult('generate-error', e instanceof Error ? e.message : String(e)) };
  }
}
