/**
 * 走位规划：自主走位选动作、方向与随机距离，显式目标走位只按动作名取参数并走请求坐标。
 * 距离按宠物尺寸等比缩放（`minDist`/`maxDist` 是基准宽度下的像素），越界就返回 `null` 让调用方退回原地动作。
 * 纯规划：占用判定（rAF 是否在跑）留在调用方，因为那是 ref 状态。
 * @module dsh-pet/src/client/pet/motion/move-action
 */
import { planMove, type MovePlan } from '../../../shared/motion.ts';
import { PET_REF_WIDTH } from '../../../shared/constants.ts';
import type { MovesConfig, MoveSpec } from '../../../shared/types.ts';

/** 一次待执行的走位：几何比例 + 方向与首尾留白（秒）。 */
export interface PendingMove extends MovePlan {
  /** 1 = 向右，-1 = 向左。 */
  dir: 1 | -1;
  /** 动作开头多少秒内不位移（起脚）。 */
  leadSec: number;
  /** 动作结尾多少秒前就到位（收脚）。 */
  tailSec: number;
  /** 显式目标走位的纵向终点比例；缺省沿用起点（自主走位不改 y）。 */
  targetYRatio?: number;
}

/** 规划输入。 */
export interface MoveActionInput {
  /** 该宠物的走位池。 */
  moves: MovesConfig;
  /** 菜单点播指定的动作名；缺省随机。 */
  preferredName?: string;
  /** 当前朝向，决定走位方向。 */
  facing: 'left' | 'right';
  /** 宠物宽度（px）。 */
  size: number;
  /** 当前宠物中心（px）。 */
  center: { x: number; y: number };
  /** 视口尺寸（px）。 */
  viewport: { width: number; height: number };
  /** 盒的半宽。 */
  halfW: number;
  /** 身体相对视频盒左右各留的像素（透明边）。 */
  sideAllow: number;
  /** 随机源，默认 `Math.random`；注入以便测试。 */
  random?: () => number;
}

/** 规划结果：`null` = 没有可用动作或落点越界。 */
export interface MoveAction {
  /** 要播的走位动作名。 */
  anim: string;
  /** 待执行的走位（rAF 驱动时才消费）。 */
  pending: PendingMove;
}

/** 合并移动动作的 default 与单项 params；未写的字段继续取 default。 */
export function moveParamsFor(moves: MovesConfig, action: MoveSpec): Record<string, number> {
  return Object.assign({}, moves.default, action.params ?? {});
}

/**
 * 规划一次自主走位。
 *
 * @param input - 走位池、朝向、尺寸与视口。
 * @returns 动作名与待执行走位；无法移动时返回 `null`。
 */
export function planMoveAction(input: MoveActionInput): MoveAction | null {
  const actions = input.moves.actions;
  if (actions.length === 0) return null;
  const random = input.random ?? Math.random;
  const chosen = input.preferredName
    ? (actions.find((action) => action.name === input.preferredName) ?? null)
    : actions[Math.floor(random() * actions.length)];
  if (!chosen) return null;
  const params = moveParamsFor(input.moves, chosen);
  // 走路方向只看当前 facing；不要用 turn 动画反推方向。
  const dir: 1 | -1 = input.facing === 'right' ? 1 : -1;
  // 移动距离随宠物缩放：基准尺寸下的 px 按 size / PET_REF_WIDTH 等比放大。
  const distScale = input.size / PET_REF_WIDTH;
  const plan = planMove({
    cx: input.center.x,
    cy: input.center.y,
    W: input.viewport.width,
    H: input.viewport.height,
    dir,
    minDist: params.minDist * distScale,
    maxDist: params.maxDist * distScale,
    margin: params.margin,
    halfW: input.halfW,
    sideAllow: input.sideAllow,
  });
  if (plan === null) return null;
  return { anim: chosen.name, pending: { ...plan, dir, leadSec: params.leadSec, tailSec: params.tailSec } };
}

/**
 * 规划一次指定目标的移动动画走位。
 *
 * 目标坐标由 `/position` 给定，`minDist`／`maxDist`／`margin` 只服务自主漫游，不参与这里；
 * 动画只提供名称和首尾静止时间。
 */
export function planPositionMove(input: {
  moves: MovesConfig;
  animName: string;
  center: { x: number; y: number };
  viewport: { width: number; height: number };
  target: { rx: number; ry: number };
}): MoveAction | null {
  const chosen = input.moves.actions.find((action) => action.name === input.animName);
  if (!chosen) return null;
  const params = moveParamsFor(input.moves, chosen);
  const startRatio = input.center.x / input.viewport.width;
  const startYRatio = input.center.y / input.viewport.height;
  return {
    anim: chosen.name,
    pending: {
      startRatio,
      startYRatio,
      targetRatio: input.target.rx,
      targetYRatio: input.target.ry,
      totalRatio: Math.abs(input.target.rx - startRatio),
      dir: input.target.rx >= startRatio ? 1 : -1,
      leadSec: params.leadSec,
      tailSec: params.tailSec,
    },
  };
}
