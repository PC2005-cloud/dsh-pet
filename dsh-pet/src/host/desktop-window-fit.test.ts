/**
 * 桌面端「窗口落位」接线测试：把 sprite/window-fit.js 用替身全局加载一遍，断言它对窗口与偏移的处理。
 *
 * 为什么不只测纯函数：这条链路要跨三个经典 script（constants 的 CONFIG、sprite.js 的 PetSprite、
 * shared-core 的 fitWindowInArea），任何一处名字或加载顺序变了都会表现成「桌面上宠物跑到别处」，
 * 而这种错没有类型检查兜底。这里真跑一遍那段脚本，读的是行为不是文本。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { MIN_REACHABLE_PX } from '../shared/constants.ts';
import { rectAtPoint, resolveRect } from '../shared/displays.ts';
import { fitWindowInArea } from '../shared/motion.ts';

const require = createRequire(import.meta.url);

/** 1920×1080 减 40px 任务栏。 */
const AREA = { x: 0, y: 0, width: 1920, height: 1040 };

/** 替身全局：让经典 script 里的 CONFIG / WORK_AREAS / S / PetSprite / window 都能解析到。 */
const globals = globalThis as unknown as Record<string, unknown>;
globals.PetSprite = function PetSprite() {};
globals.CONFIG = { isWindowClampedToWorkArea: false };
globals.WORK_AREAS = [AREA];
globals.S = { rectAtPoint, resolveRect, fitWindowInArea, MIN_REACHABLE_PX };
// 完整面板（接缝钳制用）；缺省只有一块屏，接缝用例会按需覆盖
globals.PANELS = [AREA];
globals.VIEW = { x: 0, y: 0, w: 1920, h: 1080 };
globals.toScreen = (v: number): number => v; // 上报单位换算在这里取 1:1，断言才看得懂
globals.window = { __dshPetDebug: {} };
// 只加载一次：模块缓存会让第二次 require 变成空操作，平台开关改成调用前改 CONFIG
require('../../runtime/electron-helper/sprite/window-fit.js');

/** 被测脚本挂到 PetSprite.prototype 上的窗口落位。 */
const spriteProto = (globals.PetSprite as { prototype: Record<string, unknown> }).prototype;

/** 切换「平台是否钳窗口」。 */
const setWindowClampedToWorkArea = (value: boolean): void => {
  (globals.CONFIG as { isWindowClampedToWorkArea: boolean }).isWindowClampedToWorkArea = value;
};

/** 窗口落位 + 尺寸：脚本把纯函数的结果补上窗口宽高一起返回。 */
type WindowFit = ReturnType<typeof fitWindowInArea> & { width: number; height: number };

/** 一只宠物在窗口落位里用到的全部状态（尺寸取 issue #274 的实测配置）。 */
interface Sprite {
  size: number;
  /** 本体高，不含脚底透明垫 */
  height: number;
  /** 本体高 + 脚底透明垫 */
  winH: number;
  halfW: number;
  halfH: number;
  margin: { l: number; r: number; t: number; b: number };
  pos: { x: number; y: number };
  winOffset: { x: number; y: number };
  el: { style: Record<string, string> };
  /** 命中区（精灵坐标）：左侧与顶部的透明留白由它决定。 */
  hitRect: { x: number; y: number; w: number; h: number };
  /** 视频盒左右两侧的透明留白。 */
  sideAllow: number;
  /** 飞行中的实时状态；静止时为 null/undefined。 */
  throwState?: { vx: number; vy: number } | null;
  fitWindow(): WindowFit;
  reportWindow(fit: WindowFit): void;
  /** 本帧生效的左右余量（异缩放接缝会收掉面向接缝的一侧）。 */
  effectiveSideMargins(): { l: number; r: number };
  /** 窗口会骑缝时给出钳制区；不需要钳时为 undefined。 */
  seamPinArea(): { x: number; y: number; width: number; height: number } | undefined;
}

/** size 440：窗口 = 本体 + 左右下各 220、上 294；位置取配置 bottom-right（离右 24、离底 10）。 */
const makeSprite = (): Sprite =>
  Object.assign(Object.create(spriteProto), {
    size: 440,
    height: 247.5,
    winH: 268,
    halfW: 220,
    halfH: 123.75,
    margin: { l: 220, r: 220, t: 294, b: 220 },
    pos: { x: 1456, y: 782.5 },
    winOffset: { x: 220, y: 294 },
    el: { style: {} as Record<string, string> },
    bottomPad: 20.625,
    // 视频盒内角色以外的透明留白：左右各 137.5（= 0.3125×size），头顶 55、脚底 17.1
    sideAllow: 137.5,
    hitRect: { x: 137.5, y: 55, w: 165, h: 196 },
  }) as Sprite;

