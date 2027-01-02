'use strict';
/**
 * 桌面宠物窗口：建窗、整窗穿透镜像、宠物状态广播、任务栏保持、两条实时泵。
 *
 * 窗口表与按窗口索引的几张表都由本模块独占（`state` 只给同进程的装配根与 ipc 用，不是对外接口）。
 * 两条泵的生命周期跟着窗口：建窗起跑，`closed` 时停止并清句柄——泵自己不清，因为同一窗口上还有别的清理。
 * @module dsh-pet/runtime/electron-helper/main/windows
 */
const path = require('node:path');
const { pointerZone, decideWindowIgnore, leavesBody, computeLinuxInputRects } = require('../pointer-target.js');
const { applySkipTaskbar } = require('../x11-taskbar.js');
const { TOPMOST_WATCHDOG_ENABLED, TOPMOST_WATCHDOG_TICK_MS } = require('../topmost-watchdog.js');
const { TASKBAR_WATCHDOG_TICK_MS, shouldRunTaskbarWatchdog } = require('../taskbar-watchdog.js');

/** 兜底通道的光标轮询间隔（ms）。 */
const POINTER_POLL_MS = 60;

/**
 * 造窗口能力。
 *
 * @param deps.BrowserWindow - Electron BrowserWindow 构造器。
 * @param deps.screen - Electron screen（逐屏几何）。
 * @param deps.buildDeskGeometry - desktop-geometry.js 的纯函数（屏幕列表 → 几何）。
 * @param deps.dpi - DPI/指针能力（petScale 与 currentPointer）。
 * @param deps.linuxPointer - Linux X11 指针与输入形状提供者；其它平台传 null。
 * @param deps.helperDir - runtime/electron-helper 的绝对目录（index.html、preload.js、图标都在里面）。
 * @param deps.isBridge - 是否 bridge 模式（渲染端据此切换协议地址）。
 * @param deps.openTarget - 菜单首项的去向（desktop 唤起应用 / standalone 本机设置页 / web 站点）。
 * @param deps.platform - 托盘与置顶的平台差异（tray-platform.js 的判定）。
 * @param deps.shouldReassertTopmost - 看门狗的纯判定。
 * @param deps.alwaysOnTopEnabled - 全局窗口置顶开关；每次重建重新读取。
 * @param deps.topmostLevel - 平台对应的置顶层级。
 * @param deps.taskbarWatchdogEnabled - 任务栏看门狗总开关（main.js 按 DSH_PET_TASKBAR_WATCHDOG 传入）。
 * @param deps.showInTaskbarEnabled - 全局「显示任务栏」开关；开启时不隐藏任务栏按钮，也不启动任务栏看门狗。
 */
