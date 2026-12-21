/**
 * 指针拖拽（src/client/pet/motion/drag.ts）的契约测试：按下态与拖拽阈值、松手三种去向（原地放下/甩抛/弹弓）、
 * 点击互动与「刚拖完」的忽略窗口、冻结时本地解冻。
 * 用假 DOM 元素、假指针事件与假 rAF 驱动，断言落在记录的回调上。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_PHYSICS } from '../../../shared/physics/constants.ts';
import { IMPACT_ANIM_MIN_SPEED } from '../../../shared/physics/impact.ts';
import { createDrag, type DragCard } from './drag.ts';

/** 假根元素：只留拖拽用到的几个方法。 */
function fakeEl() {
  const classes = new Set<string>();
  return {
    classList: {
      add: (name: string) => classes.add(name),
      remove: (name: string) => classes.delete(name),
    },
    hasClass: (name: string) => classes.has(name),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    hasPointerCapture: () => true,
    dispatchEvent: () => true,
    style: { transform: '' },
    /** 盒 200×112.5，左上角 (400, 300)。 */
    getBoundingClientRect: () => ({ left: 400, top: 300, right: 600, bottom: 412.5, width: 200, height: 112.5 }),
  };
}

/** 造一个指针事件；只需要处理器读到的字段。 */
function pointer(el: ReturnType<typeof fakeEl>, x: number, y: number, button = 0, pointerType = 'mouse') {
  return {
    button,
    pointerId: 1,
    pointerType,
    clientX: x,
    clientY: y,
    currentTarget: el as unknown as HTMLDivElement,
  } as unknown as React.PointerEvent<HTMLDivElement>;
}

/** 假 window：只收 mouseup 监听，用来模拟指针捕获丢失后唯一到达的那次松开。 */
function withFakeWindow() {
  const scope = globalThis as { window?: unknown };
  const previous = scope.window;
  const listeners = new Set<(e: MouseEvent) => void>();
  scope.window = {
    addEventListener: (type: string, fn: (e: MouseEvent) => void) => {
      if (type === 'mouseup') listeners.add(fn);
    },
    removeEventListener: (type: string, fn: (e: MouseEvent) => void) => {
      if (type === 'mouseup') listeners.delete(fn);
    },
  };
  return {
    /** 还挂着的 mouseup 监听数。 */
    get count(): number {
      return listeners.size;
    },
    /** 派发一次 mouseup；默认是左键完全松开。 */
    mouseUp(x: number, y: number, init: { button?: number; buttons?: number } = {}): void {
      const event = { button: init.button ?? 0, buttons: init.buttons ?? 0, clientX: x, clientY: y } as MouseEvent;
      for (const fn of [...listeners]) fn(event);
    },
    restore(): void {
      scope.window = previous;
    },
  };
}

/** node 里没有 MouseEvent：长按菜单会构造一个 contextmenu，这里用最小替身顶住。 */
function withFakeMouseEvent() {
  const scope = globalThis as { MouseEvent?: unknown };
  const previous = scope.MouseEvent;
  scope.MouseEvent = class {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  };
  return {
    restore: (): void => {
      scope.MouseEvent = previous;
    },
  };
}

