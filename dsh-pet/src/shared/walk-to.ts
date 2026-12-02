/**
 * 对话驱动的走/跑目标规划：把语义目标（相对位移 / 屏内位置 / 跨屏）换算成落点、朝向、走/跑动画与行程时长。
 * 纯计算，无 DOM / ref / Electron 依赖，浏览器半侧与桌面 Helper 共用同一份。
 * @module dsh-pet/src/shared/walk-to
 */
import { PET_REF_WIDTH } from './constants.ts';
import { clampPointToRegion, indexAtPoint, nearestIndex, rectBottom, rectRight } from './displays.ts';
import type { Animations, Rect } from './types.ts';

/** 移动步态偏好（与宿主 src/host/chat-move.ts 同步）。 */
export type WalkGait = 'auto' | 'walk' | 'run';

/** 合法步态集合。 */
export const WALK_GAITS: readonly WalkGait[] = ['auto', 'walk', 'run'];

/** 合法目标集合（与宿主 src/host/chat-move.ts 同步）。 */
export const WALK_TARGETS = [
  'step-left-small',
  'step-left',
  'step-left-far',
  'step-right-small',
  'step-right',
  'step-right-far',
  'step-up-small',
  'step-up',
  'step-up-far',
  'step-down-small',
  'step-down',
  'step-down-far',
  'step-up-left',
  'step-up-right',
  'step-down-left',
  'step-down-right',
  'edge-left',
  'edge-right',
  'edge-top',
  'edge-bottom',
  'center',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'home',
  'other-screen',
  'left-screen',
  'right-screen',
  'up-screen',
  'down-screen',
  'primary-screen',
  'secondary-screen',
] as const;

/** 移动目标字面量。 */
export type WalkTarget = (typeof WALK_TARGETS)[number];

/** 规划输入：语义目标、当前中心、几何与动画池。 */
export interface WalkToInput {
  target: WalkTarget;
  /** 步态偏好（缺省 `auto`：近走远跑，跨屏自动跑）。 */
  gait?: WalkGait;
  /** 当前宠物中心 X（视口相对 CSS px）。 */
  cx: number;
  /** 当前宠物中心 Y（视口相对 CSS px）。 */
  cy: number;
  W: number;
  H: number;
  size: number;
  halfW: number;
  halfH: number;
  /** 身体相对视频盒左右透明边余量（px）。 */
  sideAllow?: number;
  facing: 'left' | 'right';
  /** 多显示器工作区列表（视口相对坐标）；缺省按单屏。 */
  areas?: Rect[];
  /** 主屏工作区（`primary-screen` 用）；缺省取 `areas[0]`。 */
  primaryArea?: Rect | null;
  /** 初始「回原位」中心坐标（`home` 用）。 */
  homeCenter?: { x: number; y: number } | null;
  /** 是否限制相对移动留在当前屏（显式跨屏目标不受此限制）。 */
  confineToScreen?: boolean;
  animations?: Pick<Animations, 'moves' | 'baifan'> | null;
}

/** 规划产物：落点像素/比例、朝向、动画名、实际步态与行程时长。 */
export interface WalkToPlan {
  destX: number;
  destY: number;
  /** 目的地归一化中心（0~1）。 */
  rx: number;
  ry: number;
  facing: 'left' | 'right';
  anim: string;
  mode: 'walk' | 'run';
  /** 预计行程时间（ms）。 */
  durationMs: number;
  crossScreen: boolean;
}

const EDGE_MARGIN_PX = 24;
const MIN_TRAVEL_PX = 8;
const WALK_SPEED_PX_PER_SEC = 160;
const RUN_SPEED_PX_PER_SEC = 380;
const RUN_NAME_RE = /跑|奔|冲|run/i;

/** 相对位移查表：`[dxTier, dyTier]`，0 = 不动，±1 = 小步，±2 = 中步，±3 = 远步。 */
const RELATIVE_STEPS: Readonly<Partial<Record<WalkTarget, readonly [number, number]>>> = {
  'step-left-small': [-1, 0],
  'step-left': [-2, 0],
  'step-left-far': [-3, 0],
  'step-right-small': [1, 0],
  'step-right': [2, 0],
  'step-right-far': [3, 0],
  'step-up-small': [0, -1],
  'step-up': [0, -2],
  'step-up-far': [0, -3],
  'step-down-small': [0, 1],
  'step-down': [0, 2],
  'step-down-far': [0, 3],
  'step-up-left': [-2, -2],
  'step-up-right': [2, -2],
  'step-down-left': [-2, 2],
  'step-down-right': [2, 2],
};

function clampBetween(v: number, min: number, max: number): number {
  return max < min ? (min + max) / 2 : Math.min(max, Math.max(min, v));
}

function clampInArea(area: Rect, x: number, y: number, bodyHalfW: number, halfH: number): { x: number; y: number } {
  return {
    x: clampBetween(x, area.x + bodyHalfW + EDGE_MARGIN_PX, rectRight(area) - bodyHalfW - EDGE_MARGIN_PX),
    y: clampBetween(y, area.y + halfH + EDGE_MARGIN_PX, rectBottom(area) - halfH - EDGE_MARGIN_PX),
  };
}

