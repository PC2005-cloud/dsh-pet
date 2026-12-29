/**
 * 桌面宠物窗口（main/windows.js）首帧合成的行为测试。
 *
 * Windows 10 上关闭置顶的透明分层窗首次显示会被合成成一整块白色；
 * 用替身 BrowserWindow 验证显示后通过唯一穿透出口强制重合成、恢复原状态，
 * 并确认默认置顶与其它平台不执行额外切换。
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { describe, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const helperDir = fileURLToPath(new URL('../../runtime/electron-helper', import.meta.url));

type IgnoreCall = { ignore: boolean; options: { forward?: boolean } | undefined };

class FakeWebContents extends EventEmitter {
  readonly sent: Array<{ channel: string; payload: unknown }> = [];
  backgroundThrottling: boolean | undefined;
  zoomFactor: number | undefined;

  setBackgroundThrottling(value: boolean): void {
    this.backgroundThrottling = value;
  }

  setZoomFactor(value: number): void {
    this.zoomFactor = value;
  }

  send(channel: string, payload: unknown): void {
    this.sent.push({ channel, payload });
  }
}

class StubWindow extends EventEmitter {
  readonly id: number;
  readonly options: Record<string, unknown>;
  readonly webContents = new FakeWebContents();
  readonly ignoreCalls: IgnoreCall[] = [];
  readonly skipTaskbarCalls: boolean[] = [];
  showInactiveCalls = 0;
  visible = false;
  destroyed = false;

  constructor(id: number, options: Record<string, unknown>) {
    super();
    this.id = id;
    this.options = options;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  isVisible(): boolean {
    return this.visible;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('closed');
  }

  showInactive(): void {
    this.visible = true;
    this.showInactiveCalls += 1;
    this.emit('show');
  }

  setAlwaysOnTop(): void {}

  setVisibleOnAllWorkspaces(): void {}

  setSkipTaskbar(value: boolean): void {
    this.skipTaskbarCalls.push(value);
  }

  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void {
    this.ignoreCalls.push({ ignore, options });
  }

  getBounds(): { x: number; y: number; width: number; height: number } {
    return {
      x: Number(this.options.x ?? 0),
      y: Number(this.options.y ?? 0),
      width: Number(this.options.width ?? 0),
      height: Number(this.options.height ?? 0),
    };
  }

  getContentBounds(): { x: number; y: number; width: number; height: number } {
    return this.getBounds();
  }

  loadFile(): Promise<void> {
    return Promise.resolve();
  }
}

type Manager = {
  state: {
    windowIgnore: Map<number, boolean>;
    windows: Map<number, StubWindow>;
  };
  create: () => void;
  closeAll: () => void;
  stopTaskbarWatchdog: () => void;
  setPointerFallbackPaused: (paused: boolean) => void;
};

type CreateWindowsDeps = {
  BrowserWindow: new (options: Record<string, unknown>) => StubWindow;
  screen: {
    getAllDisplays: () => unknown[];
    getPrimaryDisplay: () => { id: number };
  };
  buildDeskGeometry: () => Record<string, unknown>;
  dpi: {
    petScale: () => number;
    currentPointer: () => { x: number; y: number };
  };
  linuxPointer: null;
  helperDir: string;
  isBridge: boolean;
  openTarget: string;
  platform: { templateImage: boolean; leftClickPopsMenu: boolean; hideDock: boolean };
  shouldReassertTopmost: () => boolean;
  alwaysOnTopEnabled: () => boolean;
  showInTaskbarEnabled: () => boolean;
  topmostLevel: (platform: NodeJS.Platform) => string;
  taskbarWatchdogEnabled: boolean;
};

const { createWindows } = require('../../runtime/electron-helper/main/windows.js') as {
  createWindows: (deps: CreateWindowsDeps) => Manager;
};

/** 建一只桌面宠物窗；默认放在 Windows、关闭置顶的待修路径上。 */
function setup(
  t: TestContext,
  options: {
    platform?: NodeJS.Platform;
    alwaysOnTop?: boolean;
    showInTaskbar?: boolean;
    taskbarWatchdogEnabled?: boolean;
  } = {},
): { manager: Manager; created: StubWindow[] } {
  const platform = options.platform ?? 'win32';
  const alwaysOnTop = options.alwaysOnTop ?? false;
  const showInTaskbar = options.showInTaskbar ?? false;
  const taskbarWatchdogEnabled = options.taskbarWatchdogEnabled ?? false;
  const originalPlatform = process.platform;
  const originalPets = process.env.DSH_PET_PETS;
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  process.env.DSH_PET_PETS = JSON.stringify([{ id: 'main', size: 462 }]);
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });

  const created: StubWindow[] = [];
  class FakeBrowserWindow extends StubWindow {
    constructor(windowOptions: Record<string, unknown>) {
      super(created.length + 1, windowOptions);
      created.push(this);
    }
  }
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    scaleFactor: 1,
  };
  const manager = createWindows({
    BrowserWindow: FakeBrowserWindow,
    screen: { getAllDisplays: () => [display], getPrimaryDisplay: () => display },
    buildDeskGeometry: () => ({
      hull: display.workArea,
      areas: [display.workArea],
      workAreas: [display.workArea],
      topInsetRatio: 0,
      panels: [],
      primaryIndex: 0,
      scaleSeams: [],
    }),
    dpi: { petScale: () => 1, currentPointer: () => ({ x: 0, y: 0 }) },
    linuxPointer: null,
    helperDir,
    isBridge: true,
    openTarget: 'http://127.0.0.1:3080',
    platform: { templateImage: false, leftClickPopsMenu: true, hideDock: false },
    shouldReassertTopmost: () => false,
    alwaysOnTopEnabled: () => alwaysOnTop,
    showInTaskbarEnabled: () => showInTaskbar,
    topmostLevel: () => 'screen-saver',
    taskbarWatchdogEnabled,
  });
  manager.setPointerFallbackPaused(true);
  manager.create();
  t.after(() => {
    manager.closeAll();
    manager.stopTaskbarWatchdog();
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    if (originalPets === undefined) delete process.env.DSH_PET_PETS;
    else process.env.DSH_PET_PETS = originalPets;
  });
  return { manager, created };
}

