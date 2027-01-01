/**
 * 桌面「指定位置」选点窗（main/position-picker.js）的契约测试。
 *
 * 覆盖每屏建窗、跨屏坐标换算、坐标回传与校验、取消路径，以及重复启动、源窗关闭、选点窗自行关闭时都不遗留窗口。
 * 用替身 BrowserWindow，不启动真实 Electron。
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const helperDir = fileURLToPath(new URL('../../runtime/electron-helper', import.meta.url));

type Rect = { x: number; y: number; width: number; height: number };

const SINGLE_HULL: Rect = { x: 0, y: 0, width: 1920, height: 1040 };
const MULTI_HULL: Rect = { x: 0, y: 0, width: 3840, height: 1040 };
const MULTI_AREAS: Rect[] = [
  { x: 0, y: 0, width: 1920, height: 1040 },
  { x: 1920, y: 0, width: 1920, height: 1040 },
];

type FakeWebContents = EventEmitter & {
  sent: Array<{ channel: string; payload: unknown }>;
  send: (channel: string, payload: unknown) => void;
};

class StubWindow extends EventEmitter {
  options: Record<string, unknown>;
  destroyed = false;
  visible = false;
  showInactiveCalls = 0;
  loads: string[] = [];
  loadError: Error | null = null;
  topCalls: Array<{ flag: boolean; level?: string }> = [];
  visibleOnAllWorkspaces = 0;
  webContents: FakeWebContents;

  constructor(options: Record<string, unknown> = {}) {
    super();
    this.options = options;
    const wc = new EventEmitter() as FakeWebContents;
    wc.sent = [];
    wc.send = (channel, payload) => wc.sent.push({ channel, payload });
    this.webContents = wc;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('closed');
  }

  loadFile(file: string): Promise<void> {
    this.loads.push(file);
    return this.loadError ? Promise.reject(this.loadError) : Promise.resolve();
  }

  setAlwaysOnTop(flag: boolean, level?: string): void {
    this.topCalls.push({ flag, level });
  }

  setVisibleOnAllWorkspaces(): void {
    this.visibleOnAllWorkspaces += 1;
  }

  showInactive(): void {
    this.visible = true;
    this.showInactiveCalls += 1;
  }
}

type PickerDeps = {
  BrowserWindow: new (options: Record<string, unknown>) => StubWindow;
  petWindows: {
    geometry: () => { hull: Rect; areas: Rect[] };
    state: { windows: Map<number, StubWindow> };
  };
  helperDir: string;
  platform: string;
};

type PositionPicker = {
  start: (sourceWin: StubWindow) => boolean;
  choose: (sender: unknown, point: unknown) => void;
  cancel: (sender: unknown) => void;
  cancelActive: () => void;
};

const { createPositionPicker } = require('../../runtime/electron-helper/main/position-picker.js') as {
  createPositionPicker: (deps: PickerDeps) => PositionPicker;
};
const { createDisplaySync } = require('../../runtime/electron-helper/main/displays.js');

/** 造一套窗口替身；几何与加载错误可改，用于验证多屏、几何失效和加载失败路径。 */
function setup(
  options: {
    hull?: Rect;
    areas?: Rect[];
    loadError?: Error;
    failLoadAt?: number;
  } = {},
) {
  const created: StubWindow[] = [];
  const source = new StubWindow();
  const other = new StubWindow();
  const hull = options.hull ?? SINGLE_HULL;
  const areas = options.areas ?? [hull];
  class FakeBrowserWindow extends StubWindow {
    constructor(opts: Record<string, unknown>) {
      super(opts);
      this.loadError = options.loadError ?? (options.failLoadAt === created.length ? new Error('boom') : null);
      created.push(this);
    }
  }
  const picker = createPositionPicker({
    BrowserWindow: FakeBrowserWindow,
    petWindows: {
      geometry: () => ({ hull, areas }),
      state: {
        windows: new Map([
          [1, source],
          [2, other],
        ]),
      },
    },
    helperDir,
    platform: 'win32',
  });
  return { picker, source, other, created };
}

const resultChannel = 'pet:pick-position-result';
const resultPayloads = (win: StubWindow): unknown[] =>
  win.webContents.sent.filter((entry) => entry.channel === resultChannel).map((entry) => entry.payload);

