/**
 * 桌面端「指定位置」临时选点：每块屏各铺一个透明窗，把点击处的屏内比例换算成桌面 hull 比例。
 *
 * Windows 的单个跨屏透明窗在混合缩放或虚拟显示器下可能只覆盖其中一块屏，所以按屏建窗；
 * 不碰宠物窗的点击穿透、几何与状态表；源窗关闭、显示布局变化或重建时都必须取消并清理。
 * 每次启动按需创建临时窗，结束即销毁，不常驻进程。
 */
'use strict';

const path = require('node:path');
const { topmostLevel } = require('../topmost-watchdog.js');

const clamp01 = (value) => Math.min(1, Math.max(0, value));

/** 屏内比例换算到桌面 hull；hull 是各屏可达区域的外接矩形。 */
function toHullPoint(area, hull, point) {
  return {
    x: clamp01((area.x + point.x * area.width - hull.x) / hull.width),
    y: clamp01((area.y + point.y * area.height - hull.y) / hull.height),
  };
}

const isValidRect = (rect) =>
  !!rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0;

/**
 * @param deps.BrowserWindow - Electron BrowserWindow 构造器。
 * @param deps.petWindows - 宠物窗口能力（geometry 与窗口表）。
 * @param deps.helperDir - helper 目录（选点页、preload 所在处）。
 * @param deps.platform - process.platform。
 */
function createPositionPicker({ BrowserWindow, petWindows, helperDir, platform }) {
  /** 当前选点：{ windows: [{ win, area }], hull, sourceWin, onSourceClosed } | null */
  let active = null;

  const isPetWindow = (win) => !!win && [...petWindows.state.windows.values()].some((candidate) => candidate === win);
  const isActiveWindow = (win) => active !== null && active.windows.some((entry) => entry.win === win);

  const sendResult = (win, point) => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send('pet:pick-position-result', point);
  };

  const finishActive = (point) => {
    if (active === null) return;
    const current = active;
    active = null;
    current.sourceWin.removeListener('closed', current.onSourceClosed);
    for (const entry of current.windows) {
      if (!entry.win.isDestroyed()) entry.win.destroy();
    }
    sendResult(current.sourceWin, point);
  };

  const createWindow = (area) =>
    new BrowserWindow({
      x: area.x,
      y: area.y,
      width: area.width,
      height: area.height,
      useContentSize: true,
      show: false,
      transparent: true,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      focusable: true,
      enableLargerThanScreen: true,
      acceptFirstMouse: true, // macOS：showInactive 后第一次点击直接落到选点页，而不是只激活窗口
      webPreferences: {
        preload: path.join(helperDir, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        spellcheck: false,
      },
    });

  const wireWindow = (entry) => {
    const { win } = entry;
    win.setAlwaysOnTop(true, topmostLevel(platform));
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // 自绘选点页：右键由页面发取消 IPC，这里屏蔽 Electron 原生菜单。
    win.webContents.on('context-menu', (event) => event.preventDefault());
    win.on('closed', () => {
      if (isActiveWindow(win)) finishActive(null);
    });
    win.once('ready-to-show', () => {
      if (!isActiveWindow(win)) return;
      win.setAlwaysOnTop(true, topmostLevel(platform));
      win.showInactive();
    });
    win.loadFile(path.join(helperDir, 'position-picker.html')).catch((error) => {
      console.error('[dsh-pet] 选点窗加载失败:', error && error.message ? error.message : error);
      if (isActiveWindow(win)) finishActive(null);
    });
  };

  const start = (sourceWin) => {
    if (!isPetWindow(sourceWin) || sourceWin.isDestroyed()) return false;
    if (active !== null) finishActive(null);
    const geo = petWindows.geometry();
    const hull = geo && geo.hull;
    const areas = geo && Array.isArray(geo.areas) ? geo.areas.filter(isValidRect) : [];
    if (!isValidRect(hull) || areas.length === 0) return false;

    const windows = [];
    try {
      for (const area of areas) windows.push({ win: createWindow(area), area });
    } catch (error) {
      for (const entry of windows) if (!entry.win.isDestroyed()) entry.win.destroy();
      console.error('[dsh-pet] 选点窗创建失败:', error && error.message ? error.message : error);
      return false;
    }

    const onSourceClosed = () => {
      if (active !== null && active.sourceWin === sourceWin) finishActive(null);
    };
    active = { windows, hull, sourceWin, onSourceClosed };
    sourceWin.once('closed', onSourceClosed);
    for (const entry of windows) wireWindow(entry);
    return true;
  };

  /** 仅当前选点窗送来的坐标才生效；先按该窗所在屏换算到 hull，越界/非法值丢弃并结束本次选点。 */
  const choose = (sender, point) => {
    if (active === null) return;
    const entry = active.windows.find((item) => item.win.webContents === sender);
    if (!entry) return;
    const x = point && typeof point === 'object' ? point.x : undefined;
    const y = point && typeof point === 'object' ? point.y : undefined;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      finishActive(null);
      return;
    }
    if (x < 0 || x > 1 || y < 0 || y > 1) {
      finishActive(null);
      return;
    }
    finishActive(toHullPoint(entry.area, active.hull, { x, y }));
  };

  const cancel = (sender) => {
    if (active !== null && active.windows.some((entry) => entry.win.webContents === sender)) finishActive(null);
  };

  /** 由显示器热更新、重建或退出路径取消当前选点。 */
  const cancelActive = () => finishActive(null);

  return { start, choose, cancel, cancelActive };
}

module.exports = { createPositionPicker };
