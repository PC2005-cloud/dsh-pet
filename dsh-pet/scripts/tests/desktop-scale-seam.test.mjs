/**
 * macOS 异缩放双屏实机回归：隔离 mock host，观察窗口、本体与真实 rAF 运动。
 * 运行前构建桌面 shared core，并设置 DSH_PET_ELECTRON；不会移动实体鼠标或读取用户配置。
 * 主进程按 setContentBounds 请求历史对齐回读，静止至少 650ms 后再检验异步窗口恢复。
 * 清理顺序为停止探针、关闭 Electron、关闭 mock host、删除本测试的临时 profile。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';

const ROOT_DIR = fileURLToPath(new URL('../../', import.meta.url));
const EXECUTABLE_PATH = process.env.DSH_PET_ELECTRON;
const PET_SIZE_PX = 462;
const FULL_WIDTH_PX = PET_SIZE_PX * 2;
const SETTLE_MS = 650;
const GEOMETRY_TOLERANCE_PX = 1;

test(
  'macOS 异缩放接缝：完整窗口静止、弹簧拖拽与抛掷保持连续',
  { skip: process.platform !== 'darwin' || !EXECUTABLE_PATH, timeout: 120000 },
  async (t) => {
    const tempRoot = realpathSync(tmpdir());
    const profileDir = mkdtempSync(join(tempRoot, 'dsh-pet-scale-seam-'));
    const server = createMockHost();
    let app;
    try {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const env = {
        ...process.env,
        DSH_HOME: join(profileDir, 'dsh-home'),
        DSH_PET_APP_MODE: '0',
        DSH_PET_IN_PROCESS: '0',
        DSH_PET_DPI_PROBE: '0',
        DSH_PET_BRIDGE: '0',
        DSH_PET_SMOKE: '0',
        DSH_PET_HOST_PID: String(process.pid),
        DSH_PET_CONFIG_URL: `http://127.0.0.1:${server.address().port}/dsh-pet-7340/config`,
        DSH_PET_PETS: JSON.stringify([{ id: 'main', size: PET_SIZE_PX }]),
        DSH_PET_SCALE: '1',
      };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.DSH_PET_FORCE_DSF;
      app = await _electron.launch({
        executablePath: EXECUTABLE_PATH,
        args: [`--user-data-dir=${join(profileDir, 'chromium')}`, join(ROOT_DIR, 'runtime/electron-helper/main.js')],
        env,
        timeout: 20000,
      });
      const page = await app.firstWindow();
      page.setDefaultTimeout(15000);
      await page.waitForFunction(() => window.__dshPetDebug?.configOk && document.visibilityState === 'visible');
      const displays = await app.evaluate(({ screen }) =>
        screen.getAllDisplays().map(({ id, bounds, workArea, scaleFactor }) => ({ id, bounds, workArea, scaleFactor })),
      );
      const seam = selectSeam(displays);
      if (!seam) {
        t.skip('需要左右相邻且 scaleFactor 不同的真实显示器');
        return;
      }
      t.diagnostic(JSON.stringify({ displays, seam, settleMs: SETTLE_MS }));
      const view = await page.evaluate(() => ({ x: toScreen(VIEW.x), y: toScreen(VIEW.y) }));
      await app.evaluate(installNativeProbe, view);
      await page.evaluate(installRendererProbe);
      assert.deepEqual(await page.evaluate(() => CONFIG.scaleSeams), [], 'macOS 应保留自然跨缝运动');
      assert.equal(
        await app.evaluate(({ systemPreferences }) =>
          systemPreferences.getUserDefault('NSScreenLayoutAdjustOnWindowMove', 'boolean'),
        ),
        false,
        'AppKit 自动恢复窗口位置必须通过真实 systemPreferences API 关闭',
      );
      const switches = await app.evaluate(({ app, BrowserWindow }) => ({
        forcedDpr: app.commandLine.hasSwitch('force-device-scale-factor'),
        zoom: BrowserWindow.getAllWindows()[0].webContents.getZoomFactor(),
      }));
      assert.equal(switches.forcedDpr, false, 'DPR 必须由实际显示器决定');
      assert.equal(switches.zoom, 1);

      await t.test('静止探针：从左右独立起点进入 seam+1/+100/+300 并等待异步恢复', async (subtest) => {
        for (const originSide of [-1, 1]) {
          for (const distance of [1, 100, 300]) {
            await beginPhase(app, page, `static/${originSide}/${distance}`);
            await page.evaluate(({ centerX, bodyY }) => window.__seamProbe.place(centerX, bodyY), {
              centerX: seam.x + originSide * seam.travel,
              bodyY: seam.bodyY,
            });
            await settle(page);
            const origin = await snapshot(app, page);
            assert.equal(origin.renderer.dpr, origin.native.scaleFactor, '起点 DPR 应自然匹配所在显示器');
            const targetX = seam.x + distance * seam.lowSide;
            await page.evaluate(({ centerX, bodyY }) => window.__seamProbe.place(centerX, bodyY), {
              centerX: targetX,
              bodyY: seam.bodyY,
            });
            await settle(page);
            await assertPhase(subtest, app, page, { targetX });
          }
        }
      });

      await t.test('真实弹簧：指针连续跨缝来回，停住后自然松手', async (subtest) => {
        await page.evaluate(({ centerX, bodyY }) => window.__seamProbe.place(centerX, bodyY), {
          centerX: seam.x - seam.travel,
          bodyY: seam.bodyY,
        });
        await settle(page);
        for (const direction of [1, -1]) {
          await beginPhase(app, page, `drag/${direction}`);
          const targetX = seam.x + direction * seam.travel;
          await page.evaluate(
            async ({ targetX, settleMs }) => {
              const probe = window.__seamProbe;
              probe.press();
              await probe.dragTo(targetX, 1500);
              await probe.wait(settleMs);
              probe.release();
            },
            { targetX, settleMs: SETTLE_MS },
          );
          await settle(page);
          const result = await assertPhase(subtest, app, page, {
            targetX,
            targetTolerancePx: 12,
            crossing: seam.x,
            moving: true,
          });
          assert.equal(result.renderer.dragging, false);
          assert.equal(result.renderer.flying, false, '指针停顿后应温柔放下，不能残留抛掷');
          assert.equal(result.renderer.dpr, direction === 1 ? seam.right.scaleFactor : seam.left.scaleFactor);
        }
      });

      await t.test('真实抛掷：双向跨缝，物理位移按速度与帧间隔连续', async (subtest) => {
        for (const direction of [1, -1]) {
          await page.evaluate(({ centerX, bodyY }) => window.__seamProbe.place(centerX, bodyY), {
            centerX: seam.x - direction * seam.travel,
            bodyY: seam.bodyY,
          });
          await settle(page);
          await beginPhase(app, page, `throw/${direction}`);
          await page.evaluate((direction) => window.__seamProbe.throw(direction * 1500, -250), direction);
          await page.waitForFunction(
            ({ targetX, direction }) => (sprites[0].pos.x + VIEW.x + sprites[0].halfW - targetX) * direction >= 0,
            { targetX: seam.x + direction * seam.travel, direction },
          );
          await page.evaluate(() => window.__seamProbe.freeze());
          await settle(page);
          const result = await assertPhase(subtest, app, page, { crossing: seam.x, moving: true });
          assert.equal(result.renderer.dpr, direction === 1 ? seam.right.scaleFactor : seam.left.scaleFactor);
        }
      });

      await t.test('竖直抛掷：vx=0 不横移，落地保持完整窗口', async (subtest) => {
        const centerX = seam.x + seam.lowSide * 100;
        await page.evaluate(({ centerX, bodyY }) => window.__seamProbe.place(centerX, bodyY), {
          centerX,
          bodyY: seam.bodyY,
        });
        await settle(page);
        await beginPhase(app, page, 'vertical');
        await page.evaluate(() => window.__seamProbe.throw(0, -450));
        await page.waitForFunction(() => window.__seamProbe.frames.some((frame) => frame.mode === 'throw'));
        await page.waitForFunction(() => sprites[0].throwRef === null, null, { timeout: 20000 });
        await settle(page);
        const result = await assertPhase(subtest, app, page, { targetX: centerX, moving: true });
        assert.ok(
          result.frames.every((frame) => Math.abs(frame.centerX - centerX) <= 1),
          '竖直飞行每帧应保持 x',
        );
        assert.ok(result.renderer.grounded, '自然结束应停在实际逐屏地面');
      });

      await t.test('空中抓住再拖：停止旧抛掷后仍可跨缝并自然放下', async (subtest) => {
        await page.evaluate(({ centerX, bodyY }) => window.__seamProbe.place(centerX, bodyY), {
          centerX: seam.x - seam.travel,
          bodyY: seam.bodyY,
        });
        await settle(page);
        await beginPhase(app, page, 'catch-and-drag');
        const targetX = seam.x + seam.travel;
        const caught = await page.evaluate(
          async ({ targetX, settleMs }) => {
            const probe = window.__seamProbe;
            probe.throw(700, -100);
            while (probe.frames.filter((frame) => frame.mode === 'throw').length < 4) await probe.nextFrame();
            const wasFlying = sprites[0].throwRef !== null;
            probe.press();
            const stopped = sprites[0].throwRef === null && sprites[0].throwState === null;
            await probe.dragTo(targetX, 1500);
            await probe.wait(settleMs);
            probe.release();
            return { wasFlying, stopped };
          },
          { targetX, settleMs: SETTLE_MS },
        );
        assert.deepEqual(caught, { wasFlying: true, stopped: true });
        await settle(page);
        await assertPhase(subtest, app, page, { targetX, targetTolerancePx: 12, crossing: seam.x, moving: true });
      });
    } finally {
      try {
        if (app) {
          await app.evaluate(() => globalThis.__seamNative?.stop()).catch(() => {});
          await app.close();
        }
      } finally {
        server.closeAllConnections();
        if (server.listening) await new Promise((resolve) => server.close(resolve));
        assert.equal(dirname(realpathSync(profileDir)), tempRoot);
        assert.ok(basename(profileDir).startsWith('dsh-pet-scale-seam-'));
        rmSync(profileDir, { recursive: true, force: true });
      }
    }
  },
);

function createMockHost() {
  const source = readFileSync(join(ROOT_DIR, 'assets/config.jsonc'), 'utf8');
  const config = JSON.parse(source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^\\:])\/\/.*$/gm, '$1'));
  Object.assign(config, {
    trayEnabled: false,
    clickSoundEnabled: false,
    nameTooltipEnabled: false,
    confineToScreen: false,
  });
  config.physics = { ...config.physics, dragSpring: true, petCollision: false };
  config.pets = [
    {
      ...config.pets[0],
      size: PET_SIZE_PX,
      fixedEnabled: true,
      balanceEnabled: false,
      whisperEnabled: false,
      workStatusEnabled: false,
      display: 'desktop',
      position: { corner: 'top-left', marginX: 200, marginY: 100 },
    },
  ];
  return createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    res.setHeader('access-control-allow-origin', '*');
    if (pathname.endsWith('/config')) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ main: config }));
      return;
    }
    if (pathname.includes('/thumb/')) {
      const assetPath = join(ROOT_DIR, 'assets/webm', basename(pathname));
      if (existsSync(assetPath)) {
        res.setHeader('content-type', 'video/webm');
        createReadStream(assetPath).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end('{}');
  });
}

function selectSeam(displays) {
  const candidates = [];
  for (const left of displays) {
    for (const right of displays) {
      const top = Math.max(left.bounds.y, right.bounds.y);
      const bottom = Math.min(left.workArea.y + left.workArea.height, right.workArea.y + right.workArea.height);
      if (left.id === right.id || left.scaleFactor === right.scaleFactor || bottom <= top) continue;
      if (Math.abs(left.bounds.x + left.bounds.width - right.bounds.x) > 1) continue;
      candidates.push({
        x: right.bounds.x,
        lowSide: left.scaleFactor > right.scaleFactor ? 1 : -1,
        left,
        right,
        overlap: bottom - top,
        travel: FULL_WIDTH_PX / 2 + 80,
        bodyY: Math.round(top + Math.max(0, (bottom - top - (PET_SIZE_PX * 9) / 16) / 2)),
      });
    }
  }
  return candidates.sort((left, right) => right.overlap - left.overlap)[0];
}

/** 在原生调用处记录 request/return；采样与历史同处主进程，避免 renderer IPC 的一帧延迟。 */
function installNativeProbe({ BrowserWindow, ipcMain, screen }, view) {
  const win = BrowserWindow.getAllWindows()[0];
  const originalSetBounds = win.setContentBounds.bind(win);
  const originalCursor = screen.getCursorScreenPoint;
  const originalIgnore = win.setIgnoreMouseEvents.bind(win);
  const probe = (globalThis.__seamNative = { requests: [], polls: [], payload: null, view, overflow: false });
  const onBounds = (event, payload) => {
    if (event.sender === win.webContents) probe.payload = { ...payload };
  };
  ipcMain.prependListener('pet:set-bounds', onBounds);
  win.setContentBounds = (rect, ...args) => {
    const returned = originalSetBounds(rect, ...args);
    if (probe.requests.length >= 6000) probe.overflow = true;
    else
      probe.requests.push({
        request: { ...rect },
        actual: win.getContentBounds(),
        payload: probe.payload,
        timeMs: performance.now(),
      });
    return returned;
  };
  screen.getCursorScreenPoint = () => ({ x: -9999, y: -9999 });
  // 输入由下方真实 handler 接收合成 PointerEvent；测试窗口始终穿透，实体鼠标仍交给用户应用。
  win.setIgnoreMouseEvents = () => originalIgnore(true, { forward: false });
  win.setIgnoreMouseEvents(true, { forward: false });
  const timer = setInterval(() => {
    if (win.isDestroyed() || probe.requests.length === 0) return;
    if (probe.polls.length >= 6000) {
      probe.overflow = true;
      return;
    }
    probe.polls.push({
      actual: win.getContentBounds(),
      requestIndex: probe.requests.length - 1,
      timeMs: performance.now(),
    });
  }, 16);
  probe.stop = () => {
    clearInterval(timer);
    ipcMain.removeListener('pet:set-bounds', onBounds);
    if (!win.isDestroyed()) {
      win.setContentBounds = originalSetBounds;
      win.setIgnoreMouseEvents = originalIgnore;
    }
    screen.getCursorScreenPoint = originalCursor;
  };
}

