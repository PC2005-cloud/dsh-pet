/**
 * 碰撞回应判定与边界接触防连发：冲击速度阈值、起飞初始接触面标记与接触面边沿去抖。
 *
 * 贴边下滑或体感常驻重力持续压向边界时，`throwStep` 每帧都会上报该边的 `hit`；
 * 这里只在该接触面的「未接触 → 接触」转换帧放行一次，且必须离开边界超过迟滞距离才解除锁定。
 * @module dsh-pet/src/shared/physics/bump
 */
import type { PhysicsParams } from '../types.ts';
import { BUMP_IMPACT_SPEED, DEFAULT_PHYSICS } from './constants.ts';
import type { ContactEdge } from './contact.ts';
import type { ThrowBounds, ThrowHit } from './throw.ts';

/** 接触面解除锁定的分离迟滞（px）：避免贴边微弹（< 4px）在相邻两帧反复进出接触态导致连发。 */
export const CONTACT_RELEASE_PX = 4;

/** 一步边界碰撞去抖的输入。 */
export interface BumpContactInput {
  /** 上一帧仍在锁定的接触面集合。 */
  readonly active: ReadonlySet<ContactEdge>;
  /** 本帧积分后的包围盒左上角（px）。 */
  readonly box: { readonly x: number; readonly y: number };
  /** 当前所在屏的碰撞边界。 */
  readonly bounds: ThrowBounds;
  /** 顶部边界是否开启反弹。 */
  readonly ceilingBounce: boolean;
  /** 本帧（含全部子步）触碰到的边。 */
  readonly contacts: readonly ContactEdge[];
  /** 本帧最重的一次碰边记录；未碰边时为 `null`。 */
  readonly hit: ThrowHit | null;
  /** 物理参数；缺省取内置默认。 */
  readonly physics?: PhysicsParams;
}

/** 一步边界碰撞去抖的产出。 */
export interface BumpContactStep {
  /** 更新后的锁定接触面集合，供下一帧传入。 */
  readonly active: ReadonlySet<ContactEdge>;
  /** 本帧是否命中「新接触面 + 达到阈值」的碰撞回应触发条件。 */
  readonly triggered: boolean;
}

/**
 * 读取生效的碰撞回应冲击速度阈值（px/s）。
 *
 * @param physics - 物理参数；旧配置缺键时回落默认阈值。
 * @returns 非负阈值；`0` 表示关闭碰撞回应动画。
 */
export const bumpImpactSpeed = (physics: PhysicsParams = DEFAULT_PHYSICS): number => {
  const raw = physics.bumpImpactSpeed;
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : BUMP_IMPACT_SPEED;
};

/**
 * 撞击法向速度是否达到碰撞回应阈值。
 *
 * @param impactSpeed - 撞击前的法向速度（px/s）。
 * @param physics - 物理参数；`bumpImpactSpeed` 为 `0` 时恒返回 `false`。
 * @returns 达到正阈值时为 `true`。
 */
export const shouldBump = (impactSpeed: number, physics: PhysicsParams = DEFAULT_PHYSICS): boolean => {
  const threshold = bumpImpactSpeed(physics);
  if (threshold <= 0) return false;
  return Number.isFinite(impactSpeed) && Math.abs(impactSpeed) >= threshold;
};

/** 判定包围盒是否仍处于某条边界的解除迟滞区内。 */
const isNearEdge = (
  edge: ContactEdge,
  box: { readonly x: number; readonly y: number },
  bounds: ThrowBounds,
  ceilingBounce: boolean,
  marginPx: number,
): boolean => {
  switch (edge) {
    case 'left':
      return box.x <= bounds.minX + marginPx;
    case 'right':
      return box.x >= bounds.maxX - marginPx;
    case 'ceiling':
      return ceilingBounce && box.y <= bounds.minY + marginPx;
    case 'floor':
      return box.y >= bounds.maxY - marginPx;
  }
};

/**
 * 起飞或进入体感常驻时，标记宠物已经贴住的边界。
 *
 * 已贴边的面从首帧起即视为锁定态，避免常驻在底部或侧边时被重力压住而误触发碰撞动作。
 *
 * @param box - 起步时的包围盒左上角（px）。
 * @param bounds - 碰撞边界。
 * @param ceilingBounce - 顶部是否开启反弹。
 * @returns 初始锁定的接触面集合。
 */
export function initialContactEdges(
  box: { readonly x: number; readonly y: number },
  bounds: ThrowBounds,
  ceilingBounce: boolean,
): ReadonlySet<ContactEdge> {
  const edges = new Set<ContactEdge>();
  for (const edge of ['left', 'right', 'ceiling', 'floor'] as const) {
    if (isNearEdge(edge, box, bounds, ceilingBounce, 1)) edges.add(edge);
  }
  return edges;
}

/**
 * 推进一帧的边界接触锁定态，并判定本帧是否应触发碰撞回应。
 *
 * @param input - 上一帧锁定态、本帧落点与接触记录。
 * @returns 新锁定态与触发标志。
 */
export function advanceBumpContacts(input: BumpContactInput): BumpContactStep {
  const { active, box, bounds, ceilingBounce, contacts, hit, physics = DEFAULT_PHYSICS } = input;
  const triggered = hit !== null && !active.has(hit.edge) && shouldBump(hit.speed, physics);
  const next = new Set<ContactEdge>(contacts);
  for (const edge of active) {
    if (isNearEdge(edge, box, bounds, ceilingBounce, CONTACT_RELEASE_PX)) {
      next.add(edge);
    }
  }
  return { active: next, triggered };
}