/** 找到某方向上最近的一块相邻屏；该方向没有其他屏返回 `-1`。 */
function findScreenInDirection(areas: Rect[], curIdx: number, dir: 'left' | 'right' | 'up' | 'down'): number {
  const curX = areas[curIdx].x + areas[curIdx].width / 2;
  const curY = areas[curIdx].y + areas[curIdx].height / 2;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < areas.length; i += 1) {
    if (i === curIdx) continue;
    const dx = areas[i].x + areas[i].width / 2 - curX;
    const dy = areas[i].y + areas[i].height / 2 - curY;
    const inDir =
      (dir === 'left' && dx < -10) ||
      (dir === 'right' && dx > 10) ||
      (dir === 'up' && dy < -10) ||
      (dir === 'down' && dy > 10);
    if (!inDir) continue;
    const primary = dir === 'left' || dir === 'right' ? Math.abs(dx) : Math.abs(dy);
    const secondary = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
    const score = primary + secondary * 0.5;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/**
 * 从宠物动画池里挑一段走路或跑步动画。
 * 跑步优先取 `baifan[1]` / `baifan[0]`（连续循环跑动，无起停留白），缺失时回退 `moves.actions`。
 *
 * @param animations - 宠物动画配置。
 * @param mode - 期望步态：`walk` 或 `run`。
 * @returns 动画名；没有任何移动素材时返回 `null`。
 */
export function pickWalkAnim(
  animations: Pick<Animations, 'moves' | 'baifan'> | null | undefined,
  mode: 'walk' | 'run',
): string | null {
  const moveNames = (animations?.moves?.actions ?? [])
    .map((a) => a?.name)
    .filter((n): n is string => typeof n === 'string' && n !== '');
  const baifanNames = Array.isArray(animations?.baifan)
    ? animations.baifan.filter((n): n is string => typeof n === 'string' && n !== '')
    : [];
  if (mode === 'run') {
    return baifanNames[1] ?? baifanNames[0] ?? moveNames.find((n) => RUN_NAME_RE.test(n)) ?? moveNames[0] ?? null;
  }
  return moveNames.find((n) => !RUN_NAME_RE.test(n)) ?? moveNames[0] ?? baifanNames[0] ?? null;
}

/**
 * 规划一次对话驱动的走/跑行程。
 *
 * @param input - 目标、当前位置、多屏几何与动画池。
 * @returns 行程规划；没有移动动画、目标屏不存在或已在目标点附近时返回 `null`。
 */
export function planWalkTo(input: WalkToInput): WalkToPlan | null {
  if (!(input.W > 0) || !(input.H > 0)) return null;
  const areas: Rect[] =
    input.areas && input.areas.length > 0 ? input.areas : [{ x: 0, y: 0, width: input.W, height: input.H }];
  const hitIdx = indexAtPoint(areas, input.cx, input.cy);
  const curIdx = hitIdx >= 0 ? hitIdx : Math.max(0, nearestIndex(areas, input.cx, input.cy));
  const curArea = areas[curIdx];
  const primaryIdx =
    input.primaryArea != null
      ? Math.max(
          0,
          areas.findIndex(
            (a) =>
              a.x === input.primaryArea!.x &&
              a.y === input.primaryArea!.y &&
              a.width === input.primaryArea!.width &&
              a.height === input.primaryArea!.height,
          ),
        )
      : 0;

  const bodyHalfW = Math.max(16, input.halfW - (input.sideAllow ?? 0));
  const sizeScale = Math.max(0.5, input.size / PET_REF_WIDTH);
  const stepsX = [
    0,
    Math.round(Math.max(140 * sizeScale, curArea.width * 0.12)),
    Math.round(Math.max(280 * sizeScale, curArea.width * 0.25)),
    Math.round(Math.max(520 * sizeScale, curArea.width * 0.45)),
  ];
  const stepsY = [
    0,
    Math.round(Math.max(110 * sizeScale, curArea.height * 0.14)),
    Math.round(Math.max(220 * sizeScale, curArea.height * 0.28)),
    Math.round(Math.max(380 * sizeScale, curArea.height * 0.48)),
  ];

  let destX = input.cx;
  let destY = input.cy;
  let targetIdx = curIdx;

  const landOnScreen = (idx: number): { x: number; y: number } => {
    targetIdx = idx;
    const dst = areas[idx];
    const relY = curArea.height > 0 ? (input.cy - curArea.y) / curArea.height : 0.5;
    return clampInArea(
      dst,
      dst.x + dst.width / 2,
      dst.y + dst.height * Math.min(0.85, Math.max(0.15, relY)),
      bodyHalfW,
      input.halfH,
    );
  };

  const rel = RELATIVE_STEPS[input.target];
  if (rel !== undefined) {
    const rawX = input.cx + Math.sign(rel[0]) * stepsX[Math.abs(rel[0])];
    const rawY = input.cy + Math.sign(rel[1]) * stepsY[Math.abs(rel[1])];
    if (input.confineToScreen || areas.length <= 1) {
      ({ x: destX, y: destY } = clampInArea(curArea, rawX, rawY, bodyHalfW, input.halfH));
    } else {
      const inUnion = clampPointToRegion(areas, rawX, rawY);
      const destAreaIdx = indexAtPoint(areas, inUnion.x, inUnion.y);
      targetIdx = destAreaIdx >= 0 ? destAreaIdx : curIdx;
      ({ x: destX, y: destY } = clampInArea(areas[targetIdx], inUnion.x, inUnion.y, bodyHalfW, input.halfH));
    }
  } else {
    switch (input.target) {
      case 'edge-left':
        ({ x: destX, y: destY } = clampInArea(curArea, curArea.x, input.cy, bodyHalfW, input.halfH));
        break;
      case 'edge-right':
        ({ x: destX, y: destY } = clampInArea(curArea, rectRight(curArea), input.cy, bodyHalfW, input.halfH));
        break;
      case 'edge-top':
        ({ x: destX, y: destY } = clampInArea(curArea, input.cx, curArea.y, bodyHalfW, input.halfH));
        break;
      case 'edge-bottom':
        ({ x: destX, y: destY } = clampInArea(curArea, input.cx, rectBottom(curArea), bodyHalfW, input.halfH));
        break;
      case 'center':
        ({ x: destX, y: destY } = clampInArea(
          curArea,
          curArea.x + curArea.width / 2,
          curArea.y + curArea.height / 2,
          bodyHalfW,
          input.halfH,
        ));
        break;
      case 'top-left':
        ({ x: destX, y: destY } = clampInArea(curArea, curArea.x, curArea.y, bodyHalfW, input.halfH));
        break;
      case 'top-right':
        ({ x: destX, y: destY } = clampInArea(curArea, rectRight(curArea), curArea.y, bodyHalfW, input.halfH));
        break;
      case 'bottom-left':
        ({ x: destX, y: destY } = clampInArea(curArea, curArea.x, rectBottom(curArea), bodyHalfW, input.halfH));
        break;
      case 'bottom-right':
        ({ x: destX, y: destY } = clampInArea(
          curArea,
          rectRight(curArea),
          rectBottom(curArea),
          bodyHalfW,
          input.halfH,
        ));
        break;
      case 'home': {
        const home = input.homeCenter ?? {
          x: areas[primaryIdx].x + areas[primaryIdx].width / 2,
          y: areas[primaryIdx].y + areas[primaryIdx].height / 2,
        };
        const inUnion = clampPointToRegion(areas, home.x, home.y);
        const idx = indexAtPoint(areas, inUnion.x, inUnion.y);
        targetIdx = idx >= 0 ? idx : primaryIdx;
        destX = inUnion.x;
        destY = inUnion.y;
        break;
      }
      case 'other-screen':
        if (areas.length <= 1) return null;
        ({ x: destX, y: destY } = landOnScreen((curIdx + 1) % areas.length));
        break;
      case 'primary-screen':
        ({ x: destX, y: destY } = landOnScreen(primaryIdx));
        break;
      case 'secondary-screen': {
        if (areas.length <= 1) return null;
        const otherIdx = areas.findIndex((_, i) => i !== primaryIdx && i !== curIdx);
        const secIdx = otherIdx >= 0 ? otherIdx : areas.findIndex((_, i) => i !== primaryIdx);
        if (secIdx < 0) return null;
        ({ x: destX, y: destY } = landOnScreen(secIdx));
        break;
      }
      case 'left-screen':
      case 'right-screen':
      case 'up-screen':
      case 'down-screen': {
        const dir = input.target.slice(0, -'-screen'.length) as 'left' | 'right' | 'up' | 'down';
        const nextIdx = areas.length > 1 ? findScreenInDirection(areas, curIdx, dir) : -1;
        if (nextIdx < 0) return null;
        ({ x: destX, y: destY } = landOnScreen(nextIdx));
        break;
      }
    }
  }

  const dx = destX - input.cx;
  const dy = destY - input.cy;
  const dist = Math.hypot(dx, dy);
  if (dist < MIN_TRAVEL_PX) return null;

  const crossScreen = targetIdx !== curIdx;
  const runThreshold = Math.max(480, curArea.width * 0.35);
  const gait = input.gait ?? 'auto';
  const mode: 'walk' | 'run' =
    gait === 'walk' ? 'walk' : gait === 'run' ? 'run' : crossScreen || dist >= runThreshold ? 'run' : 'walk';

  const anim = pickWalkAnim(input.animations, mode);
  if (anim === null) return null;

  const speedScale = Math.max(0.6, Math.min(1.6, input.size / PET_REF_WIDTH));
  const speed = (mode === 'run' ? RUN_SPEED_PX_PER_SEC : WALK_SPEED_PX_PER_SEC) * speedScale;
  const durationMs = Math.max(400, Math.round((dist / speed) * 1000));
  const facing: 'left' | 'right' = Math.abs(dx) > 4 ? (dx > 0 ? 'right' : 'left') : input.facing;

  return { destX, destY, rx: destX / input.W, ry: destY / input.H, facing, anim, mode, durationMs, crossScreen };
}