/** 只包装观测 sendBounds；输入、弹簧、抛掷与 rAF 均执行实际运行时。 */
function installRendererProbe() {
  const sprite = sprites[0];
  const originalSendBounds = sprite.sendBounds.bind(sprite);
  const probe = (window.__seamProbe = { frames: [], mode: 'idle', intendedX: null, overflow: false });
  probe.nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  probe.wait = (durationMs) => new Promise((resolve) => setTimeout(resolve, durationMs));
  sprite.sendBounds = (rawX, rawY) => {
    const timeMs = performance.now();
    originalSendBounds(rawX, rawY);
    if (probe.frames.length >= 6000) {
      probe.overflow = true;
      return;
    }
    const state = sprite.throwState;
    probe.frames.push({
      timeMs,
      mode: probe.mode,
      rawX,
      rawY,
      x: sprite.pos.x,
      y: sprite.pos.y,
      bodyX: toScreen(sprite.pos.x + VIEW.x),
      bodyY: toScreen(sprite.pos.y + VIEW.y),
      centerX: toScreen(sprite.pos.x + VIEW.x + sprite.halfW),
      offsetX: toScreen(sprite.winOffset.x),
      offsetY: toScreen(sprite.winOffset.y),
      observedX: window.screenX,
      observedY: window.screenY,
      dpr: window.devicePixelRatio,
      vx: state ? state.vx : sprite.dragVel.vx,
      vy: state ? state.vy : sprite.dragVel.vy,
      targetX: sprite.dragTarget ? toScreen(sprite.dragTarget.x + VIEW.x + sprite.halfW) : null,
      intendedX: probe.intendedX,
    });
  };
  probe.freeze = () => {
    sprite.stopThrow();
    sprite.stopDragFollow();
    sprite.stopMove();
    sprite.customPos = { rx: (sprite.pos.x + sprite.halfW) / VIEW.w, ry: (sprite.pos.y + sprite.halfH) / VIEW.h };
    probe.mode = 'idle';
    sprite.position();
  };
  probe.place = (centerX, bodyY) => {
    probe.freeze();
    sprite.sendBounds(toLocal(centerX) - VIEW.x - sprite.halfW, toLocal(bodyY) - VIEW.y);
    sprite.customPos = { rx: (sprite.pos.x + sprite.halfW) / VIEW.w, ry: (sprite.pos.y + sprite.halfH) / VIEW.h };
  };
  probe.pointer = (type, centerX) =>
    new PointerEvent(type, {
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      pointerId: 41,
      pointerType: 'mouse',
      screenX: centerX,
      screenY: toScreen(sprite.pos.y + VIEW.y + sprite.halfH),
      clientX: sprite.winOffset.x + sprite.halfW,
      clientY: sprite.winOffset.y + sprite.halfH,
    });
  probe.press = () => {
    probe.mode = 'drag';
    probe.intendedX = null;
    sprite.lastPressAt = -Infinity;
    const centerX = toScreen(sprite.pos.x + VIEW.x + sprite.halfW);
    sprite.onPointerDown(probe.pointer('pointerdown', centerX));
    probe.pointerStart = centerX;
    probe.pointerY = toScreen(sprite.pos.y + VIEW.y + sprite.halfH);
  };
  probe.dragTo = async (targetX, durationMs) => {
    const startMs = performance.now();
    const startX = probe.pointerStart;
    let progress = 0;
    do {
      await probe.nextFrame();
      progress = Math.min(1, (performance.now() - startMs) / durationMs);
      const centerX = startX + (targetX - startX) * progress;
      probe.intendedX = centerX;
      const event = probe.pointer('pointermove', centerX);
      sprite.onPointerMove(
        new PointerEvent('pointermove', {
          button: 0,
          buttons: 1,
          pointerId: event.pointerId,
          screenX: event.screenX,
          screenY: probe.pointerY,
        }),
      );
    } while (progress < 1);
  };
  probe.release = () => {
    sprite.onPointerUp(probe.pointer('pointerup', probe.intendedX));
    probe.mode = 'idle';
    probe.intendedX = null;
  };
  probe.throw = (vx, vy) => {
    probe.mode = 'throw';
    sprite.startThrow(sprite.pos.x, sprite.pos.y, vx, vy);
  };
}