function createWindows({
  BrowserWindow,
  screen,
  buildDeskGeometry,
  dpi,
  linuxPointer = null,
  helperDir,
  isBridge,
  openTarget,
  platform,
  shouldReassertTopmost,
  alwaysOnTopEnabled,
  topmostLevel,
  taskbarWatchdogEnabled,
  showInTaskbarEnabled,
}) {
  /** 窗口表：petId -> BrowserWindow */
  const windows = new Map();
  /** win.id -> 上一次请求的内容区矩形（"x,y,w,h"）：pet:set-bounds 的去重基准 */
  const lastRequestedBounds = new Map();
  /** win.id -> 最近一次设定给窗口的内容区矩形（异步 setContentBounds 尚未回读前供 ShapeInput 即时换算） */
  const winBounds = new Map();
  /** win.id -> 上一次已生效的 X11 ShapeInput 矩形签名 */
  const lastShapeKey = new Map();
  /** win.id -> 渲染端上报的窗口余量 `{ l, t }`：上边距按气泡加高后余量不再四边相等，命中区不能按宽反推 */
  const winMargins = new Map();
  /** 每窗口当前穿透状态的镜像（Electron 没有取值 API）：所有翻转都经 setWindowIgnore */
  const windowIgnore = new Map();
  /** 每窗口「渲染端正拿着鼠标输入」标记，由渲染端经 pet:input-busy 上报 */
  const inputBusy = new Map();
  /** 新渲染端把菜单/聊天框局部矩形单独上报，避免忙碌态下整窗透明余量吞点击 */
  const inputRegions = new Map();
  /** 每窗口「光标停在余量区且非 busy」的连续时长（ms）：到点由兜底通道强制恢复穿透 */
  const offBodyMs = new Map();
  /** 每窗口上一拍的光标分区：识别「刚离开身体」，据此向渲染端补发收起悬浮提示的通知 */
  const lastPointerZone = new Map();
  /** 宠物间碰撞 broker 状态：petId -> { x, y, vx, vy, size, bottomPad } */
  const petStates = new Map();
  /** 冒烟期间暂停兜底泵：它按真实光标翻转，会干扰冒烟对渲染端通道的断言 */
  let pointerFallbackPaused = false;
  /** X 服务端不支持 SHAPE 扩展或连接不可用时置真，回退原生穿透逻辑 */
  let linuxShapeDisabled = false;

  /** 碰撞站场最多每 16ms 广播一次，位置仍由 IPC 逐帧立即提交。 */
  let petStateTimer = null;

  /** 把当前全量宠物状态广播给所有窗口（碰撞检测的共享站场）。 */
  function broadcastPetStates() {
    if (petStateTimer !== null) {
      clearTimeout(petStateTimer);
      petStateTimer = null;
    }
    const states = {};
    for (const [pid, s] of petStates) {
      states[pid] = { x: s.x, y: s.y, vx: s.vx, vy: s.vy, size: s.size, bottomPad: s.bottomPad };
    }
    for (const win of windows.values()) {
      if (!win.isDestroyed()) win.webContents.send('pet:flight-states', states);
    }
  }

  /** 记录/更新一只宠物的状态并广播。 */
  function updatePetState(petId, partial) {
    const prev = petStates.get(petId) || { x: 0, y: 0, vx: 0, vy: 0, size: 0, bottomPad: 0 };
    const next = Object.assign({}, prev, partial);
    if (petStates.has(petId) && Object.keys(next).every((key) => Object.is(next[key], prev[key]))) return;
    petStates.set(petId, next);
    // 单窗没有碰撞对象；多窗合并同一时间段内的更新，定时回调读取最新状态，保留最后一帧。
    if (windows.size < 2 || petStateTimer !== null) return;
    petStateTimer = setTimeout(broadcastPetStates, 16);
    petStateTimer.unref?.();
  }

  /** 读取 Linux/X11 窗口 XID；非 Linux 或原生 Wayland 小序号（< 0x100000）返回 0。 */
  function readWindowXid(win) {
    if (process.platform !== 'linux' || !win || win.isDestroyed()) return 0;
    const handle = win.getNativeWindowHandle?.();
    if (!Buffer.isBuffer(handle) || handle.length < 4) return 0;
    const xid = handle.readUInt32LE(0);
    return xid >= 0x100000 ? xid : 0;
  }

  /** Linux/XWayland：把 X11 ShapeInput 裁剪为「本体命中盒 + 控件矩形」；reset 清签名供下一拍 60ms 兜住异步 Configure 重置。 */
  function syncWindowShape(win, options = {}) {
    if (!win || win.isDestroyed()) return;
    if (options.bounds) winBounds.set(win.id, options.bounds);
    if (options.reset) lastShapeKey.delete(win.id);
    const xid = readWindowXid(win);
    if (!linuxPointer?.setInputShape || linuxShapeDisabled || !xid) return;
    const bounds = winBounds.get(win.id) || win.getContentBounds?.() || win.getBounds();
    const scale = Number((screen.getDisplayMatching?.(bounds) || screen.getPrimaryDisplay?.())?.scaleFactor) || 1;
    const [margins, input, busy] = [winMargins.get(win.id), inputRegions.get(win.id), !!inputBusy.get(win.id)];
    const rects = computeLinuxInputRects(bounds, { margins, input, scale, busy });
    if (rects.length === 0) return;
    const key = rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join(';');
    if (lastShapeKey.get(win.id) === key) return;
    if (!options.reset) lastShapeKey.set(win.id, key);
    void linuxPointer.setInputShape(xid, rects).then((ok) => {
      if (ok) return;
      lastShapeKey.delete(win.id);
      if (linuxShapeDisabled) return;
      linuxShapeDisabled = true;
      if (!win.isDestroyed()) setWindowIgnore(win, windowIgnore.get(win.id) !== false);
    });
  }

  /** Linux 专用：窗口映射后及失焦时重申置顶，不动全局看门狗以免打断 Windows 全屏应用。 */
  function reassertLinuxTopmost(win) {
    if (process.platform !== 'linux' || pointerFallbackPaused || !win || win.isDestroyed() || !win.isVisible()) return;
    win.setAlwaysOnTop(true, topmostLevel(process.platform));
  }

  /** GNOME/XWayland：显示前设置的工作区属性会被窗口管理器覆盖，窗口映射后需重设一次。 */
  function reassertLinuxWorkspaces(win) {
    if (process.platform !== 'linux' || pointerFallbackPaused || !win || win.isDestroyed() || !win.isVisible()) return;
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  /** 翻转整窗穿透的唯一出口：状态与镜像永远一起更新（穿透期间保留 forward）。 */
  function setWindowIgnore(win, ignore) {
    windowIgnore.set(win.id, ignore);
    if (linuxPointer?.setInputShape && !linuxShapeDisabled && readWindowXid(win) > 0) {
      syncWindowShape(win);
      return;
    }
    win.setIgnoreMouseEvents(ignore, { forward: true });
  }

  /** 桌面几何：逐屏工作区、外接矩形、主屏下标；边界判定必须走 areas 的并集而不是 hull。 */
  function deskGeometry() {
    return buildDeskGeometry(screen.getAllDisplays(), screen.getPrimaryDisplay().id, process.platform);
  }

  /** 桌面宠物列表（[{id,size,index}]）：宿主经 DSH_PET_PETS 透传；空数组表示明确不建窗。 */
  function petsFromEnv() {
    try {
      const arr = JSON.parse(process.env.DSH_PET_PETS || '');
      if (Array.isArray(arr)) {
        return arr.map((pet, index) => ({
          id: String(pet?.id ?? `pet-${index}`),
          size: Number(pet?.size) > 0 ? Number(pet.size) : 462,
          index,
        }));
      }
    } catch {
      /* fallthrough */
    }
    return [{ id: 'main', size: 462, index: 0 }];
  }

  /** 窗口初始尺寸 = 宠物包围盒 + 四周外扩余量；渲染端首帧会按真实配置精确覆盖。 */
  function petWindowSize(size) {
    const height = (size * 9) / 16;
    const bottomPad = (size * (9 / 16) * (360 - 330)) / 360;
    const m = Math.round(size * 0.5);
    return { width: Math.round(size) + m * 2, height: Math.round(height + bottomPad) + m * 2 };
  }

  /** 单次重申（幂等）：show 的异步重建路径与看门狗共用。 */
  function reassertTaskbar(win) {
    if (!win || win.isDestroyed() || showInTaskbarEnabled()) return;
    win.setSkipTaskbar(true);
  }

  /**
   * Linux 的重申：Electron 的 skipTaskbar 在 Linux 上不生效，改走 X11 EWMH。
   * `dsh web` 拉起的 helper 不带 DISPLAY 环境变量（electron 自己也默认连 :0），
   * 所以这里只看平台，由 x11-taskbar 决定连哪里；失败静默——摘不掉任务栏图标不该影响桌宠本体。
   */
  function reassertTaskbarX11(win) {
    if (!win || win.isDestroyed()) return;
    try {
      const xid = win.getNativeWindowHandle().readUInt32LE(0);
      void applySkipTaskbar({ xid });
    } catch {
      /* 拿不到原生句柄：退化成「有任务栏图标」的旧行为 */
    }
  }

  /**
   * 把窗口从任务栏摘掉：show 后 Shell 会异步重建按钮，紧跟一次 0ms 的第二次调用才算数。
   * Linux 没有这次重建，且 skipTaskbar 无效，整条分支交给 X11 模块；但 Electron 45 起
   * show/ready-to-show 早于 X11 窗口真正映射，映射前发的 EWMH 消息会被 KWin 在 map 时覆盖，
   * 所以首次之后 0ms（让出当前 tick）与 100ms（等窗口管理器接管）各补一次。
   */
  function keepOffTaskbar(win) {
    if (showInTaskbarEnabled()) return;
    if (process.platform === 'linux') {
      reassertTaskbarX11(win);
      setTimeout(() => reassertTaskbarX11(win), 0);
      setTimeout(() => reassertTaskbarX11(win), 100);
      return;
    }
    reassertTaskbar(win);
    setTimeout(() => reassertTaskbar(win), 0);
  }

  /** 看门狗定时器句柄；null 表示未启动。 */
  let taskbarWatchdogTimer = null;

  /** 启动任务栏看门狗：仅 Windows 且总开关开启；重复调用无副作用。 */
  function startTaskbarWatchdog() {
    if (
      taskbarWatchdogTimer ||
      showInTaskbarEnabled() ||
      !shouldRunTaskbarWatchdog(process.platform, taskbarWatchdogEnabled)
    )
      return;
    taskbarWatchdogTimer = setInterval(() => {
      for (const win of windows.values()) reassertTaskbar(win);
    }, TASKBAR_WATCHDOG_TICK_MS);
    taskbarWatchdogTimer.unref?.();
  }

  /** 停止看门狗：进程退出前调用，避免定时器拖住退出。 */
  function stopTaskbarWatchdog() {
    if (!taskbarWatchdogTimer) return;
    clearInterval(taskbarWatchdogTimer);
    taskbarWatchdogTimer = null;
  }

  /** 穿透兜底泵：正规翻转链路只有 forward 鼠标钩子，它在 Windows 上可能静默失效。 */
  function startPointerFallback(win) {
    const pointerTimer = setInterval(() => {
      if (pointerFallbackPaused || win.isDestroyed()) return;
      const bounds = win.getBounds();
      if (bounds.width < 8 || bounds.height < 8) return; // 尺寸还没落定（首帧上报前）
      if (!lastShapeKey.has(win.id)) syncWindowShape(win);
      const ignoring = windowIgnore.get(win.id) !== false;
      const busy = inputBusy.get(win.id) === true;
      const point = dpi.currentPointer();
      const margin = winMargins.get(win.id);
      const zone = pointerZone(bounds, point, margin);
      // 提示只在渲染端的 mousemove 里收起；宠物自己走开或窗口被别的窗口接走时没有 mousemove，
      // 由这一拍补发通知。busy（拖拽/菜单/弹窗）期间提示本就不该显示，不发，免得松手瞬间误收。
      const prevZone = lastPointerZone.get(win.id);
      lastPointerZone.set(win.id, zone);
      if (!busy && leavesBody(prevZone, zone)) win.webContents.send('pet:pointer-left');
      const nextMs = !busy && zone === 'margin' ? (offBodyMs.get(win.id) ?? 0) + POINTER_POLL_MS : 0;
      offBodyMs.set(win.id, nextMs);
      const next = decideWindowIgnore(bounds, point, ignoring, busy, nextMs, inputRegions.get(win.id), margin);
      if (next !== ignoring) setWindowIgnore(win, next);
    }, POINTER_POLL_MS);
    return () => clearInterval(pointerTimer);
  }

  /** 置顶看门狗：WS_EX_TOPMOST 位还在不代表真的在置顶带，低频重钉一次（总开关见 TOPMOST_WATCHDOG_ENABLED）。 */
  function startTopmostWatchdog(win) {
    let lastTopmostAssertMs = Date.now();
    const topmostTimer = setInterval(() => {
      const nowMs = Date.now();
      const due = shouldReassertTopmost(
        {
          nowMs,
          lastAssertMs: lastTopmostAssertMs,
          destroyed: win.isDestroyed(),
          visible: win.isVisible(),
          paused: pointerFallbackPaused,
        },
        TOPMOST_WATCHDOG_ENABLED,
      );
      if (!due) return;
      lastTopmostAssertMs = nowMs;
      win.setAlwaysOnTop(true, topmostLevel(process.platform));
    }, TOPMOST_WATCHDOG_TICK_MS);
    return () => clearInterval(topmostTimer);
  }

  /** 建窗口时的固定参数（与渲染端约定的透明小窗，是否置顶由全局开关决定）。 */
  function windowOptions(size, area, alwaysOnTop, showInTaskbar) {
    return {
      ...size,
      x: area.x, // 初始左上角；renderer 首帧按配置角落/位置校正
      y: area.y,
      show: false,
      useContentSize: true,
      // macOS 默认会把已显示窗口的 y 钳到菜单栏下沿；局部画布的透明余量必须允许伸出屏幕
      enableLargerThanScreen: true,
      transparent: true,
      frame: false,
      alwaysOnTop,
      skipTaskbar: !showInTaskbar,
      // 任务栏按钮万一还是冒出来（唤醒后重建），至少显示宠物图标而不是 Electron 默认原子图
      icon: path.join(helperDir, '..', '..', 'assets', 'logo.png'),
      resizable: false,
      hasShadow: false,
      // 可聚焦：对话输入框/菜单需要焦点才能打字；显示用 showInactive()，不打断其它应用
      focusable: true,
      webPreferences: {
        preload: path.join(helperDir, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        paintWhenInitiallyHidden: false,
        spellcheck: false,
      },
    };
  }

  /** 一只宠物一个窗口；返回窗口，泵与清理都在这里装好。 */
  function createPetWindow(pet, geo, scale, alwaysOnTop, showInTaskbar) {
    const win = new BrowserWindow(windowOptions(petWindowSize(pet.size * scale), geo.hull, alwaysOnTop, showInTaskbar));
    if (alwaysOnTop) {
      win.setAlwaysOnTop(true, topmostLevel(process.platform));
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
    // 被遮挡的窗口默认暂停渲染，表现成「消失」；关掉后台节流让它持续渲染
    win.webContents.setBackgroundThrottling(false);
    // 屏蔽 Electron 默认右键菜单：右键菜单由渲染端统一自绘，绝无双菜单
    win.webContents.on('context-menu', (event) => event.preventDefault());
    // 页面级缩放与渲染端 CONFIG.scale 同源；show:false 的窗口 zoomFactor 不生效，须加载后设置
    win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(scale));
    setWindowIgnore(win, true);
    /**
     * Windows 10 的非置顶透明分层窗首次显示会被合成成一整块白色，直到一次分层属性变化迫使 DWM 重合成。
     * 走穿透的唯一出口翻转再恢复，最终状态不变；默认置顶与其它平台不做这次额外切换。
     */
    const refreshWindowsLayeredWindow = () => {
      if (process.platform !== 'win32' || alwaysOnTop || win.isDestroyed()) return;
      const ignoring = windowIgnore.get(win.id) !== false;
      setWindowIgnore(win, !ignoring);
      setWindowIgnore(win, ignoring);
    };
    const showPetWindow = () => {
      win.showInactive();
      refreshWindowsLayeredWindow();
    };
    const resyncShape = () => syncWindowShape(win, { reset: true });
    const resyncAndTopmost = () => {
      resyncShape();
      if (alwaysOnTop) reassertLinuxTopmost(win);
    };
    win.on('show', () => {
      keepOffTaskbar(win);
      resyncAndTopmost();
      if (alwaysOnTop) reassertLinuxWorkspaces(win);
    });
    win.on('blur', resyncAndTopmost);
    win.on('restore', resyncAndTopmost);
    if (readWindowXid(win) > 0) {
      win.on('move', resyncShape);
      win.on('resize', resyncShape);
      win.on('focus', resyncShape);
    }
    win.once('ready-to-show', () => {
      keepOffTaskbar(win);
      showPetWindow();
    });
    // 兜底显示：paintWhenInitiallyHidden:false 时可能不产出首帧，ready-to-show 永不触发
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!win.isDestroyed() && !win.isVisible()) showPetWindow();
      }, 400);
    });
    const stopPointerFallback = startPointerFallback(win);
    const stopTopmostWatchdog = alwaysOnTop ? startTopmostWatchdog(win) : () => {};
    win.on('closed', () => {
      stopPointerFallback();
      stopTopmostWatchdog();
      windows.delete(pet.id);
      petStates.delete(pet.id);
      broadcastPetStates();
      lastRequestedBounds.delete(win.id);
      winBounds.delete(win.id);
      lastShapeKey.delete(win.id);
      winMargins.delete(win.id);
      windowIgnore.delete(win.id);
      inputBusy.delete(win.id);
      inputRegions.delete(win.id);
      offBodyMs.delete(win.id);
      lastPointerZone.delete(win.id);
    });
    win.loadFile(path.join(helperDir, 'index.html'), { query: windowQuery(pet, geo, scale) }).catch((error) => {
      console.error(`[dsh-pet-desktop-helper] page load failed (${pet.id}):`, error);
      win.destroy();
    });
    return win;
  }

  /** 渲染端首帧需要的全部参数：几何逐屏注入，运行期变化再经 pet:displays 推送。 */
  function windowQuery(pet, geo, scale) {
    return {
      configUrl: process.env.DSH_PET_CONFIG_URL || 'http://127.0.0.1:3080/dsh-pet-7340/config',
      bridge: isBridge ? '1' : '0',
      openTarget,
      scale: String(scale),
      petIndex: String(pet.index),
      workAreaW: String(geo.hull.width),
      workAreaH: String(geo.hull.height),
      workAreaX: String(geo.hull.x),
      workAreaY: String(geo.hull.y),
      areas: JSON.stringify(geo.areas),
      workAreas: JSON.stringify(geo.workAreas),
      topInsetRatio: String(geo.topInsetRatio),
      panels: JSON.stringify(geo.panels),
      primaryIndex: String(geo.primaryIndex),
      // 异缩放相邻屏之间的竖直接缝（屏幕坐标）：渲染端收掉面向接缝的余量，避免窗口骑缝
      // 导致 macOS/Windows 逐次翻转 backing scale（整窗瞬移，issue #403）
      scaleSeams: JSON.stringify(geo.scaleSeams || []),
      // X11 的窗口管理器把普通窗口钳在工作区内，窗口探不出屏幕；Windows / macOS 没这个限制。
      // 渲染端据此决定要不要把钳掉的量转成本体在窗口内的偏移（见 fitWindow）。
      isWindowClampedToWorkArea: process.platform === 'linux' ? '1' : '0',
    };
  }

  /** 按 DSH_PET_PETS 建齐所有窗口。 */
  function createPetWindows() {
    const geo = deskGeometry();
    const scale = dpi.petScale();
    const alwaysOnTop = alwaysOnTopEnabled();
    const showInTaskbar = showInTaskbarEnabled();
    for (const pet of petsFromEnv()) windows.set(pet.id, createPetWindow(pet, geo, scale, alwaysOnTop, showInTaskbar));
    startTaskbarWatchdog();
  }

  /**
   * 关掉当前全部宠物窗口。
   *
   * 不先关掉的话旧窗口会留在桌面上（Map 里被覆盖的只是引用）。两种模式都调它：应用模式改显示
   * 位置时重建一次，主屏缩放自查发现缓存过期时也重建一次。
   */
  function closeAllPetWindows() {
    for (const win of windows.values()) {
      try {
        win.destroy();
      } catch (e) {
        console.error('[dsh-pet-desktop-helper] window destroy failed:', String(e && e.message ? e.message : e));
      }
    }
    windows.clear();
    petStates.clear();
    if (petStateTimer !== null) {
      clearTimeout(petStateTimer);
      petStateTimer = null;
    }
  }

  return {
    state: { windows, lastRequestedBounds, winMargins, windowIgnore, inputBusy, inputRegions, offBodyMs, petStates },
    create: createPetWindows,
    closeAll: closeAllPetWindows,
    geometry: deskGeometry,
    setWindowIgnore,
    syncWindowShape,
    updatePetState,
    broadcastPetStates,
    keepOffTaskbar,
    stopTaskbarWatchdog,
    setPointerFallbackPaused: (paused) => {
      pointerFallbackPaused = paused;
    },
  };
}

module.exports = { createWindows };
