/**
 * 窗口落位测试：本体贴屏幕边时，窗口被窗口管理器钳回工作区后，本体如何靠窗口内偏移补回来。
 *
 * 尺寸取 issue #274 的实测配置：宠物 size 440（本体 440×247.5），窗口 = 本体 + 左右下各 220、
 * 上 294（气泡/待办面板高度），工作区 1920×1040（1920×1080 减 40px 任务栏）。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorPixel, fitWindowInArea, sampleTimedMove, windowFitKey } from './motion.ts';

/** 实测窗口尺寸：左右余量 0.5×size，上余量取气泡/待办面板高度的最大值。 */
const WINDOW = { width: 880, height: 782 };
/** 本体盒：宽 = 视频盒宽，高不含脚底透明垫（那截允许出窗口）。 */
const BODY = { width: 440, height: 247.5 };
/** 期望余量 = 窗口原点到本体原点。 */
const INSET = { x: 220, y: 294 };
/** 1920×1080 减去 40px 任务栏。 */
const AREA = { x: 0, y: 0, width: 1920, height: 1040 };

/** 与调用方一致的入参：本体位置取配置的右下角 + 边距。 */
const fitOf = (bodyX: number, bodyY: number, extra: Partial<Parameters<typeof fitWindowInArea>[0]> = {}) =>
  fitWindowInArea({
    bodyX,
    bodyY,
    width: WINDOW.width,
    height: WINDOW.height,
    bodyWidth: BODY.width,
    bodyHeight: BODY.height,
    insetX: INSET.x,
    insetY: INSET.y,
    ...extra,
  });

describe('sampleTimedMove —— 视频计时走位采样', () => {
  const move = {
    startXRatio: 0.2,
    startYRatio: 0.1,
    targetXRatio: 0.8,
    targetYRatio: 0.7,
    durationSec: 10,
    leadSec: 2,
    tailSec: 3,
  };

  test('预备段停在起点，inclusive 边界不提前动', () => {
    assert.deepEqual(sampleTimedMove({ ...move, elapsedSec: 0 }), { x: 0.2, y: 0.1, done: false });
    assert.deepEqual(sampleTimedMove({ ...move, elapsedSec: 2 }), { x: 0.2, y: 0.1, done: false });
  });

  test('行进段 x/y 按同一进度线性插值', () => {
    const sample = sampleTimedMove({ ...move, elapsedSec: 4.5 });
    assert.ok(Math.abs(sample.x - 0.5) < 1e-12);
    assert.ok(Math.abs(sample.y - 0.4) < 1e-12);
    assert.equal(sample.done, false);
  });

  test('到 duration-tailSec 精确落到目标并标记 done', () => {
    assert.deepEqual(sampleTimedMove({ ...move, elapsedSec: 7 }), { x: 0.8, y: 0.7, done: true });
    assert.deepEqual(sampleTimedMove({ ...move, elapsedSec: 9.9 }), { x: 0.8, y: 0.7, done: true });
  });
});

describe('fitWindowInArea —— 不钳窗口的平台（Windows / macOS）', () => {
  test('没有工作区：窗口原样探出屏幕 → 本体偏移就是余量', () => {
    const fit = fitOf(1456, 782.5);
    assert.deepEqual(fit, { x: 1236, y: 488.5, offsetX: 220, offsetY: 294 });
  });

  test('窗口本该探出屏幕：不钳制 → 探出屏幕是两端一致的老行为', () => {
    const fit = fitOf(1456, 782.5, { area: undefined });
    assert.equal(fit.x + fit.offsetX, 1456, '窗口原点 + 偏移 = 本体位置');
    assert.equal(fit.y + fit.offsetY, 782.5);
  });
});