async function beginPhase(app, page, name) {
  const initial = await page.evaluate((name) => {
    Object.assign(window.__seamProbe, { frames: [], name, intendedX: null, overflow: false });
    const sprite = sprites[0];
    return {
      boxX: toScreen(sprite.pos.x),
      boxY: toScreen(sprite.pos.y),
      marginL: toScreen(sprite.winOffset.x),
      marginT: toScreen(sprite.winOffset.y),
    };
  }, name);
  await app.evaluate(({ BrowserWindow }, initial) => {
    const probe = globalThis.__seamNative;
    const actual = BrowserWindow.getAllWindows()[0].getContentBounds();
    // 静止帧会按现有运行时去重；保留本段起点，供首个异步 return 与未重发帧配对。
    probe.requests = [{ request: { ...actual }, actual, payload: initial, baseline: true, timeMs: performance.now() }];
    probe.polls = [];
    probe.overflow = false;
  }, initial);
}

async function settle(page) {
  await page.evaluate((durationMs) => window.__seamProbe.wait(durationMs), SETTLE_MS);
  await page.evaluate(() => window.__seamProbe.nextFrame());
}

async function snapshot(app, page) {
  const native = await app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const bounds = win.getContentBounds();
    return { bounds, scaleFactor: screen.getDisplayMatching(bounds).scaleFactor };
  });
  const renderer = await page.evaluate(() => {
    const sprite = sprites[0];
    const space = sprite.throwSpaceOf();
    const screenIndex = S.screenOfBox(space, sprite.pos.x, sprite.pos.y);
    return {
      bodyX: toScreen(sprite.pos.x + VIEW.x),
      bodyY: toScreen(sprite.pos.y + VIEW.y),
      centerX: toScreen(sprite.pos.x + VIEW.x + sprite.halfW),
      offsetX: toScreen(sprite.winOffset.x),
      offsetY: toScreen(sprite.winOffset.y),
      dpr: window.devicePixelRatio,
      dragging: sprite.dragState.active,
      flying: sprite.throwRef !== null,
      grounded: Math.abs(sprite.pos.y - space.bounds[screenIndex].maxY) <= 1,
    };
  });
  return { native, renderer };
}