describe('桌面宠物窗 —— Windows 非置顶首帧重合成', () => {
  test('关闭置顶：就绪显示后翻转穿透状态强制重合成，再恢复原状态', (t) => {
    const { manager, created } = setup(t);
    const win = created[0]!;

    assert.equal(win.options.alwaysOnTop, false);
    assert.equal(win.options.skipTaskbar, true, '默认仍隐藏任务栏按钮');
    assert.deepEqual(
      win.ignoreCalls.map((call) => call.ignore),
      [true],
      '建窗后先保持整窗穿透',
    );

    win.emit('ready-to-show');

    assert.equal(win.showInactiveCalls, 1);
    assert.deepEqual(
      win.ignoreCalls.slice(1).map((call) => call.ignore),
      [false, true],
      '显示后必须切到不穿透再恢复，迫使 Windows 重新合成',
    );
    assert.deepEqual(win.ignoreCalls[win.ignoreCalls.length - 1]?.options, { forward: true });
    assert.equal(manager.state.windowIgnore.get(win.id), true, '最终穿透状态必须与镜像一致');

    t.mock.timers.tick(400);
    assert.equal(win.showInactiveCalls, 1, '已经显示后 400ms 兜底不得重复显示或重合成');
    assert.equal(win.ignoreCalls.length, 3);
  });

  test('关闭置顶：ready-to-show 不触发时，400ms 兜底显示同样强制重合成', (t) => {
    const { created } = setup(t);
    const win = created[0]!;

    win.webContents.emit('did-finish-load');
    t.mock.timers.tick(399);
    assert.equal(win.showInactiveCalls, 0, '400ms 前不兜底显示');

    t.mock.timers.tick(1);
    assert.equal(win.showInactiveCalls, 1);
    assert.deepEqual(
      win.ignoreCalls.slice(1).map((call) => call.ignore),
      [false, true],
      '兜底显示后也必须强制重合成并恢复穿透',
    );
  });

  test('默认置顶：就绪显示后不额外翻转穿透状态', (t) => {
    const { created } = setup(t, { alwaysOnTop: true });
    const win = created[0]!;

    assert.equal(win.options.alwaysOnTop, true);
    win.emit('ready-to-show');

    assert.equal(win.showInactiveCalls, 1);
    assert.deepEqual(
      win.ignoreCalls.map((call) => call.ignore),
      [true],
      '默认置顶路径没有白块问题，不得引入额外穿透切换',
    );
  });

  test('其它平台：即使关闭置顶也不执行 Windows 专用的穿透翻转', (t) => {
    const { created } = setup(t, { platform: 'darwin', alwaysOnTop: false });
    const win = created[0]!;

    win.emit('ready-to-show');

    assert.equal(win.showInactiveCalls, 1);
    assert.deepEqual(
      win.ignoreCalls.map((call) => call.ignore),
      [true],
      '非 Windows 平台不得触发这次兼容切换',
    );
  });

  test('开启显示任务栏：构造不隐藏任务栏，显示后与看门狗节拍内都不再隐藏', (t) => {
    const { created } = setup(t, { showInTaskbar: true, taskbarWatchdogEnabled: true });
    const win = created[0]!;

    assert.equal(win.options.skipTaskbar, false, '构造参数必须保留任务栏按钮');
    win.emit('ready-to-show');
    t.mock.timers.tick(3000);

    assert.deepEqual(win.skipTaskbarCalls, [], '显示与看门狗节拍都不得再隐藏任务栏按钮');
  });
});
