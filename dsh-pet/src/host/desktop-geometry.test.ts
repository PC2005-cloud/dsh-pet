import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildDeskGeometry } = require('../../runtime/electron-helper/desktop-geometry.js');
const { spriteHitRect, pointerZone } = require('../../runtime/electron-helper/pointer-target.js');

const primary = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 24, width: 1920, height: 1000 },
};

test('macOS: movement reaches panel top while menus and Dock exclusions keep the work area', () => {
  const geo = buildDeskGeometry([primary], 1, 'darwin');
  assert.deepEqual(geo.areas, [{ x: 0, y: 0, width: 1920, height: 1024 }]);
  assert.deepEqual(geo.workAreas, [primary.workArea]);
  assert.deepEqual(geo.panels, [primary.bounds]);
  assert.equal(geo.topInsetRatio, 80 / 640); // video head padding + stage bottomPad
  assert.equal(primary.workArea.y, 24, 'do not mutate Electron display objects');
});

test('Windows/Linux keep their existing work-area boundary and anchor semantics', () => {
  for (const platform of ['win32', 'linux']) {
    const geo = buildDeskGeometry([primary], 1, platform);
    assert.deepEqual(geo.areas, [primary.workArea]);
    assert.deepEqual(geo.hull, primary.workArea);
    assert.equal(geo.topInsetRatio, 0);
  }
});

test('irregular multi-screen layouts retain per-screen boundaries, negative origins and primary index', () => {
  const second = {
    id: 2,
    bounds: { x: -1280, y: -900, width: 1280, height: 900 },
    workArea: { x: -1230, y: -876, width: 1230, height: 876 },
  };
  const geo = buildDeskGeometry([second, primary], 1, 'darwin');
  assert.equal(geo.primaryIndex, 1);
  assert.deepEqual(geo.hull, { x: -1230, y: -900, width: 3150, height: 1924 });
  assert.deepEqual(geo.areas[0], { x: -1230, y: -900, width: 1230, height: 900 });
  assert.equal(geo.areas.length, 2, 'never fill the gaps between physical screens');
});

test('physical top alignment includes bottomPad and matches the actual clickable body', () => {
  const geo = buildDeskGeometry([primary], 1, 'darwin');
  const size = 150;
  const margin = size / 2;
  const y = geo.areas[0].y - size * geo.topInsetRatio;
  const bounds = { x: 100, y: y - margin, width: size + 2 * margin, height: 242 };
  const hit = spriteHitRect(bounds);
  assert.equal(hit.top, 0);
  const centerX = (hit.left + hit.right) / 2;
  assert.equal(pointerZone(bounds, { x: centerX, y: hit.top - 1 }), 'margin');
  assert.equal(pointerZone(bounds, { x: centerX, y: hit.top + 1 }), 'body');
});

test('scaleSeams —— 只把「左右相邻且缩放不同」的屏算成接缝', () => {
  // 主屏 2×，副屏 1× 接在右侧：接缝就是副屏左缘
  const left = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1710, height: 1112 },
    workArea: { x: 0, y: 38, width: 1710, height: 1074 },
    scaleFactor: 2,
  };
  const right = {
    id: 3,
    bounds: { x: 1710, y: 0, width: 2560, height: 1440 },
    workArea: { x: 1710, y: 30, width: 2560, height: 1329 },
    scaleFactor: 1,
  };
  assert.deepEqual(buildDeskGeometry([left, right], 1, 'darwin').scaleSeams, [], 'macOS 使用原生连续跨屏');
  for (const platform of ['win32', 'linux']) {
    assert.deepEqual(buildDeskGeometry([left, right], 1, platform).scaleSeams, [1710]);
    // 对调高低缩放侧不改变非 macOS 平台的接缝几何。
    assert.deepEqual(
      buildDeskGeometry(
        [
          { ...left, scaleFactor: 1 },
          { ...right, scaleFactor: 2 },
        ],
        1,
        platform,
      ).scaleSeams,
      [1710],
    );
  }

  // 两屏缩放相同：窗口跨过去不会翻转 backing scale，不算接缝
  assert.deepEqual(
    buildDeskGeometry(
      [
        { ...left, scaleFactor: 2 },
        { ...right, scaleFactor: 2 },
      ],
      1,
      'darwin',
    ).scaleSeams,
    [],
  );

  // 上下叠放：左右边界不构成竖直缝
  const above = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    scaleFactor: 2,
  };
  const below = {
    id: 2,
    bounds: { x: 0, y: 1080, width: 1920, height: 1080 },
    workArea: { x: 0, y: 1080, width: 1920, height: 1040 },
    scaleFactor: 1,
  };
  assert.deepEqual(buildDeskGeometry([above, below], 1, 'darwin').scaleSeams, []);

  // 单屏：没有接缝
  assert.deepEqual(buildDeskGeometry([left], 1, 'darwin').scaleSeams, []);
});

test('scaleSeams —— 三屏里只有异缩放那一侧是接缝', () => {
  const a = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1710, height: 1112 },
    workArea: { x: 0, y: 38, width: 1710, height: 1074 },
    scaleFactor: 2,
  };
  const b = {
    id: 2,
    bounds: { x: 1710, y: 0, width: 2560, height: 1440 },
    workArea: { x: 1710, y: 30, width: 2560, height: 1329 },
    scaleFactor: 1,
  };
  const c = {
    id: 3,
    bounds: { x: 4270, y: 0, width: 1920, height: 1080 },
    workArea: { x: 4270, y: 0, width: 1920, height: 1040 },
    scaleFactor: 1,
  };
  // 2×|1×|1×：只有 1710 是异缩放缝，4270 两侧同为 1× 不是
  assert.deepEqual(buildDeskGeometry([a, b, c], 1, 'darwin').scaleSeams, []);
  for (const platform of ['win32', 'linux']) {
    assert.deepEqual(buildDeskGeometry([a, b, c], 1, platform).scaleSeams, [1710]);
  }
});
