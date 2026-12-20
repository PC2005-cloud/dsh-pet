/**
 * 桌面窗口「全屏隐藏」状态测试（runtime/electron-helper/main/windows.js）。
 *
 * 三条契约：
 *   ① setHiddenForFullscreen(true) 隐藏全部窗口，重复 true 不重复 hide；false 用 showInactive 恢复；
 *   ② 隐藏期间新建的窗口在 ready-to-show 后也不能自己 showInactive（重建窗口不得在游戏里冒出来）；
 *   ③ 状态跨 closeAll 保持（重建前仍隐藏），重建后的新窗口继承。
 *
 * 不启动真实 Electron：BrowserWindow 用替身，只记录 hide / showInactive 调用。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const helper = '../../runtime/electron-helper/';
const { createWindows } = require(helper + 'main/windows.js');
const { buildDeskGeometry } = require(helper + 'desktop-geometry.js');
const { shouldReassertTopmost, topmostLevel } = require(helper + 'topmost-watchdog.js');

interface FakeWin {
  id: number;
  visible: boolean;
  destroyed: boolean;
  hides: number;
  shows: number;
  ready: Array<() => void>;
  emit: (event: string) => void;
  destroy: () => void;
  isVisible: () => boolean;
  isDestroyed: () => boolean;
  hide: () => void;
  showInactive: () => void;
  [key: string]: unknown;
}

/** 最小窗口替身：只实现 windows.js 建窗/显隐/销毁路径用到的方法。 */
function makeFakeWindowClass(created: FakeWin[]) {
  return function FakeBrowserWindow() {
    const listeners = new Map<string, Array<() => void>>();
    const win: FakeWin = {
      id: created.length + 1,
      visible: false,
      destroyed: false,
      hides: 0,
      shows: 0,
      ready: [],
      on(event: string, fn: () => void) {
        listeners.set(event, [...(listeners.get(event) ?? []), fn]);
      },
      once(event: string, fn: () => void) {
        if (event === 'ready-to-show') win.ready.push(fn);
        else listeners.set(event, [...(listeners.get(event) ?? []), fn]);
      },
      emit(event: string) {
        for (const fn of listeners.get(event) ?? []) fn();
      },
      loadFile() {
        return Promise.resolve();
      },
      setAlwaysOnTop() {},
      setVisibleOnAllWorkspaces() {},
      setSkipTaskbar() {},
      setIgnoreMouseEvents() {},
      setContentBounds() {},
      getBounds() {
        return { x: 0, y: 0, width: 924, height: 743 };
      },
      getContentBounds() {
        return { x: 0, y: 0, width: 924, height: 743 };
      },
      isVisible() {
        return win.visible;
      },
      isDestroyed() {
        return win.destroyed;
      },
      hide() {
        win.hides += 1;
        win.visible = false;
      },
      showInactive() {
        win.shows += 1;
        win.visible = true;
      },
      destroy() {
        if (win.destroyed) return;
        win.destroyed = true;
        win.emit('closed');
      },
      webContents: {
        setBackgroundThrottling() {},
        setZoomFactor() {},
        on() {},
        once() {},
        send() {},
      },
    };
    created.push(win);
    return win;
  };
}

function setup() {
  const created: FakeWin[] = [];
  const display = {
    id: 1,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  };
  const screen = {
    getAllDisplays: () => [display],
    getPrimaryDisplay: () => display,
    getDisplayMatching: () => display,
  };
  const dpi = {
    petScale: () => 1,
    currentPointer: () => ({ x: 0, y: 0 }),
  };
  const windows = createWindows({
    BrowserWindow: makeFakeWindowClass(created),
    screen,
    buildDeskGeometry,
    dpi,
    linuxPointer: null,
    helperDir: helper,
    isBridge: false,
    openTarget: 'web',
    platform: { hideDock: false, templateImage: false, leftClickPopsMenu: false },
    shouldReassertTopmost,
    topmostLevel,
    taskbarWatchdogEnabled: false,
  });
  return { windows, created };
}

describe('setHiddenForFullscreen —— 窗口隐藏/恢复状态机', () => {
  test('隐藏全部窗口、重复不重 hide、恢复用 showInactive', () => {
    const originalPets = process.env.DSH_PET_PETS;
    process.env.DSH_PET_PETS = JSON.stringify([{ id: 'main', size: 462 }]);
    const { windows, created } = setup();
    try {
      windows.create();
      const win = created[0];
      assert.ok(win);
      win.ready.forEach((fn) => fn());
      assert.equal(win.visible, true, '平时 ready-to-show 后正常显示');
      assert.equal(win.shows, 1);

      windows.setHiddenForFullscreen(true);
      assert.equal(win.visible, false);
      assert.equal(win.hides, 1);
      windows.setHiddenForFullscreen(true);
      assert.equal(win.hides, 1, '状态没变不重复 hide');
      assert.equal(win.shows, 1);

      windows.setHiddenForFullscreen(false);
      assert.equal(win.visible, true, '恢复后必须重新出现');
      assert.equal(win.shows, 2, '恢复用 showInactive（不抢焦点）');
      windows.setHiddenForFullscreen(false);
      assert.equal(win.shows, 2, '状态没变不重复 show');
    } finally {
      windows.closeAll();
      if (originalPets === undefined) delete process.env.DSH_PET_PETS;
      else process.env.DSH_PET_PETS = originalPets;
    }
  });

  test('隐藏期间新建窗口继承状态：ready-to-show 不显示，恢复时一起出现', () => {
    const originalPets = process.env.DSH_PET_PETS;
    process.env.DSH_PET_PETS = JSON.stringify([{ id: 'main', size: 462 }]);
    const { windows, created } = setup();
    try {
      windows.setHiddenForFullscreen(true);
      windows.create();
      const win = created[0];
      win.ready.forEach((fn) => fn());
      assert.equal(win.visible, false, '隐藏状态下建的新窗口不能自己冒出来');
      assert.equal(win.shows, 0);

      windows.setHiddenForFullscreen(false);
      assert.equal(win.visible, true, '前台恢复后新窗口也要显示');
      assert.equal(win.shows, 1);
    } finally {
      windows.closeAll();
      if (originalPets === undefined) delete process.env.DSH_PET_PETS;
      else process.env.DSH_PET_PETS = originalPets;
    }
  });

  test('跨 closeAll/create 保持隐藏：重建窗口仍不冒出来', () => {
    const originalPets = process.env.DSH_PET_PETS;
    process.env.DSH_PET_PETS = JSON.stringify([{ id: 'main', size: 462 }]);
    const { windows, created } = setup();
    try {
      windows.setHiddenForFullscreen(true);
      windows.create();
      windows.closeAll();
      windows.create();
      const rebuilt = created[1];
      assert.ok(rebuilt, '重建应创建新窗口');
      assert.equal(created[0].hides, 0, '尚未 show 的窗口无需 hide');
      rebuilt.ready.forEach((fn) => fn());
      assert.equal(rebuilt.visible, false, '重建后的窗口仍应保持隐藏');

      windows.setHiddenForFullscreen(false);
      assert.equal(rebuilt.visible, true);
    } finally {
      windows.closeAll();
      if (originalPets === undefined) delete process.env.DSH_PET_PETS;
      else process.env.DSH_PET_PETS = originalPets;
    }
  });
});