describe('fitWindowInArea —— 钳窗口的平台（X11 等把窗口关在工作区里的 WM）', () => {
  test('本体贴右下角：窗口被钳进工作区 → 钳掉的量转成本体偏移，本体落脚点不变', () => {
    const fit = fitOf(1456, 782.5, { area: AREA });
    assert.deepEqual(fit, { x: 1040, y: 258, offsetX: 416, offsetY: 524.5 }, 'x/y = 工作区右下减窗口尺寸');
    assert.equal(fit.x + fit.offsetX, 1456, '本体仍在配置的 x');
    assert.equal(fit.y + fit.offsetY, 782.5, '本体仍在配置的 y');
    assert.ok(fit.offsetX > INSET.x && fit.offsetY > INSET.y, '偏移必须被钳制放大，否则本体退回来一个余量');
  });

  test('窗口在工作区内：偏移保持余量 → 与不钳制的平台逐位一致', () => {
    const fit = fitOf(600, 400, { area: AREA });
    assert.deepEqual(fit, { x: 380, y: 106, offsetX: 220, offsetY: 294 });
  });

  test('贴顶：窗口停在工区顶边 → 本体偏移压到 0（四边都钳，漏一边就能把本体拖出屏幕）', () => {
    const body = anchorPixel({
      corner: 'top-left',
      marginX: 24,
      marginY: 0,
      size: BODY.width,
      W: AREA.width,
      H: AREA.height,
      area: AREA,
    });
    const fit = fitOf(body.x, body.y, { area: AREA });
    assert.equal(fit.x, AREA.x, '左边界照钳');
    assert.equal(fit.y, AREA.y, '窗口顶边贴在工区顶边');
    assert.equal(fit.offsetY, 0, '本体顶边与窗口顶边重合，宠物才真的贴到屏幕顶');
    assert.equal(fit.x + fit.offsetX, 24, '本体离左边 24px，靠窗口内偏移 24 实现');
  });

  test('工作区比窗口还小：本体被夹进工作区 → 窗口贴住起点', () => {
    // 工作区只剩 600×400（窗口 880×782 装不下）：窗口贴住起点，本体按工作区夹到能站的位置
    const narrow = { x: 0, y: 0, width: 600, height: 400 };
    const fit = fitOf(560, 700, { area: narrow });
    assert.equal(fit.x, 0, '窗口比工作区宽时贴住起点');
    assert.equal(fit.x + fit.offsetX, 160, '本体左边最多到 600 − 440');
    assert.equal(fit.y + fit.offsetY, 152.5, '本体上边最多到 400 − 247.5');
  });

  test('越界允许量 reach：本体可以挂出工作区 → 越界那截由窗口裁掉', () => {
    const reach = { left: 144, right: 144, top: 0, bottom: 0 };
    const right = fitOf(1920, 782.5, { area: AREA, reach });
    assert.equal(right.x + right.offsetX, 1624, '本体右边可以挂到 1920 + 144 − 440');
    assert.equal(right.x + right.offsetX + BODY.width, AREA.width + reach.right, '盒右缘正好超出 reach');
    const left = fitOf(-100, 782.5, { area: AREA, reach });
    assert.equal(left.offsetX, -100, '左侧同样允许挂出，偏移转负');
  });

  test('不给 reach：本体完全留在工作区内（缺省不放宽）', () => {
    const fit = fitOf(5000, 5000, { area: AREA });
    assert.equal(fit.x + fit.offsetX, AREA.width - BODY.width);
    assert.equal(fit.y + fit.offsetY, AREA.height - BODY.height);
  });

  test('本体落在工作区外（空洞里） → 偏移夹到 0，不会把本体摆到窗口左边/上边去', () => {
    const right = { x: 1000, y: 500, width: 800, height: 600 };
    const fit = fitOf(0, 0, { area: right });
    assert.equal(fit.x, 1000, '窗口被拉回工作区');
    assert.equal(fit.offsetX, 0);
    assert.equal(fit.offsetY, 0);
  });
});

describe('fitWindowInArea —— 与角落定位拼起来的端到端落点', () => {
  test('配置 bottom-right + marginX24 + marginY10：不给 reach → 本体落在离右 24、离底 10', () => {
    const body = anchorPixel({
      corner: 'bottom-right',
      marginX: 24,
      marginY: 10,
      size: BODY.width,
      W: AREA.width,
      H: AREA.height,
      area: AREA,
    });
    const fit = fitOf(body.x, body.y, { area: AREA });
    assert.equal(fit.x + fit.offsetX, 1456, '右：1920 − 440 − 24 = 1456');
    assert.equal(fit.y + fit.offsetY, 782.5, '底：1040 − 247.5 − 10 = 782.5');
  });
});

