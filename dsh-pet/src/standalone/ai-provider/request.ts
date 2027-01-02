/**
 * 请求解析与取消：把外部输入收成已校验的对象，并让模型调用可中止。
 *
 * 不发起网络请求；只负责解析与把 AbortSignal 接到 Promise 上。
 * 必须始终成立：解析失败必须有明确错误，不返回半成品。
 * @module dsh-pet/src/standalone/ai-provider/request
 */
import { type AiImage, type AiRequest } from '../ai-transport.ts';
import { readLocalImage } from '../../host/local-image-store.ts';
import { isLocalImageId } from '../../shared/image-ids.ts';
import { MAX_INPUT_CHARS, inputSchema, textBlock } from './limits.ts';

/**
 * 把调用方输入收敛为消息与可选的本次临时图片。
 * @param options - 调用方请求。
 * @param model - 当前选中的模型。
 * @param imageRoot - 本地图片根目录；缺省时不解析本地图片块。
 * @returns 规范化请求与可选的取消信号。
 * @throws 输入越界、角色顺序不合法或模型不匹配时抛出。
 */
export function parseRequest(
  options: unknown,
  model: string,
  imageRoot?: string,
): { request: AiRequest; signal?: AbortSignal } {
  const parsed = inputSchema.safeParse(options);
  if (!parsed.success || parsed.data.model !== model)
    throw new Error('Invalid standalone AI model selection or input.');
  const { data } = parsed;
  let localImage: AiImage | undefined;
  const messages = data.messages
    .map((message, index) => {
      const isLast = index === data.messages.length - 1;
      if (typeof message.content === 'string') return { role: message.role, content: message.content };
      const parts: string[] = [];
      for (const block of message.content) {
        if (typeof block !== 'object' || block === null || !('type' in block)) continue;
        if (block.type === 'text') {
          const result = textBlock.safeParse(block);
          if (!result.success) throw new Error('Invalid standalone AI text input.');
          parts.push(result.data.text);
          continue;
        }
        // 只有当前轮的用户图片会送给模型；历史图片与 DSH 来源元数据仍只保留文本。
        if (block.type !== 'image' || !isLast || message.role !== 'user') continue;
        const image = localImageOf(block, imageRoot);
        if (image === undefined) continue;
        if (localImage !== undefined) throw new Error('Invalid standalone AI image input.');
        localImage = image;
      }
      return { role: message.role, content: parts.join('') };
    })
    .filter((message) => message.content.trim().length > 0);
  const system = data.system ?? '';
  const size = system.length + messages.reduce((sum, message) => sum + message.content.length, 0);
  if (
    size > MAX_INPUT_CHARS ||
    messages.length === 0 ||
    messages[0].role !== 'user' ||
    messages[messages.length - 1]?.role !== 'user'
  ) {
    throw new Error('Standalone AI input is empty or exceeds limits.');
  }
  const image = data.inlineImage ?? localImage;
  return {
    request: {
      system,
      messages,
      ...(image === undefined ? {} : { image }),
    },
    signal: data.signal,
  };
}

/** 把当前轮图片块里的本地引用读成模型输入；不是本地引用或读取失败时返回 undefined。 */
function localImageOf(block: object, imageRoot: string | undefined): AiImage | undefined {
  if (imageRoot === undefined) return undefined;
  const attachment = 'attachment' in block ? (block as { attachment?: unknown }).attachment : undefined;
  if (typeof attachment !== 'object' || attachment === null) return undefined;
  const attachmentId =
    'attachmentId' in attachment ? (attachment as { attachmentId?: unknown }).attachmentId : undefined;
  if (typeof attachmentId !== 'string' || !isLocalImageId(attachmentId)) return undefined;
  const image = readLocalImage(imageRoot, attachmentId);
  if (image === undefined) return undefined;
  return { mediaType: image.mediaType, data: image.data.toString('base64') };
}

/** 让等待中的读取也能响应取消。 */
export function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('Standalone AI request cancelled.'));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Error('Standalone AI request cancelled.'));
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
