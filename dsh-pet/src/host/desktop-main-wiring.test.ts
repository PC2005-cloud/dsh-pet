/**
 * 主进程装配的冒烟测试：给定一只宠物，必须真的建出窗口并加载 index.html。
 *
 * 为什么要这一条：runtime 下的模块不在类型检查里，装配错了（参数没解构、路径写错）只会表现成
 * 「桌面上什么都没有」，而按文本断言的守卫看不出这种错。这里用替身 electron 把 main.js 真跑一遍。
 * 不启动真实 Electron、不开窗口：只断言窗口对象被创建、加载的是存在的页面。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import Module from 'node:module';
import { tmpdir } from 'node:os';
import { test } from 'node:test';

const require = createRequire(import.meta.url);

type IpcHandler = (event: { sender: unknown }, payload?: unknown) => void;
type StubWin = {
  loaded?: { file: string };
  visible: boolean;
  options?: Record<string, unknown>;
  calls: { top: unknown[]; ignore: unknown[]; workspaces: unknown[]; taskbar: unknown[] };
  emit: (e: string) => void;
};

/** 替身 electron：任意未实现的方法都当空函数，避免逐个补齐。 */
function createFakeElectron(created: StubWin[], ipc?: Map<string, IpcHandler>, lifecycle?: unknown[]): unknown {
  const noop = (): void => {};
  let lastWin: unknown = null;
  const makeWindow = (options?: Record<string, unknown>): unknown => {
    lifecycle?.push('window');
    const listeners = new Map<string, Array<() => void>>();
    const calls = {
      top: [] as unknown[],
      ignore: [] as unknown[],
      workspaces: [] as unknown[],
      taskbar: [] as unknown[],
    };
    const win = {
      id: created.length + 1,
      visible: false,
      options,
      calls,
      emit: (ev: string) => (listeners.get(ev) ?? []).forEach((fn) => fn()),
      on: (ev: string, fn: () => void) => listeners.set(ev, [...(listeners.get(ev) ?? []), fn]),
      getNativeWindowHandle: () => Buffer.of(4, 0, 0x40, 0),
      setAlwaysOnTop: (flag: boolean, level?: string) => calls.top.push({ flag, level }),
      setVisibleOnAllWorkspaces: (visible: boolean, visibleOptions?: unknown) =>
        calls.workspaces.push({ visible, options: visibleOptions, windowVisible: win.visible }),
      setIgnoreMouseEvents: (ignore: boolean, opts?: unknown) => calls.ignore.push({ ignore, opts }),
      setSkipTaskbar: (flag: boolean) => calls.taskbar.push(flag),
      loadFile: async (file: string) => {
        record.loaded = { file };
      },
      isDestroyed: () => false,
      isVisible: () => win.visible,
      getBounds: () => ({ x: 0, y: 0, width: 924, height: 700 }),
      getContentBounds: () => ({ x: 0, y: 0, width: 640, height: 360 }),
      webContents: new Proxy({ executeJavaScript: async () => ({}) }, { get: () => noop }),
    };
    const record = win as unknown as StubWin;
    created.push(record);
    lastWin = new Proxy(win, { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : noop) });
    return lastWin;
  };
  const display = {
    id: 1,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  };
  const plain = {
    app: {
      whenReady: () => Promise.resolve(),
      getPath: () => tmpdir(),
      getAppPath: () => process.cwd(),
      requestSingleInstanceLock: () => true,
      isPackaged: false,
      commandLine: { appendSwitch: noop },
      dock: { hide: noop },
    },
    BrowserWindow: Object.assign(
      function BrowserWindow(options?: Record<string, unknown>) {
        return makeWindow(options);
      },
      { fromWebContents: () => (ipc ? lastWin : null), getAllWindows: () => [] },
    ),
    systemPreferences: {
      registerDefaults: (defaults: unknown) => lifecycle?.push({ defaults }),
      setUserDefault: () => {
        throw new Error('窗口修复不应持久化用户偏好');
      },
    },
    Menu: { buildFromTemplate: () => ({}) },
    ipcMain: { on: (ch: string, fn: IpcHandler) => ipc?.set(ch, fn) },
    Tray: function Tray() {
      return new Proxy({}, { get: () => noop });
    },
    nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
    screen: {
      getPrimaryDisplay: () => display,
      getDisplayMatching: () => display,
      getAllDisplays: () => [display],
      on: noop,
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    },
  };
  const fallback = (obj: object): unknown =>
    new Proxy(obj, { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : noop) });
  const wrapped = Object.fromEntries(Object.entries(plain).map(([key, value]) => [key, fallback(value as object)]));
  return new Proxy(wrapped, {
    get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : fallback({})),
  });
}

