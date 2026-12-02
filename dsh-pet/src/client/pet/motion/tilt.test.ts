/**
 * 飞行倾斜驱动（src/client/pet/motion/tilt.ts）的契约测试：按速度写角度、停飞后缓动回站直角、
 * 回正目标跟重力走、挤压占用 transform 时让位。
 * 用假 rAF / performance.now 驱动，不依赖真实动画时钟。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createTiltDriver } from './tilt.ts';

/** 假视频元素：只留被写的 transform。 */
function fakeVideo() {
  return { style: { transform: '' } } as unknown as HTMLVideoElement;
}

/** 装一套假时钟与 rAF，返回推进一帧的入口与还原函数。 */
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
    /** 推进若干毫秒并跑掉当前排队的帧。 */
    tick(ms: number): void {
      now += ms;
      const due = pending;
      pending = [];
      for (const entry of due) entry.cb();
    },
    /** 还有没有排队中的帧。 */
    get queued(): number {
      return pending.length;
    },
    /** 把排队中的帧跑完（不推进时钟时用于观察是否还会自续）。 */
    drain(): void {
      for (let i = 0; i < 200 && pending.length > 0; i += 1) this.tick(16);
    },
    restore(): void {
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = previousRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = previousCancel;
      performance.now = previousNow;
    },
  };
}

describe('createTiltDriver —— 按速度写角度', () => {
  test('倾斜写在镜像之前；朝左不写镜像；元素没挂上时不抛错', () => {
    const frames = withFakeFrames();
    try {
      const el = fakeVideo();
      const right = createTiltDriver({ el: () => el, facing: () => 'right' });
      right.follow(1000, 0);
      assert.equal(el.style.transform, 'rotate(90deg) scaleX(-1)', '倾斜应在镜像之前');

      const left = createTiltDriver({ el: () => el, facing: () => 'left' });
      left.follow(0, 1000);
      assert.equal(el.style.transform, 'rotate(180deg)');

      const detached = createTiltDriver({ el: () => null, facing: () => 'left' });
      detached.follow(1000, 0);
      assert.equal(detached.deg(), 90, '元素没挂上时只记角度');
    } finally {
      frames.restore();
    }
  });

  test('慢速也按方向取角，飞行中不排回正帧', () => {
    const frames = withFakeFrames();
    try {
      const el = fakeVideo();
      const tilt = createTiltDriver({ el: () => el, facing: () => 'left' });
      tilt.follow(1000, 0);
      tilt.follow(10, 0);
      assert.equal(tilt.deg(), 90, '慢速仍按方向取角');
      tilt.follow(0, -100);
      assert.equal(tilt.deg(), 0, '接近顶点仍按方向');
      tilt.follow(0, 1000);
      assert.equal(tilt.deg(), 180, '落下后按新方向取角');
      assert.equal(frames.queued, 0, '飞行中不排回正帧');
    } finally {
      frames.restore();
    }
  });
});

describe('createTiltDriver —— 停飞后回正', () => {
  test('逐帧收敛到站直角，归零后停帧并写回空串', () => {
    const frames = withFakeFrames();
    try {
      const el = fakeVideo();
      const tilt = createTiltDriver({ el: () => el, facing: () => 'left' });
      tilt.follow(0, 1000);
      tilt.rest();
      assert.equal(frames.queued, 1, 'rest 应起一条回正帧');
      frames.drain();
      assert.equal(tilt.deg(), 0, '应回到直立');
      assert.equal(el.style.transform, '', '归零后写回空串');
      assert.equal(frames.queued, 0, '归零后停帧');
    } finally {
      frames.restore();
    }
  });

  test('站直角跟着重力走，回正途中改目标也跟得上', () => {
    const frames = withFakeFrames();
    try {
      const el = fakeVideo();
      let target = 0;
      const tilt = createTiltDriver({ el: () => el, facing: () => 'left', upright: () => target });
      tilt.follow(0, 1000);
      tilt.rest();
      frames.tick(16);
      target = -90; // 回正途中手机转了方向
      frames.drain();
      assert.equal(tilt.deg(), -90, '停在重力反方向，不是屏幕竖直');
    } finally {
      frames.restore();
    }
  });

  test('已静止：不按噪声速度取角，朝站直角收', () => {
    const frames = withFakeFrames();
    try {
      const el = fakeVideo();
      const tilt = createTiltDriver({ el: () => el, facing: () => 'left', upright: () => -90 });
      tilt.follow(0, 1000);
      assert.equal(tilt.deg(), 180, '下落时倒立');
      // 贴在面上、速度已在噪声量级：这时按方向取角就会乱翻。
      tilt.follow(0.4, 0.2, true);
      assert.equal(tilt.deg(), 180, '静止时不按噪声改角度');
      frames.drain();
      assert.equal(tilt.deg(), -90, '收到重力反方向');
    } finally {
      frames.restore();
    }
  });

  test('回正途中重新起飞：旧帧自弃，角度立刻跟速度', () => {
    const frames = withFakeFrames();
    try {
      const el = fakeVideo();
      const tilt = createTiltDriver({ el: () => el, facing: () => 'left' });
      tilt.follow(0, 1000);
      tilt.rest();
      frames.tick(16);
      tilt.follow(-1000, 0);
      assert.equal(tilt.deg(), -90, '重新起飞应按新速度取角');
      frames.tick(16);
      assert.equal(tilt.deg(), -90, '被取消的回正帧不再改角度');
    } finally {
      frames.restore();
    }
  });
});

describe('createTiltDriver —— 让位与重写', () => {
  test('开关关掉：姿态恒为直立，不写旋转', () => {
    const frames = withFakeFrames();
    try {
      const el = fakeVideo();
      const tilt = createTiltDriver({ el: () => el, facing: () => 'left', enabled: () => false });
      tilt.follow(1000, 0);
      assert.equal(tilt.deg(), 0, '关了就不该取角');
      assert.equal(el.style.transform, '', '也不该写旋转');
      tilt.follow(0, 1000, true);
      assert.equal(tilt.deg(), 0);
    } finally {
      frames.restore();
    }
  });

  test('挤压占用 transform 时不写样式，但角度照常更新', () => {
    const frames = withFakeFrames();
    try {
      const el = fakeVideo();
      let busy = true;
      const tilt = createTiltDriver({ el: () => el, facing: () => 'left', suspended: () => busy });
      tilt.follow(1000, 0);
      assert.equal(el.style.transform, '', '挤压期间不该抢写');
      assert.equal(tilt.deg(), 90, '角度仍要更新，挤压帧自己会读');
      busy = false;
      tilt.refresh();
      assert.equal(el.style.transform, 'rotate(90deg)');
    } finally {
      frames.restore();
    }
  });
});