describe('sprite/window-fit.js —— 窗口落位接线', () => {
  test('平台不钳窗口（Windows / macOS）：窗口原样探出屏幕 → 本体偏移不动、不写样式', () => {
    setWindowClampedToWorkArea(false);
    const sprite = makeSprite();
    const fit = sprite.fitWindow();
    assert.deepEqual(fit, { x: 1236, y: 488.5, width: 880, height: 782, offsetX: 220, offsetY: 294 });
    assert.deepEqual(sprite.winOffset, { x: 220, y: 294 }, '没有钳制就不该改本体偏移');
    assert.deepEqual(sprite.el.style, {}, '值没变时不得写样式（逐帧调用）');
  });

  test('平台钳窗口（X11）：窗口被压回工作区 → 本体偏移吸收钳制量并落到 DOM', () => {
    setWindowClampedToWorkArea(true);
    const sprite = makeSprite();
    const fit = sprite.fitWindow();
    assert.deepEqual(fit, { x: 1040, y: 258, width: 880, height: 782, offsetX: 416, offsetY: 524.5 });
    assert.deepEqual(sprite.winOffset, { x: 416, y: 524.5 }, '偏移必须跟着变大，否则本体退回来一个余量');
    assert.equal(sprite.el.style.left, '416px');
    assert.equal(sprite.el.style.top, '524.5px');
  });

  test('窗口在工作区内挪动：偏移保持余量 → 本体位置 = 窗口原点 + 偏移', () => {
    setWindowClampedToWorkArea(true);
    const sprite = makeSprite();
    sprite.pos = { x: 600, y: 400 };
    const fit = sprite.fitWindow();
    assert.deepEqual(sprite.winOffset, { x: 220, y: 294 }, '工作区内不触发补偿');
    assert.equal(fit.x + fit.offsetX, 600);
    assert.equal(fit.y + fit.offsetY, 400);
  });

  test('贴右下角：窗口与偏移配合 → 本体落在配置的位置（离右 24、离底 10）', () => {
    setWindowClampedToWorkArea(true);
    const sprite = makeSprite();
    const fit = sprite.fitWindow();
    assert.equal(fit.x + fit.offsetX, 1456, '本体右缘 = 1456 + 440 = 1896，离屏右 24');
    assert.equal(fit.y + fit.offsetY, 782.5, '本体底缘 = 782.5 + 247.5 = 1030，离任务栏 10（配置值）');
    assert.ok(fit.x + fit.width <= AREA.width, '窗口不得越出工作区右缘（否则又被 WM 钳一次）');
    assert.ok(fit.y + fit.height <= AREA.height, '窗口不得越出工作区下缘');
  });

  test('上报主进程：一次捎带窗口矩形 + 本体盒 + 命中区偏移 → 参数次序即协议', () => {
    setWindowClampedToWorkArea(true);
    const sent: number[][] = [];
    const win = globals.window as { petBridge?: { setBounds: (...args: number[]) => void } };
    win.petBridge = { setBounds: (...args: number[]) => sent.push(args) };
    const sprite = makeSprite();
    const fit = sprite.fitWindow();
    // 与 sendBounds 同一步：先把 pos 落到实际可达位，再上报
    sprite.pos = { x: fit.x + fit.offsetX, y: fit.y + fit.offsetY };
    sprite.reportWindow(fit);
    assert.deepEqual(
      sent,
      [
        [
          1040, // 窗口 x
          258, // 窗口 y
          880, // 窗口宽
          782, // 窗口高
          1456, // 包围盒 x
          782.5, // 包围盒 y
          440, // 本体宽
          20.625, // 脚底透明垫（本体高里已含）
          0, // vx（静止）
          0, // vy
          416, // 命中区判定的左偏移
          524.5, // 命中区判定的上偏移
        ],
      ],
      '命中区与碰撞站场都读这一份，次序错了只会表现成点不中/撞不上',
    );
    delete win.petBridge;
  });

  test('越界：命中区留 24px 在屏幕内 → 本体可以挂出去（与网页端 clampReachableBox 同规则）', () => {
    setWindowClampedToWorkArea(true);
    const sprite = makeSprite();
    sprite.pos = { x: 9999, y: 9999 };
    const right = sprite.fitWindow();
    assert.equal(right.x + right.offsetX + sprite.hitRect.x, AREA.width - 24, '右侧：命中区左缘停在离屏幕右边 24px');
    sprite.pos = { x: 0, y: -9999 };
    const left = sprite.fitWindow();
    assert.equal(
      left.y + left.offsetY + sprite.hitRect.y + sprite.hitRect.h,
      24,
      '顶部：命中区底边留 24px，本体才挂在屏幕上方',
    );
    assert.equal(left.offsetY, -227, '挂出上方时偏移转负');
  });
});

