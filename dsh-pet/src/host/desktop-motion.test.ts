/**
 * 桌面端抛掷运动接线测试：用 createRequire 真实加载 runtime/electron-helper/sprite/motion.js，
 * 注入真实 shared 物理函数与假 rAF，钉住高速多子步撞边/砸地时的撞击动画与落地 Q 弹触发。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as physics from '../shared/physics.ts';
import { pick } from '../shared/pickers.ts';
import type { Rect } from '../shared/types.ts';

const require = createRequire(import.meta.url);

/** 单块 1920×1040 工作区。 */
const AREA: Rect = { x: 0, y: 0, width: 1920, height: 1040 };

const globals = globalThis as unknown as Record<string, unknown>;
globals.PetSprite = function PetSprite() {};
globals.S = { ...physics, pick };
globals.VIEW = { x: 0, y: 0, w: 1920, h: 1080 };
globals.toScreen = (v: number): number => v;
globals.window = {
  matchMedia: () => ({ matches: false }),
  petBridge: {},
  __dshPetDebug: {},
};
require('../../runtime/electron-helper/sprite/motion.js');
// 倾斜是独立 mixin：motion.js 的抛掷循环会调 updateTilt，必须一起加载。
require('../../runtime/electron-helper/sprite/tilt.js');

const spriteProto = (globals.PetSprite as { prototype: Record<string, unknown> }).prototype;
const origStartSquash = spriteProto.startSquash as (el: { style: Record<string, string> }, depth?: number) => void;