describe('position-picker —— 建窗', () => {
  test('按每块屏的工作区创建透明、无边框、置顶的临时选点窗，就绪后才显示', () => {
    const { picker, source, created } = setup();

    assert.equal(picker.start(source), true);
    assert.equal(created.length, 1);
    const win = created[0]!;
    assert.equal(win.options.x, 0);
    assert.equal(win.options.y, 0);
    assert.equal(win.options.width, 1920);
    assert.equal(win.options.height, 1040);
    assert.equal(win.options.useContentSize, true);
    assert.equal(win.options.show, false);
    assert.equal(win.options.transparent, true);
    assert.equal(win.options.frame, false);
    assert.equal(win.options.alwaysOnTop, true);
    assert.equal(win.options.skipTaskbar, true);
    assert.equal(win.options.hasShadow, false);
    assert.equal(win.options.focusable, true);
    assert.equal(win.options.resizable, false);
    assert.equal(win.options.movable, false);
    assert.equal(win.options.enableLargerThanScreen, true);
    assert.equal(win.options.acceptFirstMouse, true);
    const prefs = win.options.webPreferences as Record<string, unknown>;
    assert.equal(prefs.preload, path.join(helperDir, 'preload.js'));
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.nodeIntegration, false);
    assert.equal(win.loads.length, 1);
    assert.equal(win.loads[0], path.join(helperDir, 'position-picker.html'));
    assert.ok(existsSync(win.loads[0]!), '选点页文件必须真实存在');
    assert.equal(win.visible, false, 'ready-to-show 之前不能显示');
    win.emit('ready-to-show');
    assert.equal(win.visible, true);
    assert.equal(win.showInactiveCalls, 1);
    assert.equal(win.topCalls[0]?.level, 'screen-saver');
  });

  test('多屏：每块屏各建一个选点窗，窗口不横跨整个桌面，各自就绪后显示', () => {
    const { picker, source, created } = setup({ hull: MULTI_HULL, areas: MULTI_AREAS });

    assert.equal(picker.start(source), true);
    assert.equal(created.length, 2, '有几块屏就建几个选点窗');
    for (const [index, win] of created.entries()) {
      const area = MULTI_AREAS[index]!;
      assert.equal(win.options.x, area.x);
      assert.equal(win.options.y, area.y);
      assert.equal(win.options.width, area.width);
      assert.equal(win.options.height, area.height);
      assert.ok(Number(win.options.width) < MULTI_HULL.width, '选点窗不得跨屏铺成整个外接矩形');
      assert.equal(win.visible, false);
    }
    created[1]!.emit('ready-to-show');
    assert.equal(created[1]!.visible, true);
    assert.equal(created[0]!.visible, false, '未就绪的屏不跟着显示');
    created[0]!.emit('ready-to-show');
    assert.equal(created[0]!.visible, true);
  });

  test('拒绝非宠物窗口、已销毁窗口和非法几何，且不误关进行中的选点', () => {
    const { picker, source, other, created } = setup();
    const stray = new StubWindow();
    assert.equal(picker.start(source), true);
    const current = created[0]!;

    assert.equal(picker.start(stray), false, '不在宠物窗口表里的窗口不能发起选点');
    assert.equal(picker.start(other), true, '另一只宠物发起时替换旧选点');
    assert.equal(current.destroyed, true);
    assert.deepEqual(resultPayloads(source), [null]);
    assert.equal(created.length, 2);

    const active = created[1]!;
    source.destroyed = true;
    assert.equal(picker.start(source), false, '已销毁的源窗不能发起选点');
    assert.equal(active.destroyed, false, '发起失败不应关掉已有的选点窗');

    const bad = setup({ hull: { x: 0, y: 0, width: 0, height: 100 } });
    assert.equal(bad.picker.start(bad.source), false);
    assert.equal(bad.created.length, 0);

    const noAreas = setup({ areas: [] });
    assert.equal(noAreas.picker.start(noAreas.source), false);
    assert.equal(noAreas.created.length, 0);
  });
});