/** 假时钟 + 假 rAF。 */
function withFakeFrames() {
  const previousRaf = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  const previousNow = performance.now;
  let now = 100000;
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
    advance(ms: number): void {
      now += ms;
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

/** 造一套能力 + 全部回调的记录。 */
function harness(extra: Partial<DragCard> = {}) {
  const el = fakeEl();
  const stage = fakeEl();
  let box: { x: number; y: number } | null = { x: 400, y: 300 };
  const { currentAnim: initialAnim = 'idle1', ...rest } = extra;
  let currentAnim = initialAnim;
  const calls = {
    stopFlight: 0,
    stopAutonomy: 0,
    releaseLock: 0,
    plays: [] as string[],
    once: [] as boolean[],
    flights: [] as Array<{ px: number; py: number; vx: number; vy: number }>,
    places: [] as Array<{ x: number; y: number }>,
    clicks: 0,
    squashes: 0,
    seqs: 0,
    tipOn: [] as boolean[],
  };
  const card: DragCard = {
    petId: 'main',
    size: 200,
    halfW: 100,
    halfH: 56.25,
    physics: DEFAULT_PHYSICS,
    dragAnims: ['drag1'],
    clickAnims: ['click1'],
    impactAnims: ['impact1'],
    impactEnabled: true,
    idleAnims: ['idle1'],
    get currentAnim() {
      return currentAnim;
    },
    setOnce: (on) => calls.once.push(on),
    playAnim: (name) => calls.plays.push(name),
    bumpSeq: () => {
      calls.seqs++;
    },
    markSquash: () => {
      calls.squashes++;
    },
    resumeWork: () => false,
    stopAutonomy: () => {
      calls.stopAutonomy++;
    },
    stopFlight: () => {
      calls.stopFlight++;
    },
    startFlight: (px, py, vx, vy) => calls.flights.push({ px, py, vx, vy }),
    isFrozen: () => false,
    releaseLock: () => {
      calls.releaseLock++;
    },
    grabVelocity: () => null,
    playClickSound: () => {
      calls.clicks++;
    },
    tipOn: () => false,
    placeTip: () => {},
    setTipOn: (on) => calls.tipOn.push(on),
    root: () => el as unknown as HTMLDivElement,
    box: () => box,
    setBox: (next) => {
      box = next;
    },
    commitPlace: (point) => calls.places.push(point),
    ...rest,
  };
  return {
    drag: createDrag(() => card),
    el,
    stage,
    calls,
    setBox: (next: { x: number; y: number }) => {
      box = next;
    },
    setCurrentAnim: (name: string) => {
      currentAnim = name;
    },
  };
}

describe('createDrag —— 按下与阈值', () => {
  test('非左键：不进入按下态', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el } = harness();
      drag.onPointerDown(pointer(el, 500, 350, 2));
      assert.equal(drag.isActive(), false);
    } finally {
      frames.restore();
    }
  });

  test('左键按下：进入按下态，停飞、停弹簧、停走位各一次', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      assert.equal(drag.isActive(), true);
      assert.equal(calls.stopFlight, 1);
      assert.equal(calls.stopAutonomy, 1);
      assert.deepEqual(calls.tipOn, [false]);
    } finally {
      frames.restore();
    }
  });

  test('冻结时按下：本地解冻一次', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness({ isFrozen: () => true });
      drag.onPointerDown(pointer(el, 500, 350));
      assert.equal(calls.releaseLock, 1);
    } finally {
      frames.restore();
    }
  });

  test('未超过阈值的移动：不算拖拽，不播拖拽动画', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 502, 351));
      assert.deepEqual(calls.plays, []);
    } finally {
      frames.restore();
    }
  });

  test('超过阈值：进入拖拽并播拖拽动画，但不改写舞台位移（抓取点不跳）', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, stage, calls } = harness();
      stage.style.transform = 'translateY(10px)';
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      assert.deepEqual(calls.plays, ['drag1']);
      assert.equal(stage.style.transform, 'translateY(10px)', '舞台位移应保持恒定');
    } finally {
      frames.restore();
    }
  });
});

describe('createDrag —— 松手去向', () => {
  test('没拖动就松手：既不放也不飞，提示按松手位置复位', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerUp(pointer(el, 500, 350));
      assert.deepEqual(calls.places, []);
      assert.deepEqual(calls.flights, []);
      assert.deepEqual(calls.tipOn, [false, true]);
    } finally {
      frames.restore();
    }
  });

  test('慢慢拖动后松手：原地放下，提交的是当前包围盒', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      frames.advance(50);
      drag.onPointerMove(pointer(el, 540, 350));
      frames.advance(50);
      drag.onPointerMove(pointer(el, 560, 350));
      frames.advance(400); // 停顿够久，估算不出速度
      drag.onPointerUp(pointer(el, 560, 350));
      assert.equal(calls.flights.length, 0);
      assert.equal(calls.places.length, 1);
    } finally {
      frames.restore();
    }
  });

  test('快速甩动后松手：起飞而不是原地放下', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      frames.advance(20);
      drag.onPointerMove(pointer(el, 600, 350));
      frames.advance(20);
      drag.onPointerMove(pointer(el, 700, 350));
      frames.advance(20);
      drag.onPointerMove(pointer(el, 800, 350));
      drag.onPointerUp(pointer(el, 800, 350));
      assert.equal(calls.places.length, 0);
      assert.equal(calls.flights.length, 1);
      assert.ok(calls.flights[0]!.vx > 0, `应向右飞：${calls.flights[0]!.vx}`);
    } finally {
      frames.restore();
    }
  });

  test('弹弓：两次按下间隔够短，按拉距反向起飞', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerUp(pointer(el, 500, 350));
      frames.advance(60);
      // 第二次按下后往左上拽：松手应往右下飞。
      drag.onPointerDown(pointer(el, 500, 350));
      frames.advance(60);
      drag.onPointerMove(pointer(el, 420, 300));
      // 弹簧跟随只在真实 rAF 里推进，这里直接给出被拉到的位置。
      setBox({ x: 380, y: 280 });
      frames.advance(20);
      drag.onPointerUp(pointer(el, 420, 300));
      assert.equal(calls.flights.length, 1);
      const flight = calls.flights[0]!;
      assert.ok(flight.vx > 0 && flight.vy > 0, `拉向左上应往右下飞：vx=${flight.vx} vy=${flight.vy}`);
    } finally {
      frames.restore();
    }
  });
});

