/**
 * 碎碎念请求的发送编排：按显示端开关决定是否截图，把截图随 `/whisper` 一起送出；指定固定配图时不截图。
 * 截图函数由调用端注入（网页端与桌面 helper 各用自己的现成实现）；失败只退回不带截图的请求。
 * 不负责附件落盘与模型生成；这两件事仍由宿主 `/whisper` 处理。
 * @module dsh-pet/src/shared/whisper-send
 */
import type { EncodedImage } from './chat/encode.ts';
import { ROUTE_PATH } from './constants.ts';
import { postAction } from './state.ts';

/** 发一次碎碎念请求所需的显示端参数。 */
export interface WhisperSendOptions {
  /** 目标宠物 id。 */
  readonly petId: string;
  /** 发起这次碎碎念的显示端。 */
  readonly surface: 'web' | 'desktop';
  /** 周期触发时为 `whisper`；缺省按宿主的手动语义处理。 */
  readonly kind?: 'manual' | 'whisper';
  /** 指定表情包名称（手动配图菜单使用）；指定后走固定配图路线，本次不截图。 */
  readonly image?: string;
  /** 这只宠物当前是否开启屏幕截图；指定固定配图时忽略。 */
  readonly screenshotEnabled: boolean;
  /** 显示端现成的截图函数。 */
  readonly capture: () => Promise<EncodedImage>;
  /** 警告输出；截图失败或请求失败时使用。 */
  readonly warn: (message: string) => void;
  /** 碎碎念端点；缺省为同源 `/whisper`，桌面 helper 传 bridge 绝对地址。 */
  readonly url?: string;
}

/**
 * 发一次碎碎念请求。
 *
 * 截图开启且没有指定固定配图时，先调用显示端的截图函数；截图抛错不阻断请求，仍按不带截图发送。
 * 固定配图路线不截图，截图函数不会被调用。
 * 调用方必须在点击或状态回调中同步调用，浏览器截图才能保留用户手势。
 *
 * @param options - 宠物、显示端、配图选择与截图能力。
 * @returns 请求已发出；业务失败只通过 `warn` 留痕，不以拒绝表示。
 */
export async function requestWhisper(options: WhisperSendOptions): Promise<void> {
  let attachment: { mediaType: EncodedImage['mediaType']; data: string } | undefined;
  if (options.screenshotEnabled && options.image === undefined) {
    try {
      const shot = await options.capture();
      attachment = { mediaType: shot.mediaType, data: shot.base64 };
    } catch (error) {
      options.warn(
        '[dsh-pet] 碎碎念截图失败，本次不带截图继续：' + (error instanceof Error ? error.message : String(error)),
      );
    }
  }
  const image = options.image === undefined ? '' : '&image=' + encodeURIComponent(options.image);
  const kind = options.kind === undefined ? '' : '&kind=' + options.kind;
  const ok = await postAction(
    (options.url ?? ROUTE_PATH + '/whisper') +
      '?pet=' +
      encodeURIComponent(options.petId) +
      '&surface=' +
      options.surface +
      image +
      kind,
    attachment === undefined ? undefined : { attachment },
  );
  if (!ok) options.warn('[dsh-pet] 碎碎念请求失败 pet=' + options.petId);
}