describe('fitWindowInArea —— pin（窗口不许跨异缩放接缝）', () => {
  /** 左屏 1710 宽、右屏接在 1710；两块缩放不同（2× / 1×），接缝 x=1710。 */
  const LEFT = { x: 0, y: 0, width: 1710, height: 1112 };
  const RIGHT = { x: 1710, y: 0, width: 2560, height: 1440 };

  test('窗口本来会骑缝：pin 后整块落进所在屏，本体靠偏移补偿 → 窗口不再跨缝', () => {
    // 本体左缘 1439（中心 1659，在左屏），按原余量窗口会是 1219..2099，跨过 1710
    const bodyX = 1439;
    const unpinned = fitOf(bodyX, 300);
    assert.ok(unpinned.x < 1710 && unpinned.x + WINDOW.width > 1710, '不 pin 时窗口确实骑缝');

    const fit = fitOf(bodyX, 300, { pin: LEFT });
    assert.ok(fit.x >= LEFT.x, '窗口左缘不越过屏左缘');
    assert.ok(fit.x + WINDOW.width <= LEFT.x + LEFT.width, '窗口右缘不越过接缝 → 不再跨屏');
    assert.equal(fit.x + fit.offsetX, bodyX, '本体落点不受 pin 影响');
  });

  test('pin 到右屏：窗口整块在右屏内，本体仍贴在缝右侧', () => {
    const bodyX = 1710;
    const fit = fitOf(bodyX, 300, { pin: RIGHT });
    assert.ok(fit.x >= RIGHT.x, '窗口左缘不越过接缝');
    assert.ok(fit.x + WINDOW.width <= RIGHT.x + RIGHT.width, '窗口右缘不越过屏右缘');
    assert.equal(fit.x + fit.offsetX, bodyX);
  });

  test('窗口本来就不跨缝：pin 不给也不影响（缺省 undefined = 原行为）', () => {
    const fit = fitOf(200, 300, { pin: undefined });
    assert.deepEqual(fit, fitOf(200, 300));
  });

  test('pin 与 area 同时给：以 pin 为准（窗口整块落屏内优先于工作区钳制）', () => {
    const bodyX = 1439;
    const pinOnly = fitOf(bodyX, 300, { pin: LEFT });
    const both = fitOf(bodyX, 300, { pin: LEFT, area: AREA });
    assert.deepEqual(both, pinOnly, 'pin 已保证窗口在屏内，area 不再二次钳制');
  });

  test('本体可贴到接缝：pin 后偏移正好等于本体到窗口左缘的距离', () => {
    const bodyX = 1710 - BODY.width; // 本体右缘贴着接缝
    const fit = fitOf(bodyX, 300, { pin: LEFT });
    assert.equal(fit.x + fit.offsetX, bodyX, '本体右缘 = 1710，正好贴缝');
    assert.ok(fit.x + WINDOW.width <= 1710, '窗口仍不跨缝');
  });
});

describe('windowFitKey —— 落位去重键（issue #403 自激回路）', () => {
  const FIT = { x: 100, y: 200, width: 924, height: 743, offsetX: 231, offsetY: 294 };

  test('落位完全相同 → 键相同（窗口不必再搬）', () => {
    assert.equal(windowFitKey({ ...FIT }), windowFitKey({ ...FIT }));
  });

  test('只有本体偏移变化（窗口被钳住、本体在窗口内移动）→ 键必须不同', () => {
    assert.notEqual(windowFitKey(FIT), windowFitKey({ ...FIT, offsetX: FIT.offsetX + 1 }), 'offsetX 变化必须换键');
    assert.notEqual(windowFitKey(FIT), windowFitKey({ ...FIT, offsetY: FIT.offsetY + 1 }), 'offsetY 变化必须换键');
  });

  test('窗口位置或尺寸变化 → 键必须不同', () => {
    for (const patch of [{ x: FIT.x + 1 }, { y: FIT.y + 1 }, { width: FIT.width + 1 }, { height: FIT.height + 1 }]) {
      assert.notEqual(windowFitKey(FIT), windowFitKey({ ...FIT, ...patch }), JSON.stringify(patch));
    }
  });
});