describe('position-picker —— 结果与取消', () => {
  test('单屏只接受当前选点窗回传的有限数值，正确坐标回传源窗后销毁', () => {
    const { picker, source, other, created } = setup();
    picker.start(source);
    const win = created[0]!;

    picker.choose(other.webContents, { x: 0.2, y: 0.3 });
    picker.choose({}, { x: 0.2, y: 0.3 });
    assert.equal(win.destroyed, false, '非当前选点窗不能结束选点');
    assert.deepEqual(resultPayloads(source), []);

    picker.choose(win.webContents, { x: 0.25, y: 0.75 });
    assert.equal(win.destroyed, true);
    assert.deepEqual(resultPayloads(source), [{ x: 0.25, y: 0.75 }]);

    const boundary = setup();
    boundary.picker.start(boundary.source);
    boundary.picker.choose(boundary.created[0]!.webContents, { x: 0, y: 1 });
    assert.deepEqual(resultPayloads(boundary.source), [{ x: 0, y: 1 }]);
  });

  test('多屏：点击从屏先补上该屏原点再归一化到桌面 hull，不落到主屏', () => {
    const cases = [
      {
        name: '从屏在主屏右侧',
        areas: MULTI_AREAS,
        hull: MULTI_HULL,
        windowIndex: 1,
        click: { x: 0.25, y: 0.5 },
        expected: { x: 0.625, y: 0.5 },
      },
      {
        name: '从屏在主屏左侧且外接矩形原点为负',
        areas: [
          { x: -1920, y: 0, width: 1920, height: 1040 },
          { x: 0, y: 0, width: 1920, height: 1040 },
        ],
        hull: { x: -1920, y: 0, width: 3840, height: 1040 },
        windowIndex: 0,
        click: { x: 0.25, y: 0.5 },
        expected: { x: 0.125, y: 0.5 },
      },
    ];
    for (const item of cases) {
      const { picker, source, created } = setup({ hull: item.hull, areas: item.areas });
      picker.start(source);
      assert.equal(created.length, 2, item.name + '：两块屏各一个选点窗');

      picker.choose(created[item.windowIndex]!.webContents, item.click);

      assert.deepEqual(resultPayloads(source), [item.expected], item.name);
      assert.ok(
        created.every((win) => win.destroyed),
        item.name + '：选点结束后所有屏的窗口都要销毁',
      );
    }
  });

  test('非法值按取消处理，不得被 Number 强转成左上角', () => {
    const invalidPoints: unknown[] = [
      null,
      undefined,
      {},
      { x: NaN, y: 0.5 },
      { x: 0.5, y: Infinity },
      { x: -0.01, y: 0.5 },
      { x: 0.5, y: 1.01 },
      { x: '0.5', y: 0.5 },
      { x: 0.5 },
    ];
    for (const point of invalidPoints) {
      const { picker, source, created } = setup();
      picker.start(source);
      const win = created[0]!;
      picker.choose(win.webContents, point);
      assert.equal(win.destroyed, true);
      assert.deepEqual(resultPayloads(source), [null], '非法坐标必须回 null：' + String(point));
    }
  });

  test('多屏：任一块屏右键取消都会销毁全部选点窗并回 null；非当前窗的取消调用被忽略', () => {
    const { picker, source, other, created } = setup({ hull: MULTI_HULL, areas: MULTI_AREAS });
    picker.start(source);

    picker.cancel(other.webContents);
    assert.ok(
      created.every((win) => !win.destroyed),
      '别的宠物窗口不能取消当前选点',
    );
    assert.deepEqual(resultPayloads(source), []);
    picker.cancel(created[1]!.webContents);
    assert.ok(
      created.every((win) => win.destroyed),
      '任一屏取消后所有屏的选点窗都要销毁',
    );
    assert.deepEqual(resultPayloads(source), [null]);
    picker.cancel(created[0]!.webContents);
    assert.deepEqual(resultPayloads(source), [null], '旧选点窗的重复取消不得再回传');
  });

  test('重复启动先给旧源窗回 null，再为新宠物开窗', () => {
    const { picker, source, other, created } = setup({ hull: MULTI_HULL, areas: MULTI_AREAS });
    picker.start(source);
    const first = created.slice();
    assert.equal(first.length, 2);
    picker.start(other);
    assert.ok(
      first.every((win) => win.destroyed),
      '重开前旧选点的所有屏窗口都要销毁',
    );
    assert.deepEqual(resultPayloads(source), [null]);
    assert.equal(created.length, 4);
    const second = created[3]!;
    picker.choose(second.webContents, { x: 0.25, y: 0.5 });
    assert.deepEqual(resultPayloads(other), [{ x: 0.625, y: 0.5 }]);
    assert.deepEqual(resultPayloads(source), [null], '旧源窗不应收到新一次选点的结果');
  });
});