describe('createDrag —— 鼠标松开兜底', () => {
  test('指针捕获丢失、只来 mouseup：照样完成松手结算并复位拖拽态', () => {
    const frames = withFakeFrames();
    const win = withFakeWindow();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      frames.advance(50);
      drag.onPointerMove(pointer(el, 540, 350));
      frames.advance(400); // 停顿够久，结算是「原地放下」
      win.mouseUp(560, 350);
      assert.equal(calls.places.length, 1, '捕获丢失后 mouseup 应该完成松手结算');
      assert.equal(el.hasClass('dragging'), false, '拖拽类应该被摘掉');
      assert.deepEqual(calls.tipOn, [false, true], '提示应该复位');
    } finally {
      frames.restore();
      win.restore();
    }
  });

  test('正常 pointerup 之后再来的 mouseup：不结算第二次', () => {
    const frames = withFakeFrames();
    const win = withFakeWindow();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      frames.advance(50);
      drag.onPointerMove(pointer(el, 540, 350));
      frames.advance(400);
      drag.onPointerUp(pointer(el, 560, 350));
      assert.equal(win.count, 0, 'pointerup 之后不该还挂着兜底监听');
      win.mouseUp(560, 350);
      assert.equal(calls.places.length, 1, '同一次松手只能结算一次');
    } finally {
      frames.restore();
      win.restore();
    }
  });

  test('dispose：摘掉兜底监听，之后的 mouseup 不再结算', () => {
    const frames = withFakeFrames();
    const win = withFakeWindow();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      frames.advance(400);
      drag.dispose();
      assert.equal(win.count, 0, 'dispose 后不该留监听');
      win.mouseUp(560, 350);
      assert.equal(calls.places.length, 0, '卸载后不该再结算');
    } finally {
      frames.restore();
      win.restore();
    }
  });

  test('右键松开或还有别的键按着：不算松手', () => {
    const frames = withFakeFrames();
    const win = withFakeWindow();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      frames.advance(400);
      win.mouseUp(560, 350, { button: 2 });
      win.mouseUp(560, 350, { buttons: 2 });
      assert.equal(calls.places.length, 0, '非左键松开不该结算');
      win.mouseUp(560, 350);
      assert.equal(calls.places.length, 1, '左键松开仍然要结算');
    } finally {
      frames.restore();
      win.restore();
    }
  });
});

describe('createDrag —— 按压已结束时松手', () => {
  test('长按菜单结束了这次按压：松手照样摘类与复位提示，但不抛掷', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const frames = withFakeFrames();
    const win = withFakeWindow();
    const mouseEvent = withFakeMouseEvent();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350, 0, 'touch'));
      assert.equal(el.hasClass('dragging'), true, '按下时应该带上拖拽类');
      t.mock.timers.tick(500); // 长按到点：菜单接管，本次按压结束
      drag.onPointerUp(pointer(el, 500, 350, 0, 'touch'));
      assert.equal(el.hasClass('dragging'), false, '松手应该摘掉拖拽类');
      assert.deepEqual(calls.places, [], '按压已被菜单结束，不该原地放下');
      assert.deepEqual(calls.flights, [], '按压已被菜单结束，不该抛掷');
      assert.deepEqual(calls.tipOn, [false, true], '提示应该复位');
    } finally {
      frames.restore();
      win.restore();
      mouseEvent.restore();
    }
  });
});

