/**
 * 抛掷飞行（src/client/pet/motion/flight.ts）的契约测试：起飞后逐帧写 DOM 与提交实时位置、
 * 落定才提交收尾位置、停飞取消帧且迟到的帧不写、速度只在飞行中有效。
 * 用假 rAF / performance.now 驱动，位置断言读写入的 style 与提交记录。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_PHYSICS } from '../../../shared/physics/constants.ts';
import type { PetCollisionSlot } from '../../../shared/physics.ts';
import type { PhysicsParams } from '../../../shared/types.ts';
import { createFlight, type FlightDeps, type FlightImpact } from './flight.ts';

const viewport = { width: 1000, height: 500 };
const metrics = { size: 200, halfW: 100, halfH: 56.25, sideAllow: 62.5, bottomPad: 10 };

/** 假根节点：只留被写的四个 style 字段与包围盒。 */
function fakeRoot() {
  return {
    style: { left: '', top: '', right: '', bottom: '' },
    getBoundingClientRect: () => ({ left: 400, top: 100 }),
  } as unknown as HTMLDivElement;
}

/** 装假时钟与 rAF。 */
function withFakeFrames() {
  const previousRaf = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  const previousNow = performance.now;
  let now = 0;
  let pending: Array<{ id: number; cb: () => void }> = [];
  let seq = 0;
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
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = previousRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = previousCancel;
      performance.now = previousNow;
    },
  };
}

/** 造一套依赖：记录提交的位置、落地挤压与被写的盒子；可指定 id、共享站场与物理参数。 */
function harness(
  opts: {
    petId?: string;
    arena?: { slots: Record<string, PetCollisionSlot> };
    physics?: PhysicsParams;
  } = {},
) {
  const root = fakeRoot();
  const live: Array<{ rx: number; ry: number }> = [];
  const finals: Array<{ rx: number; ry: number }> = [];
  const landings: number[] = [];
  const impacts: FlightImpact[] = [];
  const arena = opts.arena ?? { slots: {} };
  const physics = opts.physics ?? DEFAULT_PHYSICS;
  let box: { x: number; y: number } | null = null;
  const deps: FlightDeps = {
    root: () => root,
    metrics: () => metrics,
    viewport: () => viewport,
    physics: () => physics,
    arena: () => arena,
    petId: opts.petId ?? 'main',
    box: () => box,
    setBox: (next) => {
      box = next;
    },
    commitLive: (center) => live.push(center),
    commitFinal: (center) => finals.push(center),
    onLanding: (impactVy) => landings.push(impactVy),
    onImpact: (impact) => impacts.push(impact),
  };
  return { flight: createFlight(deps), root, live, finals, landings, impacts, box: () => box };
}

describe('createFlight —— 飞行与落定', () => {
  test('起飞即排帧，首帧写 DOM 与实时位置', () => {
    const frames = withFakeFrames();
    try {
      const { flight, root, live } = harness();
      flight.start(400, 100, 0, 0);
      assert.equal(flight.isFlying(), true);
      assert.equal(frames.queued, 1);
      frames.tick(16);
      assert.notEqual(root.style.left, '', '飞行中应写 left');
      assert.equal(root.style.right, 'auto');
      assert.equal(live.length, 1);
    } finally {
      frames.restore();
    }
  });

  test('落定只提交一次收尾位置，且停止排帧', () => {
    const frames = withFakeFrames();
    try {
      const { flight, finals } = harness();
      // 从贴地高度静止起飞：第一帧就该判定落地静止。
      flight.start(400, 500 - metrics.halfH * 2, 0, 0);
      for (let i = 0; i < 200 && frames.queued > 0; i++) frames.tick(16);
      assert.equal(finals.length, 1, '收尾位置只提交一次');
      assert.equal(flight.isFlying(), false);
      assert.equal(frames.queued, 0);
    } finally {
      frames.restore();
    }
  });

  test('落定位置在盒子边界内：不会飞出视口底部', () => {
    const frames = withFakeFrames();
    try {
      const { flight, finals } = harness();
      flight.start(400, 100, 900, 900);
      for (let i = 0; i < 800 && frames.queued > 0; i++) frames.tick(16);
      const last = finals[finals.length - 1];
      assert.ok(last !== undefined, '应已落定');
      const boxHeight = (metrics.size * 9) / 16;
      const y = last.ry * viewport.height - metrics.halfH;
      assert.ok(y <= viewport.height - boxHeight + 1e-6, `落定 y 应在边界内：${y}`);
      assert.ok(last.rx >= 0 && last.rx <= 1, `横向比例应归一化：${last.rx}`);
    } finally {
      frames.restore();
    }
  });

  test('每次落地都带正的冲击速度，落定后不再追加', () => {
    const frames = withFakeFrames();
    try {
      const { flight, landings } = harness();
      flight.start(400, 100, 0, 0);
      for (let i = 0; i < 800 && frames.queued > 0; i++) frames.tick(16);
      assert.ok(landings.length >= 1, '至少应压一次首帧');
      for (const impact of landings) assert.ok(impact > 0, `冲击速度应为正：${impact}`);
      const settled = landings.length;
      frames.tick(16);
      assert.equal(landings.length, settled, '落定后不再触发');
    } finally {
      frames.restore();
    }
  });
});

