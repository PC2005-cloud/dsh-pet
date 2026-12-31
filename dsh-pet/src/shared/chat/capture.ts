/**
 * 浏览器侧截屏：抓一帧桌面，立刻停流，再交给同一套预算编码。
 *
 * 只抓一帧、不保留流；用户取消选择或页面策略禁止 display-capture 时抛错，
 * 由弹窗把原因显示出来（浏览器不允许时只能改用上传）。
 * @module dsh-pet/src/shared/chat/capture
 */
import { type EncodedImage, encodeCanvas, targetSize } from './encode.ts';

/** 看屏幕那一帧的长边上限与质量阶梯（与桌面 helper 的 1280 / 0.68 对齐，控制 token 消耗）。 */
export const GLANCE_FRAME_MAX_SIDE = 1280;
export const GLANCE_FRAME_QUALITIES: readonly number[] = [0.68, 0.55];

/** 抓帧选项：缺省行为与旧版一致（原始画布尺寸、标准质量阶梯）。 */
export interface CaptureDisplayOptions {
  /** 长边上限；给了才会等比缩小。 */
  readonly maxSide?: number;
  /** 覆盖 JPEG 质量阶梯（从高到低逐档试）。 */
  readonly qualities?: readonly number[];
}

/** 等到视频真正有尺寸。 */
function waitForFrame(video: HTMLVideoElement): Promise<void> {
  if (video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve) => {
    video.onloadeddata = () => resolve();
  });
}

/**
 * 截取当前屏幕的一帧。
 *
 * @returns 已压进预算的图片。
 * @throws 环境不支持、用户取消或页面策略禁止 display-capture 时。
 */
export async function captureDisplayFrame(options: CaptureDisplayOptions = {}): Promise<EncodedImage> {
  const media = navigator.mediaDevices;
  if (!media || typeof media.getDisplayMedia !== 'function') throw new Error('当前环境不支持截屏');
  const stream = await media.getDisplayMedia({ video: true, audio: false });
  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await waitForFrame(video);
    const sourceW = video.videoWidth || 1280;
    const sourceH = video.videoHeight || 720;
    const size =
      options.maxSide === undefined ? { width: sourceW, height: sourceH } : targetSize(sourceW, sourceH, options.maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext('2d')?.drawImage(video, 0, 0, size.width, size.height);
    return encodeCanvas(canvas, options.qualities);
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}