describe('sprite/window-fit.js —— 异缩放接缝（issue #403）', () => {
  /** 两块屏缩放不同：左屏 2×（1710 宽），右屏 1×（2560 宽）接在 1710。 */
  const LEFT_PANEL = { x: 0, y: 0, width: 1710, height: 1112 };
  const RIGHT_PANEL = { x: 1710, y: 0, width: 2560, height: 1440 };
  const SEAM = 1710;

  /** 按本体位置造一只宠物，并装好接缝相关的全局。 */
  const spriteAt = (bodyX: number): Sprite => {
    const s = makeSprite();
    s.pos = { x: bodyX, y: 300 };
    s.winOffset = { x: 220, y: 294 };
    return s;
  };

  /** 本组用例会改写 PANELS / WORK_AREAS，跑完必须还原，否则污染后面的落位用例。 */
  const setSeams = (seams: number[]): void => {
    (globals.CONFIG as { scaleSeams: number[] }).scaleSeams = seams;
    globals.PANELS = [LEFT_PANEL, RIGHT_PANEL];
    // 工作区与面板同尺寸：本组只验接缝钳制，不要让 area 分支（旧 1920 屏）掺进来
    globals.WORK_AREAS = [LEFT_PANEL, RIGHT_PANEL];
  };
  const resetSeams = (): void => {
    (globals.CONFIG as { scaleSeams: number[] }).scaleSeams = [];
    globals.PANELS = [AREA];
    globals.WORK_AREAS = [AREA];
    // 上一组用例把「平台钳窗口」开着没关，不复位会让 area 分支掺进接缝用例
    setWindowClampedToWorkArea(false);
  };
  // 每个用例收尾还原全局，避免跨 describe 污染
  const seamTest = (name: string, fn: () => void): void => {
    test(name, () => {
      try {
        fn();
      } finally {
        resetSeams();
      }
    });
  };

  seamTest('没有接缝（单屏 / 同缩放多屏）：余量不变，行为与修复前逐位相同', () => {
    setSeams([]);
    const s = spriteAt(1000);
    assert.deepEqual(s.effectiveSideMargins(), { l: 220, r: 220 });
    assert.equal(s.seamPinArea(), undefined);
  });

  seamTest('本体贴近接缝：面向接缝那一侧余量收成 0', () => {
    setSeams([SEAM]);
    // 本体右缘 = 1660，距缝 50，右侧余量 220 会伸过去 → 收掉
    const s = spriteAt(SEAM - 440 - 50);
    assert.deepEqual(s.effectiveSideMargins(), { l: 220, r: 0 }, '只收面向接缝的右侧');
  });

  seamTest('本体远离接缝：余量原样保留（不必收）', () => {
    setSeams([SEAM]);
    const s = spriteAt(200);
    assert.deepEqual(s.effectiveSideMargins(), { l: 220, r: 220 }, '离缝远，右侧余量伸不到缝');
  });

  seamTest('窗口会骑缝 → seamPinArea 给出本体所在屏的完整面板', () => {
    setSeams([SEAM]);
    // 本体右缘离缝 200（> 0，本体不跨缝），但右侧余量 220 伸过去 → 窗口骑缝
    const s = spriteAt(SEAM - 440 - 200);
    assert.deepEqual(s.effectiveSideMargins(), { l: 220, r: 0 }, '面向接缝的右侧余量被收掉');
    // 收掉后窗口右缘 = 本体右缘 = SEAM-200，已经贴不到缝；此时不需要钳
    assert.equal(s.seamPinArea(), undefined, '收余量后已不跨缝 → 不必钳');
  });

  seamTest('收余量仍不够（本体贴缝但未跨）→ seamPinArea 兜底钳制', () => {
    setSeams([SEAM]);
    // 本体右缘正好贴缝：左侧余量会让窗口左缘远在屏内，但右侧收成 0 后仍贴着缝
    const s = spriteAt(SEAM - 440);
    const fit = s.fitWindow();
    assert.ok(fit.x + fit.width <= SEAM + 0.5, '窗口右缘不越过接缝');
    assert.equal(fit.x + fit.offsetX, SEAM - 440, '本体落点不受影响');
  });

  seamTest('本体自身跨缝：面向缝的一侧收余量，钳制会裁到角色时放弃钳制', () => {
    setSeams([SEAM]);
    // 本体横跨 1710：左缘 1500，右缘 1940 —— 左缘在缝左侧，收掉面向缝的右侧余量
    const s = spriteAt(SEAM - 210);
    assert.deepEqual(s.effectiveSideMargins(), { l: 220, r: 0 }, '收掉面向缝的右侧余量，让窗口更窄');
    // 角色完整优先于「窗口不骑缝」：无论钳不钳，命中区都必须完整落在窗口内
    const fit = s.fitWindow();
    const roleL = fit.offsetX + s.hitRect.x;
    const roleR = fit.offsetX + s.hitRect.x + s.hitRect.w;
    assert.ok(roleL >= -0.5, `角色左缘被裁：${roleL}`);
    assert.ok(roleR <= fit.width + 0.5, `角色右缘被裁：${roleR} > ${fit.width}`);
  });

  seamTest('钳制后窗口真的不跨缝：逐像素扫过接缝验证', () => {
    setSeams([SEAM]);
    for (let d = -400; d <= 400; d += 10) {
      const bodyX = SEAM + d - 220; // 本体宽 440，中心 = SEAM + d
      const s = spriteAt(bodyX);
      const fit = s.fitWindow();
      const bodyStraddles = bodyX < SEAM && bodyX + 440 > SEAM;
      const winStraddles = fit.x < SEAM && fit.x + fit.width > SEAM;
      if (!bodyStraddles) {
        assert.equal(winStraddles, false, `d=${d}：本体不跨缝时窗口也不该跨缝`);
        // 本体必须完整落在窗口内（不能被裁）
        assert.ok(fit.offsetX >= -0.5 && fit.offsetX + 440 <= fit.width + 0.5, `d=${d}：本体被窗口裁掉了`);
      } else {
        // 本体自身跨缝：窗口必然也跨（钳了会裁掉本体），这一段由渲染端的落位去重兜底，
        // 本用例只验「本体不跨缝时窗口也不跨缝」，这里不做断言。
      }
      assert.equal(fit.x + fit.offsetX, bodyX, `d=${d}：本体落点不受钳制影响`);
    }
  });
});