describe('createFlight —— 速度与停飞', () => {
  test('速度只在飞行中有效，飞完归零', () => {
    const frames = withFakeFrames();
    try {
      const { flight } = harness();
      assert.deepEqual(flight.velocity(), { vx: 0, vy: 0 });
      flight.start(400, 100, 300, -200);
      frames.tick(16);
      const vel = flight.velocity();
      assert.ok(vel.vx !== 0 || vel.vy !== 0, '飞行中应能读到速度');
      for (let i = 0; i < 400 && frames.queued > 0; i++) frames.tick(16);
      assert.deepEqual(flight.velocity(), { vx: 0, vy: 0 });
    } finally {
      frames.restore();
    }
  });

  test('停飞取消帧：位置与提交都冻结在停飞那一刻', () => {
    const frames = withFakeFrames();
    try {
      const { flight, root, live } = harness();
      flight.start(400, 100, 300, 0);
      frames.tick(16);
      const leftBeforeStop = root.style.left;
      const liveBeforeStop = live.length;

      flight.stop();
      assert.equal(flight.isFlying(), false);
      assert.equal(frames.queued, 0, '停飞后不应还有排队的帧');
      frames.tick(16);
      assert.equal(root.style.left, leftBeforeStop);
      assert.equal(live.length, liveBeforeStop);
    } finally {
      frames.restore();
    }
  });
});

describe('createFlight —— 外部写入速度', () => {
  test('setVelocity 是改写：给的是绝对速度，不叠加自身速度', () => {
    const frames = withFakeFrames();
    try {
      const { flight } = harness();
      flight.setVelocity(500, 0); // 没在跑：无效果
      assert.deepEqual(flight.velocity(), { vx: 0, vy: 0 });

      flight.start(400, 100, 300, 0);
      frames.tick(16);
      assert.equal(Math.round(flight.velocity().vx), 300);
      flight.setVelocity(500, 0);
      assert.equal(Math.round(flight.velocity().vx), 500, '应改写为 500 而不是 300+500');
    } finally {
      frames.restore();
    }
  });

  test('impulse 是叠加：只对已经在跑的宠物生效', () => {
    const frames = withFakeFrames();
    try {
      const { flight } = harness();
      flight.impulse(400, 0); // 没在跑：忽略，起不起飞由卡片装配决定
      assert.equal(flight.isFlying(), false);
      assert.deepEqual(flight.velocity(), { vx: 0, vy: 0 });

      flight.start(400, 100, 100, 0);
      frames.tick(16);
      flight.impulse(200, 0);
      assert.ok(flight.velocity().vx > 250, `冲量应加进速度：${flight.velocity().vx}`);
    } finally {
      frames.restore();
    }
  });
});

describe('createFlight —— 两只互撞不放大速度', () => {
  test('对撞后双方速率不超过入射速率，连跑多帧也不增长', () => {
    const frames = withFakeFrames();
    try {
      const arena = { slots: {} as Record<string, PetCollisionSlot> };
      // 零重力：只验水平对撞，别把落地竖直速度算进峰值。
      const physics: PhysicsParams = { ...DEFAULT_PHYSICS, gravity: 0, petCollision: true };
      const a = harness({ petId: 'a', arena, physics });
      const b = harness({ petId: 'b', arena, physics });
      const register = (petId: string, target: ReturnType<typeof harness>): void => {
        arena.slots[petId] = {
          size: metrics.size,
          bottomPad: metrics.bottomPad,
          getBox: () => target.box(),
          getVel: () => target.flight.velocity(),
          applyVelocity: (vx, vy) => target.flight.setVelocity(vx, vy),
        };
      };
      register('a', a);
      register('b', b);

      a.flight.start(300, 100, 600, 0);
      b.flight.start(500, 100, -600, 0);
      let peak = 0;
      for (let i = 0; i < 24; i++) {
        frames.tick(16);
        for (const flight of [a.flight, b.flight]) {
          const vel = flight.velocity();
          peak = Math.max(peak, Math.hypot(vel.vx, vel.vy));
        }
      }
      assert.ok(peak <= 601, `碰撞不应放大速度：峰值 ${peak}`);
    } finally {
      frames.restore();
    }
  });
});

describe('createFlight —— 多子步高速砸地与贴地滑行锁', () => {
  const maxY = viewport.height - metrics.halfH * 2;

  test('高速砸地同帧弹离 maxY - 1：当帧同时触发 onImpact 与 onLanding，落回可再次触发', () => {
    const frames = withFakeFrames();
    try {
      const { flight, landings, impacts, box } = harness();
      flight.start(400, maxY - 2.5, 0, 2400);
      frames.tick(16);
      assert.ok((box()?.y ?? maxY) < maxY - 10, '首帧末应已反弹离开 maxY - 1 容差区');
      assert.equal(impacts.length, 1);
      assert.equal(impacts[0]?.kind, 'floor');
      assert.ok((impacts[0]?.speed ?? 0) >= 2400);
      assert.deepEqual(landings, [2400], '中间子步触底即使帧末已离地也必须触发一次 onLanding');

      for (let i = 0; i < 200 && landings.length < 2 && frames.queued > 0; i++) frames.tick(16);
      assert.equal(landings.length, 2, '首帧离地解锁后，下一次落回地面应继续触发 onLanding');
    } finally {
      frames.restore();
    }
  });

  test('触地后收敛微跳并沿地面滑行至落定：onLanding 只触发一次，不连发', () => {
    const frames = withFakeFrames();
    try {
      const { flight, landings, finals } = harness();
      flight.start(200, maxY - 0.8, 500, 0);
      for (let i = 0; i < 400 && frames.queued > 0; i++) frames.tick(16);
      assert.equal(finals.length, 1, '应已滑行落定');
      assert.equal(landings.length, 1, '收敛微跳与贴地滑行不应重复触发 onLanding');
    } finally {
      frames.restore();
    }
  });
});
