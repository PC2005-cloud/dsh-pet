/**
 * 位置 / 抛掷指令（`POST /dsh-pet-7340/position`、`POST /dsh-pet-7340/throw`）的纯决策层。
 *
 * 与 ./anim 同一分工：只判定该不该受理、受理成什么，不碰 HTTP、不碰 S，可完全离线单测。
 * 不负责运动学：抛掷复用 startThrow，位置三条模式与可选移动动画走渲染端既有路径；本层只校验
 * 参数、解析动画名并夹取坐标。必须始终成立：`?pet=` 必填且必须真实存在，绝不默认退到列表第一只。
 * 契约见 API.md 与 openapi.yaml。
 * @module dsh-pet/src/host/motion-cue
 */

import { findPetInstance } from './config.ts';

/** 受理失败的分类（路由原样透出给调用方，与 ./anim 同一套词汇）。 */
export type MotionFailure = 'bad-request' | 'pet-required' | 'unknown-pet';

/**
 * 位置指令的运动模式（三选一）。
 * 与 shared/state.ts 的同名联合体是两份（宿主不 import src/shared），改动时两边要一起改。
 */
export type PositionMode = 'instant' | 'spring' | 'line';

/** 合法模式集合：校验与错误信息共用一份。 */
export const POSITION_MODES: readonly PositionMode[] = ['instant', 'spring', 'line'];

/** 位置决策结论：通过则给出最终要写进 S 的内容（`duration` 为 `null` = 该模式不用时间）。 */
export type PositionDecision =
  | {
      ok: true;
      petId: string;
      x: number;
      y: number;
      mode: PositionMode;
      duration: number | null;
      /** 已解析为具体动作名；只有 line 模式且请求带 anim 时存在。 */
      anim?: string;
    }
  | { ok: false; reason: MotionFailure; message: string };

/** 抛掷决策结论。 */
export type ThrowDecision =
  { ok: true; petId: string; angle: number; power: number } | { ok: false; reason: MotionFailure; message: string };

/** 夹到 0~1：归一化坐标的合法范围，越界夹取而不是拒绝（响应里回的就是夹取后的值）。 */
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** 有限数字收窄：字符串、布尔、NaN、Infinity 一律不算（配置里也这么判）。 */
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 模式收窄：只认三个字面量（大小写、空白、非字符串一律不算），不认识返回 `null`。 */
const positionMode = (v: unknown): PositionMode | null =>
  typeof v === 'string' && (POSITION_MODES as readonly string[]).includes(v) ? (v as PositionMode) : null;

/**
 * 目标宠物解析（与 ./anim、./broadcast 同一口径）：`?pet=` 必填且必须真实存在。
 * 两种失败分开报：没给 → `pet-required`；给了但配置里没有 → `unknown-pet`。
 */
function resolvePet(
  cfg: Record<string, Record<string, unknown>>,
  requested: string,
): { ok: true; petId: string; conf: Record<string, unknown> } | { ok: false; reason: MotionFailure; message: string } {
  const petId = String(requested ?? '').trim();
  if (!petId) return { ok: false, reason: 'pet-required', message: 'pet 必填：要指定操作哪只桌宠' };
  const found = findPetInstance(cfg, petId);
  if (!found) return { ok: false, reason: 'unknown-pet', message: '没有这只桌宠：' + petId };
  return { ok: true, petId, conf: found.conf };
}

/** 从条目的移动动作池解析具体名称；`random` 抽中一个后不再把随机字面量写进叶子。 */
function resolveMoveAnimation(
  conf: Record<string, unknown>,
  requested: unknown,
  random: () => number,
): { ok: true; name: string } | { ok: false; message: string } {
  if (typeof requested !== 'string' || requested === '') {
    return { ok: false, message: 'anim 必须是非空的移动动作名或 random' };
  }
  const animations = conf.animations;
  const moves = animations && typeof animations === 'object' ? (animations as { moves?: unknown }).moves : undefined;
  const rawActions = moves && typeof moves === 'object' ? (moves as { actions?: unknown }).actions : undefined;
  const names = Array.isArray(rawActions)
    ? rawActions
        .map((action) => (action && typeof action === 'object' ? (action as { name?: unknown }).name : undefined))
        .filter((name): name is string => typeof name === 'string' && name !== '')
    : [];
  if (requested !== 'random') {
    return names.includes(requested)
      ? { ok: true, name: requested }
      : { ok: false, message: 'anim 不在当前宠物的移动动画池中：' + requested };
  }
  if (names.length === 0) return { ok: false, message: '当前宠物没有可用的移动动画' };
  const roll = random();
  const index = Number.isFinite(roll) ? Math.min(names.length - 1, Math.max(0, Math.floor(roll * names.length))) : 0;
  return { ok: true, name: names[index] ?? names[0] };
}