describe('createDrag —— 点击', () => {
  test('单击：点击音效 + 点击动画 + 标记 Q 弹 + 递增换源序号', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerUp(pointer(el, 500, 350));
      drag.onClick();
      assert.equal(calls.clicks, 1);
      assert.deepEqual(calls.plays, ['click1']);
      assert.equal(calls.squashes, 1);
      assert.equal(calls.seqs, 1);
    } finally {
      frames.restore();
    }
  });

  test('刚拖完的 100ms 内：点击被忽略', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      frames.advance(400);
      drag.onPointerUp(pointer(el, 540, 350));
      assert.equal(drag.justDragged(), true);
      drag.onClick();
      assert.equal(calls.clicks, 0);
      frames.advance(150);
      drag.onClick();
      assert.equal(calls.clicks, 1);
    } finally {
      frames.restore();
    }
  });

  test('点击动画池为空：照样出声，但不播动画', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness({ clickAnims: [] });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerUp(pointer(el, 500, 350));
      drag.onClick();
      assert.equal(calls.clicks, 1);
      assert.deepEqual(calls.plays, []);
    } finally {
      frames.restore();
    }
  });
});

describe('createDrag —— 撞击', () => {
  test('正在播撞击动画：新撞击直接返回，不打断上一段', () => {
    const frames = withFakeFrames();
    try {
      const playing = harness({ currentAnim: 'impact1' });
      playing.drag.playImpact(IMPACT_ANIM_MIN_SPEED + 500);
      assert.deepEqual(playing.calls.plays, [], '上一段还在播时不应重播');
    } finally {
      frames.restore();
    }
  });

  test('当前不在播撞击动画：可以起新的一段', () => {
    const frames = withFakeFrames();
    try {
      const { drag, calls } = harness();
      drag.playImpact(IMPACT_ANIM_MIN_SPEED + 500);
      assert.deepEqual(calls.plays, ['impact1']);
    } finally {
      frames.restore();
    }
  });

  test('速度低于门槛：不播', () => {
    const frames = withFakeFrames();
    try {
      const { drag, calls } = harness();
      drag.playImpact(IMPACT_ANIM_MIN_SPEED - 1);
      assert.deepEqual(calls.plays, [], '轻碰不应触发撞击动画');
    } finally {
      frames.restore();
    }
  });

  test('开关关或池子为空：一次都不播', () => {
    const frames = withFakeFrames();
    try {
      const off = harness({ impactEnabled: false });
      off.drag.playImpact(IMPACT_ANIM_MIN_SPEED + 500);
      assert.deepEqual(off.calls.plays, [], '开关关掉时不应播');
      const empty = harness({ impactAnims: [] });
      empty.drag.playImpact(IMPACT_ANIM_MIN_SPEED + 500);
      assert.deepEqual(empty.calls.plays, [], '池子为空时不应播');
    } finally {
      frames.restore();
    }
  });
});