function rectError(actual, request) {
  return Math.max(...['x', 'y', 'width', 'height'].map((key) => Math.abs(actual[key] - request[key])));
}

/** 仅允许紧邻的前一请求匹配；原生长期静止仍与最新请求做严格比较。 */
function alignActual(actual, requests, index) {
  let best = { index, error: rectError(actual, requests[index].request) };
  if (index > 0) {
    const error = rectError(actual, requests[index - 1].request);
    if (error < best.error) best = { index: index - 1, error };
  }
  return best;
}

async function assertPhase(t, app, page, expected = {}) {
  const result = await snapshot(app, page);
  const trace = await app.evaluate(() => {
    const { requests, polls, view, overflow } = globalThis.__seamNative;
    return { requests, polls, view, overflow };
  });
  const rendererTrace = await page.evaluate(() => {
    const { name, frames, overflow } = window.__seamProbe;
    return { name, frames, overflow };
  });
  const stats = analyzePhase(trace, rendererTrace);
  t.diagnostic(JSON.stringify({ phase: rendererTrace.name, ...stats, final: result }));
  assert.equal(trace.overflow || rendererTrace.overflow, false, '探针必须完整保留本段数据');
  assert.ok(
    trace.requests.some((entry) => !entry.baseline),
    '本段必须实际请求原生窗口移动',
  );
  assert.ok(stats.returnErrorPx <= GEOMETRY_TOLERANCE_PX, '原生 return 必须匹配当前或紧邻前一请求');
  assert.ok(stats.pollErrorPx <= GEOMETRY_TOLERANCE_PX, '原生窗口不可异步恢复到请求历史以外的位置');
  assert.ok(stats.bodyErrorPx <= GEOMETRY_TOLERANCE_PX, '请求模型本体必须等于配对实窗原点加本体偏移');
  assert.ok(stats.fitErrorPx <= GEOMETRY_TOLERANCE_PX, 'macOS 每帧不得通过窗口落位改写物理位置');
  assert.equal(stats.widthErrorPx, 0, '静止、拖拽与飞行均应保持完整 924px 窗口');
  assert.ok(stats.targetErrorPx <= GEOMETRY_TOLERANCE_PX, '拖拽目标不得在接缝被硬钳制');
  assert.ok(stats.continuityExcessPx <= 3, '帧位移必须符合当前速度与实际 dt，不能硬跳过接缝');
  assert.equal(stats.unmatchedFrames, 0, '每个模型帧必须有对应的主进程请求');
  const latest = trace.requests.at(-1);
  assert.ok(
    rectError(result.native.bounds, latest.request) <= GEOMETRY_TOLERANCE_PX,
    '长等待后的实窗必须仍匹配最新请求',
  );
  assert.ok(Math.abs(result.native.bounds.x + result.renderer.offsetX - result.renderer.bodyX) <= 1);
  assert.ok(Math.abs(result.native.bounds.y + result.renderer.offsetY - result.renderer.bodyY) <= 1);
  // 原有弹簧逐帧取整，在 120Hz 下可以比连续目标提前约 9px 停住；目标本身仍须逐帧连续。
  if (expected.targetX !== undefined)
    assert.ok(
      Math.abs(result.renderer.centerX - expected.targetX) <= (expected.targetTolerancePx ?? 1),
      '最终本体应到达目标',
    );
  if (expected.moving) assert.ok(stats.motionFrames >= 12, '本段必须经历足够的真实运动帧');
  if (expected.crossing !== undefined) {
    assert.ok(
      stats.minCenterX < expected.crossing - 100 && stats.maxCenterX > expected.crossing + 100,
      '本体必须实际跨越接缝',
    );
  }
  return { ...result, frames: rendererTrace.frames };
}

