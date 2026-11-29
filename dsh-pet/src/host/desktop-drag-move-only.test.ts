/**
 * 桌面端「拖拽只移动位置」接线测试：把 sprite/input.js 用替身全局加载一遍，只断言松手分支。
 *
 * 为什么不只测 decideRelease：桌面宠物跑在 Electron helper 里，松手判定由这段经典 script 自己算，
 * 根本不经过网页宠物的 drag-release.ts。开关若只接网页那侧，桌面里的宠物照样会飞出去——
 * 这正是实机反馈过的 bug，所以这里真跑一遍脚本、读行为。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** 替身全局：经典 script 里的 PetSprite / S / VIEW / toLocal / window 都要能解析到。 */
const globals = globalThis as unknown as Record<string, unknown>;

/** 松手估算返回的初速；null 表示「不够快」。 */
let releaseVelocity: { vx: number; vy: number } | null = null;

globals.PetSprite = function PetSprite() {};
globals.VIEW = { x: 0, y: 0, w: 1000, h: 800 };
globals.toLocal = (v: number): number => v;
globals.window = { __dshPetDebug: {} };
globals.S = {
  pick: <T>(list: T[]): T => list[0],
  estimateReleaseVelocity: () => releaseVelocity,
  slingshotPower: () => 1,
  pullAngle: () => 0,
  slingshotVelocity: () => ({ vx: 900, vy: 0 }),
};
require('../../runtime/electron-helper/sprite/input.js');

const spriteProto = (globals.PetSprite as { prototype: Record<string, unknown> }).prototype;

/** onPointerUp 用到的全部状态；throwState 与 dragState 的字段与真实精灵同形。 */
interface Sprite {
  pet: { id: string };
  halfW: number;
  halfH: number;
  size: number;
  pos: { x: number; y: number };
  physics: { throwPower: number; dragMoveOnly?: boolean };
  dragState: {
    active: boolean;
    dragging: boolean;
    sling: boolean;
    sx: number;
    sy: number;
    petX: number;
    petY: number;
    anchorX: number;
    anchorY: number;
  };
  dragTrail: { t: number; x: number; y: number }[];
  hit: { classList: { remove: (name: string) => void } };
  winOffset: { x: number; y: number };
  hitRect: { x: number; y: number; w: number; h: number };
  tipCursor: unknown;
  animations: { drag: string[]; idle: string[] };
  sleeping: boolean;
  justDragged: boolean;
  customPos: { rx: number; ry: number } | null;
  throws: { px: number; py: number; vx: number; vy: number }[];
  stopDragFollow(): void;
  syncInputBusy(): void;
  setTip(on: boolean): void;
  resumeWorkStatusAnim(): boolean;
  playOnce(anim: string): void;
  startThrow(px: number, py: number, vx: number, vy: number): void;
  position(): void;
  onPointerUp(e?: unknown): void;
}

/** 造一只刚拖完、正待松手的精灵。 */
const makeSprite = (physics: Sprite['physics'], sling = false): Sprite => {
  const sprite = Object.assign(Object.create(spriteProto), {
    pet: { id: 'whale-girl' },
    halfW: 40,
    halfH: 40,
    size: 160,
    pos: { x: 300, y: 200 },
    physics,
    dragState: {
      active: true,
      dragging: true,
      sling,
      sx: 0,
      sy: 0,
      petX: 0,
      petY: 0,
      anchorX: 0,
      anchorY: 0,
    },
    dragTrail: [{ t: 0, x: 0, y: 0 }],
    hit: { classList: { remove: () => {} } },
    winOffset: { x: 0, y: 0 },
    hitRect: { x: 0, y: 0, w: 160, h: 160 },
    tipCursor: null,
    animations: { drag: ['drag'], idle: ['idle'] },
    sleeping: false,
    justDragged: false,
    customPos: null,
    throws: [] as Sprite['throws'],
    stopDragFollow: () => {},
    syncInputBusy: () => {},
    setTip: () => {},
    resumeWorkStatusAnim: () => false,
    playOnce: () => {},
    startThrow(px: number, py: number, vx: number, vy: number) {
      this.throws.push({ px, py, vx, vy });
    },
    position: () => {},
  }) as Sprite;
  return sprite;
};

describe('sprite/input.js —— 拖拽只移动位置', () => {
  test('开关打开 + 甩得很快：松手不抛掷，原地放下', () => {
    releaseVelocity = { vx: 1200, vy: 0 };
    const sprite = makeSprite({ throwPower: 1, dragMoveOnly: true });
    // 松手事件：screenX 有限值才会走拖拽分支
    (sprite as unknown as { onPointerUp(e: unknown): void }).onPointerUp({ screenX: 320, clientX: 20, clientY: 20 });
    assert.equal(sprite.throws.length, 0, 'dragMoveOnly 不该起抛掷');
    assert.deepEqual(sprite.customPos, { rx: (300 + 40) / 1000, ry: (200 + 40) / 800 }, '应记下松手位置');
  });

  test('开关打开 + 弹弓手势：也不起抛', () => {
    releaseVelocity = null;
    const sprite = makeSprite({ throwPower: 1, dragMoveOnly: true }, true);
    (sprite as unknown as { onPointerUp(e: unknown): void }).onPointerUp({ screenX: 500, clientX: 20, clientY: 20 });
    assert.equal(sprite.throws.length, 0, 'dragMoveOnly 应该连弹弓一起关掉');
    assert.deepEqual(sprite.customPos, { rx: (300 + 40) / 1000, ry: (200 + 40) / 800 });
  });

  test('开关关闭时行为不变：快甩照样抛，弹弓照样弹', () => {
    releaseVelocity = { vx: 1200, vy: 0 };
    const thrown = makeSprite({ throwPower: 1, dragMoveOnly: false });
    (thrown as unknown as { onPointerUp(e: unknown): void }).onPointerUp({ screenX: 320, clientX: 20, clientY: 20 });
    assert.equal(thrown.throws.length, 1);
    assert.deepEqual(thrown.throws[0], { px: 300, py: 200, vx: 1200, vy: 0 });
    assert.equal(thrown.customPos, null, '抛掷路径不该落 customPos');

    const slinged = makeSprite({ throwPower: 1, dragMoveOnly: false }, true);
    (slinged as unknown as { onPointerUp(e: unknown): void }).onPointerUp({ screenX: 500, clientX: 20, clientY: 20 });
    assert.equal(slinged.throws.length, 1);
    assert.deepEqual(slinged.throws[0], { px: 300, py: 200, vx: 900, vy: 0 });
  });
});