/**
 * 把外部给的位置请求核对成一个结论。
 *
 * `x`/`y` 是宠物中心的归一化坐标（0~1）：前端持久位置 `customPos` 存的就是中心，调用方也不必
 * 知道宠物多大。`duration` 只有 `line` 模式要求（非负有限数，`0` = 立即到位），另两种模式给了也
 * 不看——调用方常把 body 模板整个复用，为此报错只会逼他们删字段。`anim` 可选，只供 line 使用；
 * 带了它时位移时长由视频决定，`duration` 不参与。
 * 校验顺序：x/y → mode → anim/duration → 宠物 → 动画名；参数是调用方的错，先纠它。
 *
 * @param args - 定位参数：`requested` 是 `?pet=` 原值（空串 → `pet-required`）；`mode` 必填
 *   （`instant` / `spring` / `line`）；`duration` 仅 `line` 模式必填（毫秒）。
 *   `anim` 为可选移动动作名或 `random`；`random` 用于测试注入，缺省 `Math.random`。
 */
export function decidePosition(args: {
  cfg: Record<string, Record<string, unknown>>;
  /** `?pet=` 的原值（必填：空串 → `pet-required`） */
  requested: string;
  x: unknown;
  y: unknown;
  /** 必填：`instant` / `spring` / `line` */
  mode?: unknown;
  /** 仅 `line` 模式必填：行程时间（毫秒），非负有限数，`0` = 立即到位 */
  duration?: unknown;
  /** 可选：`animations.moves.actions` 的名称，或 `random`；仅 line 模式有效 */
  anim?: unknown;
  /** 随机源，缺省 `Math.random`；只影响 `anim: 'random'` */
  random?: () => number;
}): PositionDecision {
  const x = finite(args.x);
  if (x === null) return { ok: false, reason: 'bad-request', message: 'x 必须是有限数字' };
  const y = finite(args.y);
  if (y === null) return { ok: false, reason: 'bad-request', message: 'y 必须是有限数字' };

  const mode = positionMode(args.mode);
  if (mode === null) {
    return { ok: false, reason: 'bad-request', message: 'mode 必须是 instant / spring / line' };
  }
  const hasAnim = args.anim !== undefined;
  if (hasAnim && mode !== 'line') {
    return { ok: false, reason: 'bad-request', message: 'anim 只支持 mode=line' };
  }
  let duration: number | null = null;
  if (mode === 'line' && !hasAnim) {
    const d = finite(args.duration);
    if (d === null || d < 0) {
      return { ok: false, reason: 'bad-request', message: 'line 模式的 duration 必须是非负有限数字（毫秒）' };
    }
    duration = d;
  }

  const pet = resolvePet(args.cfg, args.requested);
  if (!pet.ok) return pet;

  let anim: string | undefined;
  if (hasAnim) {
    const selected = resolveMoveAnimation(pet.conf, args.anim, args.random ?? Math.random);
    if (!selected.ok) return { ok: false, reason: 'bad-request', message: selected.message };
    anim = selected.name;
  }

  return {
    ok: true,
    petId: pet.petId,
    x: clamp01(x),
    y: clamp01(y),
    mode,
    duration,
    ...(anim === undefined ? {} : { anim }),
  };
}

/**
 * 决策结论 → 写进 S 叶子的载荷。非 `line` 模式不带 `duration`；带 `anim` 时也不带
 * `duration`（时长由视频决定）。叶子形状本身就是语义。
 */
export const positionLeafData = (d: {
  x: number;
  y: number;
  mode: PositionMode;
  duration: number | null;
  anim?: string;
}): Record<string, unknown> => {
  const leaf: Record<string, unknown> = { x: d.x, y: d.y, mode: d.mode };
  if (d.anim !== undefined) leaf.anim = d.anim;
  else if (d.duration !== null) leaf.duration = d.duration;
  return leaf;
};

/**
 * 把外部给的抛掷请求核对成一个结论。
 *
 * `angle` 单位度，`0` = 正右、逆时针为正（屏幕坐标 y 向下，所以「往上抛」写 90）；这里不做角度
 * 归一化——前端换算成 vx/vy 时 sin/cos 对任意实数都成立。`power` 是力度倍率（`1.0` = 1200 px/s
 * 软钳速之前，实际初速会被既有软上限压到约 1021）。不设死区：拖拽松手时低于 500 px/s 算
 * 「温柔放下」，那是拖拽语义；接口是明确命令，再小也照抛。
 *
 * @param args - 抛掷参数：`requested` 是 `?pet=` 原值（空串 → `pet-required`）；`angle` 单位度；
 *   `power` 是力度倍率，必须大于 0。
 */
export function decideThrow(args: {
  cfg: Record<string, Record<string, unknown>>;
  /** `?pet=` 的原值（必填：空串 → `pet-required`） */
  requested: string;
  angle: unknown;
  power: unknown;
}): ThrowDecision {
  const angle = finite(args.angle);
  if (angle === null) return { ok: false, reason: 'bad-request', message: 'angle 必须是有限数字' };
  const power = finite(args.power);
  if (power === null || power <= 0) {
    return { ok: false, reason: 'bad-request', message: 'power 必须是大于 0 的有限数字' };
  }

  const pet = resolvePet(args.cfg, args.requested);
  if (!pet.ok) return pet;

  return { ok: true, petId: pet.petId, angle, power };
}