function analyzePhase(trace, rendererTrace) {
  const stats = {
    requests: trace.requests.length,
    polls: trace.polls.length,
    frames: rendererTrace.frames.length,
    returnErrorPx: 0,
    directReturnErrorPx: 0,
    previousRequestMatches: 0,
    pollErrorPx: 0,
    bodyErrorPx: 0,
    fitErrorPx: 0,
    widthErrorPx: 0,
    targetErrorPx: 0,
    continuityExcessPx: 0,
    rendererObservedErrorPx: 0,
    unmatchedFrames: 0,
    motionFrames: 0,
    minCenterX: Infinity,
    maxCenterX: -Infinity,
    dprs: [],
  };
  const requestBodyKeys = new Set();
  for (const [index, entry] of trace.requests.entries()) {
    const aligned = alignActual(entry.actual, trace.requests, index);
    const matched = trace.requests[aligned.index];
    stats.directReturnErrorPx = Math.max(stats.directReturnErrorPx, rectError(entry.actual, entry.request));
    stats.returnErrorPx = Math.max(stats.returnErrorPx, aligned.error);
    if (aligned.index < index) stats.previousRequestMatches++;
    stats.widthErrorPx = Math.max(
      stats.widthErrorPx,
      Math.abs(entry.request.width - FULL_WIDTH_PX),
      Math.abs(entry.actual.width - FULL_WIDTH_PX),
    );
    const payload = matched.payload;
    assert.ok(payload, '原生请求必须来源于实际 pet:set-bounds');
    stats.bodyErrorPx = Math.max(
      stats.bodyErrorPx,
      Math.abs(entry.actual.x + payload.marginL - payload.boxX - trace.view.x),
      Math.abs(entry.actual.y + payload.marginT - payload.boxY - trace.view.y),
    );
    requestBodyKeys.add(`${entry.payload.boxX + trace.view.x},${entry.payload.boxY + trace.view.y}`);
  }
  for (const poll of trace.polls) {
    stats.pollErrorPx = Math.max(stats.pollErrorPx, alignActual(poll.actual, trace.requests, poll.requestIndex).error);
  }
  let previous;
  for (const frame of rendererTrace.frames) {
    stats.minCenterX = Math.min(stats.minCenterX, frame.centerX);
    stats.maxCenterX = Math.max(stats.maxCenterX, frame.centerX);
    stats.fitErrorPx = Math.max(stats.fitErrorPx, Math.abs(frame.x - frame.rawX), Math.abs(frame.y - frame.rawY));
    stats.rendererObservedErrorPx = Math.max(
      stats.rendererObservedErrorPx,
      Math.abs(frame.observedX + frame.offsetX - frame.bodyX),
      Math.abs(frame.observedY + frame.offsetY - frame.bodyY),
    );
    if (!requestBodyKeys.has(`${frame.bodyX},${frame.bodyY}`)) stats.unmatchedFrames++;
    if (!stats.dprs.includes(frame.dpr)) stats.dprs.push(frame.dpr);
    if (frame.mode === 'drag' && frame.intendedX !== null && frame.targetX !== null) {
      stats.targetErrorPx = Math.max(stats.targetErrorPx, Math.abs(frame.targetX - frame.intendedX));
    }
    if (frame.mode !== 'idle') stats.motionFrames++;
    if (previous && frame.mode === previous.mode && frame.mode !== 'idle') {
      const dt = Math.max(0, Math.min((frame.timeMs - previous.timeMs) / 1000, frame.mode === 'drag' ? 1 / 30 : 0.05));
      const maxDx = Math.max(Math.abs(previous.vx), Math.abs(frame.vx)) * dt;
      stats.continuityExcessPx = Math.max(stats.continuityExcessPx, Math.abs(frame.rawX - previous.x) - maxDx);
    }
    previous = frame;
  }
  return stats;
}
