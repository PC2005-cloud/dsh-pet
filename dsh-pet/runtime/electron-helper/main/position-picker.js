/**
 * 桌面端「指定位置」临时选点窗：按工作区并集铺满透明窗口，把一次左键的归一化坐标交回源宠物窗。
 *
 * 不碰宠物窗的点击穿透、几何与状态表；源窗关闭、显示布局变化或重建时都必须取消并清理。
 * 每次启动按需创建临时透明选点窗，结束即销毁，不常驻进程。
 */
'use strict';

const path = require('node:path');
const { topmostLevel } = require('../topmost-watchdog.js');

/**
 * @param deps.BrowserWindow - Electron BrowserWindow 构造器。
 * @param deps.petWindows - 宠物窗口能力（geometry 与窗口表）。
 * @param deps.helperDir - helper 目录（选点页、preload 所在处）。
 * @param deps.platform - process.platform。
 */
function createPositionPicker({ BrowserWindow, petWindows, helperDir, platform }) {
  /** 当前唯一选点：{ win, sourceWin, onSourceClosed } | null */
  let active = null;

  const isPetWindow = (win) => !!win && [...petWindows.state.windows.values()].some((candidate) => candidate === win);

  const sendResult = (win, point) => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send('pet:pick-position-result', point);
  };

  const finishActive = (point) => {
    if (active === null) return;
    const current = active;
    active = null;
    current.sourceWin.removeListener('closed', current.onSourceClosed);
    if (!current.win.isDestroyed()) current.win.destroy();
    sendResult(current.sourceWin, point);
  };

  const start = (sourceWin) => {
    if (!isPetWindow(sourceWin) || sourceWin.isDestroyed()) return false;
    if (active !== null) finishActive(null);
    const geo = petWindows.geometry();
    const hull = geo && geo.hull;
    if (!hull || !(hull.width > 0) || !(hull.height > 0)) return false;

    const win = new BrowserWindow({
      x: hull.x,
      y: hull.y,
      width: hull.width,
      height: hull.height,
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
    const onSourceClosed = () => {
      if (active !== null && active.win === win) finishActive(null);
    };
    active = { win, sourceWin, onSourceClosed };
    sourceWin.once('closed', onSourceClosed);
    win.setAlwaysOnTop(true, topmostLevel(platform));
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // 自绘选点页：右键由页面发取消 IPC，这里屏蔽 Electron 原生菜单。
    win.webContents.on('context-menu', (event) => event.preventDefault());
    win.on('closed', () => {
      if (active === null || active.win !== win) return;
      const sourceWin = active.sourceWin;
      sourceWin.removeListener('closed', active.onSourceClosed);
      active = null;
      sendResult(sourceWin, null);
    });
    win.once('ready-to-show', () => {
      if (active === null || active.win !== win) return;
      win.setAlwaysOnTop(true, topmostLevel(platform));
      win.showInactive();
    });
    win.loadFile(path.join(helperDir, 'position-picker.html')).catch((error) => {
      console.error('[dsh-pet] 选点窗加载失败:', error && error.message ? error.message : error);
      if (active !== null && active.win === win) finishActive(null);
    });
    return true;
  };

  /** 仅当前选点窗送来的坐标才生效；越界/非法值丢弃并结束本次选点。 */
  const choose = (sender, point) => {
    if (active === null || sender !== active.win.webContents) return;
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
    finishActive({ x, y });
  };

  const cancel = (sender) => {
    if (active !== null && sender === active.win.webContents) finishActive(null);
  };

  /** 由显示器热更新、重建或退出路径取消当前选点。 */
  const cancelActive = () => finishActive(null);

  return { start, choose, cancel, cancelActive };
}

module.exports = { createPositionPicker };