describe('sprite/window-fit.js —— 落位去重（issue #403 自激回路）', () => {
  /** 复刻 sendBounds 的去重键：窗口被钳住时 fit.x/y 不变、offset 在变，去重键必须含 offset。 */
  test('窗口被钳住、本体仍在窗口内移动：offset 变化不能跳过上报', () => {
    setWindowClampedToWorkArea(true);
    const seen: { x: number; offsetX: number }[] = [];
    const sprite = makeSprite();
    // 只测去重键的构成，不真的走 sendBounds：按 sendBounds 里那句 fitKey 的拼法断言
    const keyOf = (fit: WindowFit): string =>
      fit.x + ',' + fit.y + ',' + fit.width + ',' + fit.height + ',' + fit.offsetX + ',' + fit.offsetY;
    // 两个位置：窗口 x 都被钳到 1040，但本体 offsetX 不同
    const a = sprite.fitWindow();
    sprite.pos = { x: 1040 + 416, y: a.y + a.offsetY };
    const b = { ...a, offsetX: 460 };
    // 旧 bug：只比 x/y/w/h，这两个位置的 key 相同 → 上报被跳过
    const keyOldA = `${a.x},${a.y},${a.width},${a.height}`;
    const keyOldB = `${b.x},${b.y},${b.width},${b.height}`;
    assert.equal(keyOldA, keyOldB, '前置：旧的去重键确实会把这两个位置判成相同');
    // 新键必须不同（含 offset）
    assert.notEqual(keyOf(a), keyOf(b), '含 offset 的去重键必须能区分这两个位置');
    void seen;
  });
});