describe('position-picker —— 生命周期清理', () => {
  test('源宠物窗关闭时销毁选点窗且不再回传', () => {
    const { picker, source, created } = setup({ hull: MULTI_HULL, areas: MULTI_AREAS });
    picker.start(source);
    source.destroyed = true;
    source.emit('closed');
    assert.ok(created.every((win) => win.destroyed));
    assert.deepEqual(resultPayloads(source), []);
  });

  test('选点窗自行关闭时给源窗回 null，清掉活动状态后还能再次发起', () => {
    const { picker, source, created } = setup({ hull: MULTI_HULL, areas: MULTI_AREAS });
    picker.start(source);
    const first = created[0]!;
    const second = created[1]!;
    second.destroyed = true;
    second.emit('closed');
    assert.ok(
      created.every((win) => win.destroyed),
      '一块屏的选点窗关闭要连带清理其他屏',
    );
    assert.deepEqual(resultPayloads(source), [null]);

    picker.cancel(first.webContents); // 旧 sender 已失效：不得再发一次
    assert.deepEqual(resultPayloads(source), [null]);
    assert.equal(picker.start(source), true);
    assert.equal(created.length, 4, '清理后必须允许重新选点');
  });

  test('cancelActive 幂等：取消一次后再次调用不重复回传，也不遗留窗口', () => {
    const { picker, source, created } = setup({ hull: MULTI_HULL, areas: MULTI_AREAS });
    picker.start(source);
    picker.cancelActive();
    assert.ok(created.every((win) => win.destroyed));
    assert.deepEqual(resultPayloads(source), [null]);
    picker.cancelActive();
    assert.deepEqual(resultPayloads(source), [null]);
    assert.equal(created.length, 2);
  });

  test('多屏时任一选点页加载失败：清理全部窗口并回 null', async () => {
    const { picker, source, created } = setup({
      hull: MULTI_HULL,
      areas: MULTI_AREAS,
      failLoadAt: 1,
    });
    picker.start(source);
    assert.equal(created.length, 2);
    assert.ok(created.every((win) => win.loads.length === 1));
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(created.every((win) => win.destroyed));
    assert.deepEqual(resultPayloads(source), [null]);
  });
});

describe('position-picker —— 显示器变化', () => {
  test('几何重算前取消选点；缩放自查触发重建时也先取消', async () => {
    const order: string[] = [];
    const dpi = {
      forcedScale: 0,
      primaryScale: 1,
      probePrimaryScaleAsync: async () => 2,
      writeCachedPrimaryScale: () => true,
      setPrimaryScale: (next: number) => {
        dpi.primaryScale = next;
      },
    };
    const sync = createDisplaySync({
      screen: { on: () => {} },
      petWindows: {
        geometry: () => {
          order.push('geometry');
          return {};
        },
        state: { lastRequestedBounds: new Map(), windows: new Map() },
        keepOffTaskbar: () => {},
        closeAll: () => order.push('closeAll'),
        create: () => order.push('create'),
      },
      dpi,
      onDisplaysChanged: () => order.push('cancel'),
    });

    sync.push();
    assert.deepEqual(order, ['cancel', 'geometry'], '推送新几何前必须先结束旧选点');

    order.length = 0;
    dpi.forcedScale = 1;
    sync.verifyPrimaryScale();
    await Promise.resolve();
    assert.deepEqual(order, ['cancel', 'closeAll', 'create'], '重建宠物窗前必须先结束旧选点');
    dpi.forcedScale = 0; // 关掉创建时排定的延迟自查，避免测试结束后再触发
  });
});
