/**
 * 抛掷的逐帧细分积分：一帧拆成若干子步，避免高速时整帧跨过落地与反弹。
 *
 * 不碰 DOM、rAF 与宠物互撞，只把状态往前积一帧；子步数由 {@link throwSubsteps} 决定。
 * @module dsh-pet/src/client/pet/motion/flight-integrate
 */
import { throwBounds, throwFrame, type GravityVector, type ThrowState } from '../../../shared/physics.ts';
import type { PhysicsParams } from '../../../shared/types.ts';

/** 一帧积分的产出：状态加碰撞与接触标志。 */
export type FlightStep = ReturnType<typeof throwFrame>;

/** 抛掷边界：由视口与宠物尺寸算出。 */
export type FlightBounds = ReturnType<typeof throwBounds>;

/**
 * 一帧的细分积分。
 *
 * @param state - 本帧起点的飞行状态。
 * @param dt - 本帧时长（秒）。
 * @param bounds - 碰撞边界。
 * @param physics - 物理参数。
 * @param gravity - 本帧重力；缺省竖直向下。
 * @returns 本帧终点的状态，附带碰边、最重撞击与接触面。
 */
export function integrateFlight(
  state: ThrowState,
  dt: number,
  bounds: FlightBounds,
  physics: PhysicsParams,
  gravity?: GravityVector,
): FlightStep {
  return throwFrame(state, dt, bounds, physics, gravity);
}
