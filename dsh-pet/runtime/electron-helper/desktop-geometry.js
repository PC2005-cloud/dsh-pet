/**
 * 桌面几何：把逐显示器的 bounds/workArea 汇总成渲染端要的 hull、逐屏区域与完整面板（纯计算，不碰 Electron）。
 * macOS 把工作区顶边放开到面板顶边（宠物可进入菜单栏条带），但保留 Dock 一侧的排除。
 * @module dsh-pet/runtime/electron-helper/desktop-geometry
 */
'use strict';

const { HIT_BOX, STAGE_W, CANVAS_H, FEET_Y } = require('./pointer-target.js');

/**
 * 缩放不同的显示器之间的竖直接缝（屏幕坐标 x）。
 *
 * 窗口只能有一个 backing scale：横跨两块 scaleFactor 不同的屏时，Chromium 得给整窗选一个，
 * 并在带内逐次翻转，表现为整窗瞬移（issue #403）。渲染端据此收掉面向接缝那一侧的透明余量，
 * 让窗口永不跨这条缝。
 *
 * 只算竖直缝：桌面宠物按左右排布最常见，且横向余量才是窗口变宽的主因（纵向余量还要留给气泡）。
 * 两块屏必须真的左右相邻（y 区间有重叠）才算一条缝，上下叠放的左右边界不是缝。
 *
 * @param displays - 显示器列表（含 bounds/workArea/id/scaleFactor）。
 * @returns 接缝 x 坐标数组（升序）；没有异缩放相邻屏时为空数组。
 */
function scaleSeamsOf(displays) {
  const seams = new Set();
  for (let i = 0; i < displays.length; i++) {
    for (let j = 0; j < displays.length; j++) {
      if (i === j) continue;
      const a = displays[i];
      const b = displays[j];
      if (!a || !b || !a.bounds || !b.bounds) continue;
      const sa = Number(a.scaleFactor) || 1;
      const sb = Number(b.scaleFactor) || 1;
      if (sa === sb) continue; // 同缩放：窗口跨过去不会翻转，不用收余量
      // a 在左、b 在右且贴边：a 的右缘就是缝
      const abuts = Math.abs(a.bounds.x + a.bounds.width - b.bounds.x) <= 1;
      const vOverlap = a.bounds.y < b.bounds.y + b.bounds.height && b.bounds.y < a.bounds.y + a.bounds.height;
      if (abuts && vOverlap) seams.add(b.bounds.x);
    }
  }
  return [...seams].sort((p, q) => p - q);
}

/**
 * 由显示器列表算出桌面几何（屏幕坐标）。
 *
 * @param displays - 显示器列表（含 bounds/workArea/id/scaleFactor）。
 * @param primaryId - 主屏 id。
 * @param platform - process.platform。
 */
function buildDeskGeometry(displays, primaryId, platform) {
  const workAreas = displays.map((d) => ({ ...d.workArea }));
  const panels = displays.map((d) => ({ ...d.bounds }));
  const areas = workAreas.map((a, i) => {
    if (platform !== 'darwin') return { ...a };
    // 保留 Dock 的底部/两侧排除，但可见高度要顶到面板上沿。
    return { ...a, y: panels[i].y, height: a.y + a.height - panels[i].y };
  });
  const x = Math.min(...areas.map((a) => a.x));
  const y = Math.min(...areas.map((a) => a.y));
  return {
    hull: {
      x,
      y,
      width: Math.max(...areas.map((a) => a.x + a.width)) - x,
      height: Math.max(...areas.map((a) => a.y + a.height)) - y,
    },
    areas,
    workAreas,
    panels,
    primaryIndex: Math.max(
      0,
      displays.findIndex((d) => d.id === primaryId),
    ),
    topInsetRatio: platform === 'darwin' ? (HIT_BOX.y0 + CANVAS_H - FEET_Y) / STAGE_W : 0,
    // 异缩放相邻屏之间的竖直接缝（见 scaleSeamsOf）：渲染端据此收余量，避免窗口骑缝
    scaleSeams: scaleSeamsOf(displays),
  };
}

module.exports = { buildDeskGeometry, scaleSeamsOf };