/** 装假时钟与 rAF，驱动桌面端 startThrow 的帧循环。 */
function withFakeFrames() {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevNow = performance.now;
  let now = 0;
  let seq = 0;
  let pending: Array<{ id: number; cb: () => void }> = [];
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (cb: () => void) => {
    const id = ++seq;
    pending.push({ id, cb });
    return id;
  };
  (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = (id: number) => {
    pending = pending.filter((entry) => entry.id !== id);
  };
  performance.now = () => now;
  return {
    tick(ms: number): void {
      now += ms;
      const due = pending;
      pending = [];
      for (const entry of due) entry.cb();
    },
    get queued(): number {
      return pending.length;
    },
    restore(): void {
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = prevRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = prevCancel;
      performance.now = prevNow;
    },
  };
}

interface MotionSprite {
  pos: { x: number; y: number };
  customPos: { rx: number; ry: number } | null;
  videoA: { style: Record<string, string> };
  startThrow(px: number, py: number, vx: number, vy: number): void;
}

/** 构造挂有真实 motion.js 原型方法的最小精灵替身。 */
function makeMotionSprite(areas: Rect[] = [AREA]) {
  const size = 440;
  const sideAllow = 137.5;
  const space = physics.throwSpace({ areas, panels: areas, size, sideAllow });
  const played: string[] = [];
  const squashes: number[] = [];
  const sprite = Object.assign(Object.create(spriteProto), {
    size,
    height: (size * 9) / 16,
    halfW: size / 2,
    halfH: (size * 9) / 32,
    bottomPad: 20.625,
    sideAllow,
    pos: { x: 600, y: 300 },
    customPos: null,
    confineToScreen: false,
    physics: { ...physics.DEFAULT_PHYSICS, petCollision: false },
    others: {},
    animations: { impacts: ['碰撞回应-眩晕扶额'] },
    sleeping: false,
    anim: '待机呼吸休闲',
    facing: 'left',
    front: 0,
    videoA: { style: { transformOrigin: '', transform: '' } },
    videoB: { style: { transformOrigin: '', transform: '' } },
    dragFollowToken: 0,
    dragFollow: null,
    moveToken: 0,
    moveRef: null,
    pendingMove: null,
    posFollowToken: 0,
    posFollow: null,
    throwToken: 0,
    throwRef: null,
    throwState: null,
    squashToken: 0,
    squashRef: null,
    tiltDeg: 0,
    tiltRef: null,
    tiltToken: 0,
    tiltLast: 0,
    throwSpaceOf: () => space,
    sendBounds(this: { pos: { x: number; y: number } }, x: number, y: number) {
      this.pos = { x: Math.round(x), y: Math.round(y) };
    },
    playOnce(this: { anim: string }, name: string) {
      played.push(name);
      this.anim = name;
    },
    startSquash(this: unknown, el: { style: Record<string, string> }, depth = physics.SQ_SQUASH) {
      squashes.push(depth);
      origStartSquash.call(this, el, depth);
    },
  }) as MotionSprite;
  return { sprite, space, played, squashes };
}

describe('sprite/motion.js —— 多子步抛掷撞击动画与落地 Q 弹接线', () => {
  test('高速撞左墙并在同帧反弹离墙：触发 playOnce 撞击动画，不误触落地挤压', () => {
    const frames = withFakeFrames();
    try {
      const { sprite, space, played, squashes } = makeMotionSprite();
      const { minX } = space.bounds[0];
      sprite.startThrow(minX + 2.5, 300, -2400, 0);
      frames.tick(16);
      assert.ok(sprite.pos.x > minX + 15, '首帧末应已反弹离墙');
      assert.deepEqual(played, ['碰撞回应-眩晕扶额']);
      assert.deepEqual(squashes, []);
    } finally {
      frames.restore();
    }
  });

  test('高速砸地并在同帧弹离底边容差：同帧触发 playOnce 与 startSquash，落回继续挤压', () => {
    const frames = withFakeFrames();
    try {
      const { sprite, space, played, squashes } = makeMotionSprite();
      const { maxY } = space.bounds[0];
      sprite.startThrow(600, maxY - 2.5, 0, 2400);
      frames.tick(16);
      assert.ok(sprite.pos.y < maxY - 10, '首帧末应已弹离 maxY - 1 容差');
      assert.deepEqual(played, ['碰撞回应-眩晕扶额']);
      assert.deepEqual(squashes, [physics.SQ_MAX_SQUASH]);
      // 支点固定在元素中心：压扁靠 translateY 补偿，不再改 transform-origin。
      assert.equal(sprite.videoA.style.transformOrigin, '', '不该改支点');
      frames.tick(16); // 挤压的第一帧才会写出缩小与补偿
      assert.ok(sprite.videoA.style.transform.includes('translateY('), '压扁应补下移');

      for (let i = 0; i < 200 && squashes.length < 2 && frames.queued > 0; i++) frames.tick(16);
      assert.equal(squashes.length, 2, '首帧离地解锁后，再次落回地面应继续触发 startSquash');
    } finally {
      frames.restore();
    }
  });

  test('纵向双屏跨上下屏缝不误触；单屏贴地滑行不重复挤压', () => {
    const frames = withFakeFrames();
    try {
      const top: Rect = { x: 0, y: 0, width: 1920, height: 1080 };
      const bottom: Rect = { x: 0, y: 1080, width: 1920, height: 1080 };
      const dual = makeMotionSprite([top, bottom]);
      dual.sprite.startThrow(600, dual.space.bounds[0].maxY - 4, 0, 1800);
      frames.tick(16);
      assert.deepEqual(dual.played, []);
      assert.deepEqual(dual.squashes, []);
      frames.restore();
    } catch (err) {
      frames.restore();
      throw err;
    }

    const slideFrames = withFakeFrames();
    try {
      const single = makeMotionSprite();
      single.sprite.startThrow(300, single.space.bounds[0].maxY - 0.8, 500, 0);
      for (let i = 0; i < 400 && single.sprite.customPos === null && slideFrames.queued > 0; i++) {
        slideFrames.tick(16);
      }
      assert.notEqual(single.sprite.customPos, null, '应已滑行落定');
      assert.equal(single.squashes.length, 1, '收敛微跳与贴地滑行至落定只应触发一次 startSquash');
    } finally {
      slideFrames.restore();
    }
  });
});
