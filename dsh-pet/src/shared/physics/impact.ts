/** 撞击动画的触发判定：开关、池子、撞击速度下限，以及「当前正在播的就是一段撞击动画」。 */

/** 撞击速度下限（px/s）：低于它的轻碰不播——落地摩擦与贴边的小弹跳不该刷动画。 */
export const IMPACT_ANIM_MIN_SPEED = 1200;

/**
 * 这一下撞击能不能起一段新动画。
 *
 * 正在播撞击动画时返回 `false`：连着撞墙又撞地时，后一下不会把前一段从头打断；
 * 上一段播完（当前动画已不在撞击池里）就立刻可以再触发。
 *
 * @param pool - 撞击动画池 `animations.impacts`；空数组 = 没有撞击动画。
 * @param enabled - 开关 `physics.impactAnimEnabled`；缺键由调用方按开传入。
 * @param current - 当前正在播的动画名。
 * @param speed - 这一下的撞击速度（px/s，法向分量）；宠物互撞传相对法向速度。
 * @returns 开关开、池子非空、速度达标且当前不在播撞击动画时为 `true`。
 */
export function impactAnimReady(
  pool: readonly string[] | undefined,
  enabled: boolean,
  current: string,
  speed: number,
): boolean {
  if (!enabled || !pool || pool.length === 0) return false;
  if (!(speed >= IMPACT_ANIM_MIN_SPEED)) return false;
  return !pool.includes(current);
}
