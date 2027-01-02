/**
 * 取图：把对话记忆里记下的图片引用读回成浏览器能显示的图；本地图片按本地前缀分流。
 *
 * 只校验 id 形状，把 DSH 引用交给附件服务、把本地引用交给本地图片目录——路径穿越无从谈起。
 * 不校验归属（id 是内容哈希、不可猜，服务只监听回环），也不做缩放（原图 + 缓存头，够用）。
 * 附件对象按 sha256 命名、没有扩展名，所以类型只能从文件头判断，不能从文件名猜。
 * @module dsh-pet/src/host/routes/attachment
 */
import { closeSync, existsSync, openSync, readSync } from 'node:fs';
import { IMAGE_HEAD_BYTES, imageTypeOf } from '../http.ts';
import type { PetImageLocator, PetImageSink } from '../image-attachment.ts';
import { localImageFilePath } from '../local-image-store.ts';
import { isDshImageId, isLocalImageId } from '../../shared/image-ids.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import type { RouteResult } from '../http.ts';

/** 取图领域：未命中返回 undefined，命中返回应答。 */
export async function handleAttachmentRoutes(deps: PetRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  const { method, rest, url } = input;
  if (rest === 'attachment') {
    if (method !== 'GET') return { kind: 'text', status: 405, body: 'dsh-pet: method not allowed' };
    const id = url.searchParams.get('id') ?? '';
    if (!isDshImageId(id) && !isLocalImageId(id)) {
      return { kind: 'text', status: 400, body: 'dsh-pet: invalid attachment id' };
    }
    const sink = deps.optionalService('attachments') as PetImageSink | undefined;
    // 本地图片优先按本地前缀分流；DSH 图片仍走附件服务，独立模式没有服务时返回 404。
    const file = isLocalImageId(id) ? locateLocal(deps, id) : locate(sink, id);
    if (file === undefined) return { kind: 'text', status: 404, body: 'dsh-pet: attachment not found' };
    const contentType = sniffImageType(file);
    if (contentType === undefined) {
      return { kind: 'text', status: 404, body: 'dsh-pet: attachment is not a displayable image' };
    }
    return { kind: 'file', file, contentType };
  }
  return undefined;
}

/** 用本地图片目录定位对象；没有用户数据根、路径非法或文件不存在都返回 undefined。 */
function locateLocal(deps: PetRouteDeps, id: string): string | undefined {
  if (typeof deps.userRoot !== 'string') return undefined;
  const file = localImageFilePath(deps.userRoot, id);
  return file !== undefined && existsSync(file) ? file : undefined;
}

/** 用附件服务定位对象；服务缺失、后端非文件式、引用非法或对象已被清掉都返回 undefined。 */
function locate(sink: PetImageSink | undefined, id: string): string | undefined {
  if (typeof sink?.imageHostPath !== 'function') return undefined;
  try {
    const file: string | undefined = sink.imageHostPath({ attachmentId: id } as PetImageLocator);
    return file !== undefined && existsSync(file) ? file : undefined;
  } catch {
    // 引用非法 / 后端拒绝：对客户端就是「图不存在」，不把内部错误文案漏出去
    return undefined;
  }
}

/** 按文件头判断图片类型；只认附件服务会存的四种，读不到或认不出返回 undefined。 */
function sniffImageType(file: string): string | undefined {
  try {
    const fd = openSync(file, 'r');
    try {
      const head = Buffer.alloc(IMAGE_HEAD_BYTES);
      return imageTypeOf(head, readSync(fd, head, 0, IMAGE_HEAD_BYTES, 0));
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined; // 读的瞬间被清理 / 权限不足：同样按不存在处理
  }
}