describe('createDrag —— 握持判定、抓握开场与坠落链', () => {
  const chain = {
    dragIntroAnims: ['reach1'],
    dragReleaseAnims: ['release1'],
    dragFallAnims: ['fall1'],
  };
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  test('超过阈值：直接回退旧循环（无 dragIntro 时悬空循环，once=false）', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness();
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      assert.deepEqual(calls.plays, ['drag1']);
      assert.deepEqual(calls.once, [false]);
    } finally {
      frames.restore();
    }
  });

  test('坠落链启用：握持未满 1.2s 不触发开场，快速拖拽松手仍然甩抛', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness({ ...chain, grabDelayMs: 1000 });
      drag.onPointerDown(pointer(el, 500, 350));
      frames.advance(20);
      drag.onPointerMove(pointer(el, 600, 350));
      frames.advance(20);
      drag.onPointerMove(pointer(el, 700, 350));
      frames.advance(20);
      drag.onPointerMove(pointer(el, 800, 350));
      drag.onPointerUp(pointer(el, 800, 350));
      assert.deepEqual(calls.plays, ['idle1'], '未触发抓取开场，只恢复待机');
      assert.equal(calls.places.length, 0);
      assert.equal(calls.flights.length, 1, '快速松手仍可甩抛');
      assert.ok(calls.flights[0]!.vx > 0, `应向右飞：${calls.flights[0]!.vx}`);
    } finally {
      frames.restore();
    }
  });

  test('坠落链启用：握持未满 1.2s 慢慢松手仍然原地放下', () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness({ ...chain, grabDelayMs: 1000 });
      drag.onPointerDown(pointer(el, 500, 350));
      frames.advance(50);
      drag.onPointerMove(pointer(el, 540, 350));
      frames.advance(50);
      drag.onPointerMove(pointer(el, 560, 350));
      frames.advance(400);
      drag.onPointerUp(pointer(el, 560, 350));
      assert.deepEqual(calls.plays, ['idle1']);
      assert.equal(calls.flights.length, 0);
      assert.equal(calls.places.length, 1);
    } finally {
      frames.restore();
    }
  });

  test('握持满判定时长：触发并播放第一段开场（once=true）', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls } = harness({ ...chain, grabDelayMs: 12 });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      assert.deepEqual(calls.plays, [], '未满握持判定前不播开场');
      await wait(35);
      assert.deepEqual(calls.plays, ['reach1']);
      assert.deepEqual(calls.once, [true]);
    } finally {
      frames.restore();
    }
  });

  test('开场第一段（伸手捏领）期间松手：就算拖得高也只移动位置，不坠落', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox, setCurrentAnim } = harness({ ...chain, grabDelayMs: 10 });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      await wait(30);
      setCurrentAnim('reach1');
      setBox({ x: 400, y: 120 });
      drag.onPointerUp(pointer(el, 540, 120));
      assert.equal(calls.flights.length, 0);
      assert.equal(calls.places.length, 1);
      assert.deepEqual(calls.plays, ['reach1', 'idle1']);
    } finally {
      frames.restore();
    }
  });

  test('第二段开场（提起离地）期间就算提到高处松手：只移动位置，不坠落（判定在提起离地播完之后）', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox, setCurrentAnim } = harness({
        ...chain,
        dragIntroAnims: ['reach1', 'lift1'],
        dragAnims: ['drag1'],
        grabDelayMs: 10,
      });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      await wait(30);
      setCurrentAnim('lift1'); // 已被提起段，但开场尚未全部播完、未记基准
      setBox({ x: 400, y: 120 });
      drag.onPointerUp(pointer(el, 540, 120));
      assert.equal(calls.flights.length, 0, '提起离地期间不触发坠落');
      assert.equal(calls.places.length, 1);
      assert.deepEqual(calls.plays, ['reach1', 'idle1']);
    } finally {
      frames.restore();
    }
  });

  test('悬空后记下基准（markLifted）时已在高处：之后没再上提就松手只移动位置（基准不从抓取点算）', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox, setCurrentAnim } = harness({ ...chain, grabDelayMs: 10 });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      await wait(30);
      setBox({ x: 400, y: 120 });
      setCurrentAnim('drag1');
      drag.markLifted();
      drag.onPointerUp(pointer(el, 540, 120));
      assert.equal(calls.flights.length, 0, '不得按抓取点高度算成提了很高');
      assert.equal(calls.places.length, 1);
      assert.deepEqual(calls.plays, ['reach1', 'idle1']);
    } finally {
      frames.restore();
    }
  });

  test('悬空后向上提过阈值再松手：播松手过渡并 vx=vy=0 直落', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox, setCurrentAnim } = harness({ ...chain, grabDelayMs: 10 });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      await wait(30);
      setBox({ x: 400, y: 260 });
      setCurrentAnim('drag1');
      drag.markLifted();
      setBox({ x: 400, y: 200 });
      drag.onPointerUp(pointer(el, 540, 250));
      assert.deepEqual(calls.plays, ['reach1', 'release1']);
      assert.deepEqual(calls.once, [true, true], '松手过渡只播一次');
      assert.equal(calls.places.length, 0);
      assert.equal(calls.flights.length, 1);
      assert.equal(calls.flights[0]!.vx, 0, '不沿甩动横抛');
      assert.equal(calls.flights[0]!.vy, 0, '从静止开始直落');
      assert.equal(calls.flights[0]!.px, 400);
      assert.equal(calls.flights[0]!.py, 200);
    } finally {
      frames.restore();
    }
  });

  test('悬空后上提不足阈值（10px < 12px）：只移动位置，不坠落', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox, setCurrentAnim } = harness({ ...chain, grabDelayMs: 10 });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      await wait(30);
      setBox({ x: 400, y: 260 });
      setCurrentAnim('drag1');
      drag.markLifted();
      setBox({ x: 400, y: 250 });
      drag.onPointerUp(pointer(el, 540, 280));
      assert.equal(calls.flights.length, 0);
      assert.equal(calls.places.length, 1);
    } finally {
      frames.restore();
    }
  });

  test('阈值边界：上提正好 12px 松手就触发坠落', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox, setCurrentAnim } = harness({ ...chain, grabDelayMs: 10 });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      await wait(30);
      setBox({ x: 400, y: 260 });
      setCurrentAnim('drag1');
      drag.markLifted();
      setBox({ x: 400, y: 248 }); // 正好 12px
      drag.onPointerUp(pointer(el, 540, 280));
      assert.deepEqual(calls.plays, ['reach1', 'release1']);
      assert.equal(calls.flights.length, 1);
      assert.equal(calls.places.length, 0);
    } finally {
      frames.restore();
    }
  });

  test('悬空循环中只横向挪动（未上提）：只移动位置，不做甩抛/坠落', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox, setCurrentAnim } = harness({ ...chain, grabDelayMs: 10 });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      await wait(30);
      setCurrentAnim('drag1');
      drag.markLifted();
      setBox({ x: 300, y: 300 });
      drag.onPointerUp(pointer(el, 400, 350));
      assert.equal(calls.flights.length, 0);
      assert.equal(calls.places.length, 1);
    } finally {
      frames.restore();
    }
  });

  test('悬空循环中从基准再上提 ≥12px 松手：播松手过渡并直落', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox, setCurrentAnim } = harness({ ...chain, grabDelayMs: 10 });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      await wait(30);
      setCurrentAnim('drag1');
      drag.markLifted();
      setBox({ x: 400, y: 230 });
      drag.onPointerUp(pointer(el, 540, 280));
      assert.deepEqual(calls.plays, ['reach1', 'release1']);
      assert.deepEqual(calls.once, [true, true]);
      assert.equal(calls.flights.length, 1);
      assert.equal(calls.flights[0]!.vx, 0);
      assert.equal(calls.flights[0]!.vy, 0);
      assert.equal(calls.places.length, 0);
    } finally {
      frames.restore();
    }
  });

  test('没配 dragRelease：悬空后松手直接切坠落循环（once=false）并直落', async () => {
    const frames = withFakeFrames();
    try {
      const { drag, el, calls, setBox, setCurrentAnim } = harness({
        dragIntroAnims: ['reach1'],
        dragFallAnims: ['fall1'],
        grabDelayMs: 10,
      });
      drag.onPointerDown(pointer(el, 500, 350));
      drag.onPointerMove(pointer(el, 540, 350));
      await wait(30);
      setCurrentAnim('drag1');
      drag.markLifted();
      setBox({ x: 400, y: 200 });
      drag.onPointerUp(pointer(el, 540, 250));
      assert.deepEqual(calls.plays, ['reach1', 'fall1']);
      assert.deepEqual(calls.once, [true, false]);
      assert.equal(calls.flights.length, 1);
      assert.equal(calls.flights[0]!.vx, 0);
      assert.equal(calls.flights[0]!.vy, 0);
    } finally {
      frames.restore();
    }
  });

  test('未配置 dragFall：保持旧行为（拖拽立即播动画，慢慢松手原地放下）', () => {
    const frames = withFakeFrames();
    try {
      const slow = harness({ dragIntroAnims: ['reach1'] });
      slow.drag.onPointerDown(pointer(slow.el, 500, 350));
      frames.advance(50);
      slow.drag.onPointerMove(pointer(slow.el, 540, 350));
      frames.advance(50);
      slow.drag.onPointerMove(pointer(slow.el, 560, 350));
      frames.advance(400);
      slow.drag.onPointerUp(pointer(slow.el, 560, 350));
      assert.deepEqual(slow.calls.plays, ['reach1', 'idle1']);
      assert.equal(slow.calls.places.length, 1);
      assert.equal(slow.calls.flights.length, 0);
    } finally {
      frames.restore();
    }
  });
});