/** 替身 X11 指针：冒烟测试不碰真实 X server；指针自身的行为由 scripts/tests/x11-pointer.test.mjs 覆盖。 */
function createFakeX11Pointer(): unknown {
  return {
    createLinuxPointer: () => ({ get: () => null, start: () => {}, stop: () => {}, probe: async () => null }),
  };
}

test('给定一只宠物：主进程会建窗，并加载存在的 index.html', async () => {
  const created: StubWin[] = [];
  const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
  const originalSetInterval = globalThis.setInterval;
  const originalEnv = { ...process.env };
  // 建窗后每个窗口会起两条常驻定时器：测试里换成空函数，否则进程不退出
  globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
  (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function patched(
    request: unknown,
    ...rest: unknown[]
  ) {
    if (request === 'electron') return createFakeElectron(created);
    if (request === '../x11-pointer.js') return createFakeX11Pointer();
    return originalLoad.call(this, request, ...rest);
  };
  process.env.DSH_PET_PETS = JSON.stringify([{ id: 'main', size: 462 }]);
  process.env.DSH_PET_ELECTRON_PATH = process.execPath;
  delete process.env.DSH_PET_ALWAYS_ON_TOP;
  delete process.env.DSH_PET_SHOW_IN_TASKBAR;
  delete process.env.DSH_PET_BRIDGE;
  delete process.env.DSH_PET_APP_MODE;

  try {
    require(fileURLToPath(new URL('../../runtime/electron-helper/main.js', import.meta.url)));
    // whenReady 的回调是微任务链：等一拍宏任务让它跑完
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
    globalThis.setInterval = originalSetInterval;
    process.env = originalEnv;
  }

  assert.equal(created.length, 1, '一只宠物必须建出一个窗口（0 个就是桌面上什么都没有）');
  const loaded = created[0]?.loaded;
  assert.ok(loaded, '窗口必须调用 loadFile（否则窗口是空的）');
  assert.match(loaded.file, /index\.html$/, '加载的必须是渲染端页面');
  assert.ok(existsSync(loaded.file), '页面文件必须真实存在');
  assert.equal(created[0]?.options?.alwaysOnTop, true, '未设置全局开关时必须保持默认置顶');
  assert.equal(created[0]?.options?.skipTaskbar, true, '未设置显示任务栏时必须保持默认隐藏任务栏按钮');
  assert.equal(created[0]?.calls.top.length, 1, '默认路径仍要在建窗后落一次真实置顶');
});

test('全局关闭窗口置顶：构造为普通窗口，show/blur/restore 不重申且不启动置顶看门狗', async () => {
  const created: StubWin[] = [];
  const intervals: Array<number | undefined> = [];
  const helperDir = fileURLToPath(new URL('../../runtime/electron-helper/', import.meta.url));
  const loader = Module as unknown as { _load: (...args: unknown[]) => unknown };
  const originalLoad = loader._load;
  const originalSetInterval = globalThis.setInterval;
  const originalEnv = { ...process.env };
  // 只记录窗口相关定时器：关闭置顶后不应出现 topmost-watchdog 的 1000ms 节拍。
  globalThis.setInterval = ((_fn: () => void, ms?: number) => {
    intervals.push(ms);
    return 0;
  }) as unknown as typeof setInterval;
  loader._load = function patched(request: unknown, ...rest: unknown[]) {
    if (request === 'electron') return createFakeElectron(created);
    if (request === '../x11-pointer.js') return createFakeX11Pointer();
    return originalLoad.call(this, request, ...rest);
  };
  Object.assign(process.env, {
    DSH_PET_PETS: JSON.stringify([{ id: 'main', size: 462 }]),
    DSH_PET_ALWAYS_ON_TOP: '0',
    DSH_PET_TASKBAR_WATCHDOG: '0',
  });
  delete process.env.DSH_PET_SHOW_IN_TASKBAR;
  delete process.env.DSH_PET_BRIDGE;
  delete process.env.DSH_PET_APP_MODE;
  delete process.env.DSH_PET_HOST_PID;
  Object.keys(require.cache).forEach((key) => key.startsWith(helperDir) && delete require.cache[key]);

  try {
    require(helperDir + 'main.js');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const win = created[0];
    assert.ok(win, '应建出一个桌面宠物窗口');
    assert.equal(win.options?.alwaysOnTop, false, '关闭置顶时构造参数必须为 false');
    assert.equal(win.options?.skipTaskbar, true, '未开启显示任务栏时构造参数必须隐藏任务栏按钮');
    assert.deepEqual(win.calls.top, [], '建窗后不得调用 setAlwaysOnTop(true)');
    assert.deepEqual(win.calls.workspaces, [], '非置顶窗口不得设置全工作区/全屏可见');
    win.visible = true;
    win.emit('show');
    win.emit('blur');
    win.emit('restore');
    assert.deepEqual(win.calls.top, [], 'show/blur/restore 都不得重新置顶');
    assert.equal(intervals.includes(1000), false, '关闭置顶后不启动置顶看门狗');
  } finally {
    loader._load = originalLoad;
    globalThis.setInterval = originalSetInterval;
    process.env = originalEnv;
    Object.keys(require.cache).forEach((key) => key.startsWith(helperDir) && delete require.cache[key]);
  }
});

test('全局显示任务栏：构造为 skipTaskbar false，show 不隐藏且不启动任务栏看门狗', async () => {
  const created: StubWin[] = [];
  const intervals: Array<number | undefined> = [];
  const helperDir = fileURLToPath(new URL('../../runtime/electron-helper/', import.meta.url));
  const loader = Module as unknown as { _load: (...args: unknown[]) => unknown };
  const originalLoad = loader._load;
  const originalSetInterval = globalThis.setInterval;
  const originalEnv = { ...process.env };
  globalThis.setInterval = ((_fn: () => void, ms?: number) => {
    intervals.push(ms);
    return 0;
  }) as unknown as typeof setInterval;
  loader._load = function patched(request: unknown, ...rest: unknown[]) {
    if (request === 'electron') return createFakeElectron(created);
    if (request === '../x11-pointer.js') return createFakeX11Pointer();
    return originalLoad.call(this, request, ...rest);
  };
  Object.assign(process.env, {
    DSH_PET_PETS: JSON.stringify([{ id: 'main', size: 462 }]),
    DSH_PET_ALWAYS_ON_TOP: '0',
    DSH_PET_TASKBAR_WATCHDOG: '1',
    DSH_PET_SHOW_IN_TASKBAR: '1',
  });
  delete process.env.DSH_PET_BRIDGE;
  delete process.env.DSH_PET_APP_MODE;
  delete process.env.DSH_PET_HOST_PID;
  Object.keys(require.cache).forEach((key) => key.startsWith(helperDir) && delete require.cache[key]);

  try {
    require(helperDir + 'main.js');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const win = created[0];
    assert.ok(win, '应建出一个桌面宠物窗口');
    assert.equal(win.options?.skipTaskbar, false, '开启后构造参数必须保留任务栏按钮');
    win.visible = true;
    win.emit('show');
    assert.deepEqual(win.calls.taskbar, [], '显示流程不得隐藏任务栏按钮');
    assert.equal(intervals.includes(3000), false, '开启显示任务栏后不启动任务栏看门狗');
  } finally {
    loader._load = originalLoad;
    globalThis.setInterval = originalSetInterval;
    process.env = originalEnv;
    Object.keys(require.cache).forEach((key) => key.startsWith(helperDir) && delete require.cache[key]);
  }
});

test('macOS 在首次建窗前关闭 AppKit 自动跨屏布局，其他平台不调用 macOS 偏好 API', async () => {
  const loader = Module as unknown as { _load: (...args: unknown[]) => unknown };
  const helperDir = fileURLToPath(new URL('../../runtime/electron-helper/', import.meta.url));
  const originalLoad = loader._load;
  const originalPlatform = process.platform;
  const originalEnv = { ...process.env };
  const originalInterval = globalThis.setInterval;
  const originalTimeout = globalThis.setTimeout;
  const noTimer = (() => ({ unref: () => {} })) as unknown as typeof setTimeout;
  globalThis.setTimeout = noTimer;
  globalThis.setInterval = noTimer as unknown as typeof setInterval;
  process.env.DSH_PET_PETS = JSON.stringify([{ id: 'main', size: 462 }]);
  process.env.DSH_PET_FORCE_DSF = '0';
  delete process.env.DSH_PET_ALWAYS_ON_TOP;
  delete process.env.DSH_PET_SHOW_IN_TASKBAR;
  delete process.env.DSH_PET_BRIDGE;
  delete process.env.DSH_PET_APP_MODE;
  try {
    for (const platform of ['darwin', 'win32', 'linux']) {
      const lifecycle: unknown[] = [];
      const created: StubWin[] = [];
      const fake = createFakeElectron(created, undefined, lifecycle);
      Object.defineProperty(process, 'platform', { value: platform, configurable: true });
      loader._load = (request: unknown, ...rest: unknown[]) => {
        if (request === 'electron') return fake;
        if (String(request).endsWith('x11-pointer.js')) return createFakeX11Pointer();
        return originalLoad.call(Module, request, ...rest);
      };
      Object.keys(require.cache).forEach((key) => key.startsWith(helperDir) && delete require.cache[key]);
      require(helperDir + 'main.js');
      await new Promise((resolve) => originalTimeout(resolve, 30));
      assert.equal(created.length, 1, platform + ' 应建出一个窗口');
      assert.deepEqual(
        lifecycle,
        platform === 'darwin' ? [{ defaults: { NSScreenLayoutAdjustOnWindowMove: false } }, 'window'] : ['window'],
      );
    }
  } finally {
    loader._load = originalLoad;
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    process.env = originalEnv;
    globalThis.setInterval = originalInterval;
    globalThis.setTimeout = originalTimeout;
    Object.keys(require.cache).forEach((key) => key.startsWith(helperDir) && delete require.cache[key]);
  }
});

test('Linux XWayland 窗口接线：裁剪 ShapeInput、重置补刷与静态去重、show/blur 重申置顶、无 SHAPE 回退', async () => {
  const [created, shapeCalls] = [[] as StubWin[], [] as unknown[]];
  const [ipc, ticks] = [new Map<string, IpcHandler>(), [] as Array<{ fn: () => void; ms: number }>];
  let shapeOk = true;
  const helperDir = fileURLToPath(new URL('../../runtime/electron-helper', import.meta.url));
  const loader = Module as unknown as { _load: (...a: unknown[]) => unknown };
  const [realPlat, origLoad, origInt, origEnv] = [process.platform, loader._load, setInterval, { ...process.env }];
  const fake = createFakeElectron(created, ipc);
  const setInputShape = async (_x: number, r: unknown[]) => (shapeCalls.push(r), shapeOk);
  const fakePtr = { start: () => {}, stop: () => {}, get: () => null, setInputShape };
  globalThis.setInterval = ((fn: () => void, ms: number) => (ticks.push({ fn, ms }), { unref: () => {} })) as never;
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  loader._load = (req: unknown, ...r: unknown[]) => {
    if (req === 'electron') return fake;
    if (String(req).endsWith('x11-taskbar.js')) return { applySkipTaskbar: async () => true };
    const mod = 'x11-pointer.js';
    return String(req).endsWith(mod) ? { createLinuxPointer: () => fakePtr } : origLoad.call(Module, req, ...r);
  };
  Object.keys(require.cache).forEach((k) => k.startsWith(helperDir) && delete require.cache[k]);
  Object.assign(process.env, { DSH_PET_PETS: JSON.stringify([{ id: 'main', size: 462 }]), DSH_PET_FORCE_DSF: '0' });
  delete process.env.DSH_PET_ALWAYS_ON_TOP;
  delete process.env.DSH_PET_SHOW_IN_TASKBAR;

  try {
    require(helperDir + '/main.js');
    await new Promise((r) => setTimeout(r, 30));
    const [w, poll] = [created[0]!, ticks.find((t) => t.ms === 60)!.fn];
    assert.deepEqual([w.calls.ignore.length, shapeCalls.length], [0, 1]);
    assert.deepEqual(w.calls.workspaces, [
      { visible: true, options: { visibleOnFullScreen: true }, windowVisible: false },
    ]);
    w.visible = true;
    w.emit('show');
    assert.deepEqual(w.calls.workspaces, [
      { visible: true, options: { visibleOnFullScreen: true }, windowVisible: false },
      { visible: true, options: { visibleOnFullScreen: true }, windowVisible: true },
    ]);
    w.emit('blur');
    w.emit('restore');
    assert.equal(w.calls.top.length, 4);
    poll();
    const locked = shapeCalls.length;
    poll();
    ipc.get('pet:set-interactive')!({ sender: {} }, true);
    ipc.get('pet:set-interactive')!({ sender: {} }, false);
    assert.equal(shapeCalls.length, locked);

    const setBounds = ipc.get('pet:set-bounds')!;
    const box = (x: number) => ({ x, y: 150, width: 924, height: 743, marginL: 231, marginT: 231, size: 462 });
    setBounds({ sender: {} }, box(420));
    poll();
    const moved = shapeCalls.length;
    assert.ok(moved > locked);
    setBounds({ sender: {} }, box(420));
    assert.equal(shapeCalls.length, moved);
    shapeOk = false;
    setBounds({ sender: {} }, box(430));
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(w.calls.ignore[w.calls.ignore.length - 1], { ignore: true, opts: { forward: true } });
  } finally {
    loader._load = origLoad;
    globalThis.setInterval = origInt;
    Object.defineProperty(process, 'platform', { value: realPlat, configurable: true });
    process.env = origEnv;
  }
});
