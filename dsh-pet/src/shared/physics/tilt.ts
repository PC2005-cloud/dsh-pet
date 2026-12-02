/**
 * 飞行身体倾斜：按速度向量取角度，并拼进宠物视频的 transform。纯计算，不碰 DOM 与时钟。
 */
import { TILT_RECOVER_HZ } from './constants.ts';

/** 把屏幕方向（x 向右、y 向下）转成身体转角：头朝该方向要转多少度。 */
const headingToTilt = (vx: number, vy: number): number => {
  let deg = (Math.atan2(vy, vx) * 180) / Math.PI + 90;
  while (deg > 180) deg -= 360;
  while (deg <= -180) deg += 360;
  return deg;
};

/**
 * 头朝速度向量的身体角度（°）：直立 = 0，顺时针为正。
 *
 * 严格姿态——不加角度上限、不按速度大小缩放，所以只由方向决定，快抛慢抛角度相同。
 * 屏幕坐标 y 向下、宠物直立时头朝 -90°，故方向角补 90° 才是身体转角。
 *
 * @param vx - 水平速度（px/s）。
 * @param vy - 竖直速度（px/s）。
 * @returns 落在 (-180, 180] 的角度；速度恰为零时方向不存在，返回 0。
 */
export const flightTiltDeg = (vx: number, vy: number): number => {
  // 严格按方向取角，只有「根本没有速度」才无从取角；atan2(0,0) 会给 0°，那是「头朝右」，不是直立。
  if (vx === 0 && vy === 0) return 0;
  return headingToTilt(vx, vy);
};

/**
 * 站直的角度（°）：头朝重力反方向。
 *
 * 屏幕竖着拿时重力向下、结果是 0°；手机横过来重力偏到一侧，「站直」跟着转——
 * 体感模式（{@link ../types.ts} 的 `tiltGravity`）下回正要对的是它，不是屏幕竖直。
 *
 * @param gx - 重力的水平分量（px/s²）。
 * @param gy - 重力的竖直分量（px/s²，屏幕 y 向下为正）。
 * @returns 落在 (-180, 180] 的角度；重力为零（无重力场景）时按屏幕竖直取 0°。
 */
export const uprightTiltDeg = (gx: number, gy: number): number => {
  // 零重力谈「上下」没有意义，按屏幕竖直处理。
  if (Math.hypot(gx, gy) < 1) return 0;
  return headingToTilt(-gx, -gy);
};

/**
 * 回正用的指数平滑：把当前角度推向目标，供落定后从飞行姿态回到直立。
 *
 * 只用于回正——飞行段若也过它，头就滞后于速度向量，与「严格等于速度方向」冲突。
 *
 * @param current - 当前角度（°）。
 * @param target - 目标角度（°）。
 * @param dt - 帧间隔（s）。
 * @returns 下一步角度；贴到目标时直接返回目标，避免浮点尾巴拖住回正帧。
 */
export const easeTiltDeg = (current: number, target: number, dt: number): number => {
  const alpha = 1 - Math.exp(-TILT_RECOVER_HZ * Math.max(0, dt));
  const next = current + (target - current) * alpha;
  return Math.abs(next - target) < 0.05 ? target : next;
};

/**
 * 宠物视频的 transform 拼装：倾斜 → 朝向 → 压扁。
 *
 * rotate 必须写在最前：CSS 从右往左施加，写在最前才是最后施加，倾斜落在屏幕空间，
 * 不会被镜像翻成反方向。倾斜为 0 时与只写镜像的旧输出逐字一致。
 *
 * 支点一律用元素中心的默认值，不碰 transform-origin：支点若在飞行中途改到脚底，
 * 歪着的身体会整块翻到脚底下方（越出下边界），切回来的那一帧又跳上去。压扁要的
 * 「脚底不动」改由 translateY 按比例补偿，视觉等价而支点恒定。
 *
 * @param opts - 朝向、倾斜角与可选纵向缩放；`scaleY` 传了才写，传 1 也写（挤压首帧要用）。
 * @returns 可直接赋给 `style.transform` 的字符串；全为默认时是空串。
 */
export const petTransform = (opts: { facing: 'left' | 'right'; tiltDeg?: number; scaleY?: number }): string => {
  const parts: string[] = [];
  const tilt = opts.tiltDeg ?? 0;
  if (tilt !== 0) parts.push('rotate(' + tilt + 'deg)');
  if (opts.facing === 'right') parts.push('scaleX(-1)');
  if (opts.scaleY !== undefined) {
    // 绕中心压到 s 倍会把下边缘抬起 (1-s)*h/2，补同样一段下移即等价于绕底边压。
    // 百分比按元素自身高度解析，与具体像素尺寸无关。
    if (opts.scaleY !== 1) parts.push('translateY(' + ((1 - opts.scaleY) * 50).toFixed(2) + '%)');
    parts.push('scaleY(' + opts.scaleY + ')');
  }
  return parts.join(' ');
};
