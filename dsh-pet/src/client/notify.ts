/**
 * 系统通知引擎（浏览器半侧）：消费宿主生成的通知帧，按「聚焦不弹」发系统级 toast；
 * `main.notifyWhenFocused` 打开时不再做这道判断。
 * 这是独立于宠物的能力，只随 DSH 网页端走——桌面模式不做宠物无关的功能。
 * 不负责产生帧：宿主监听 DSH 事件并写进 `/state`，容器统一轮询发现 counter 变化后调 `notifyFromFrame`；
 * 中断 / 活动门等过滤也已在宿主侧完成。
 * 依赖 shared/notify.ts 的帧到文案映射、成品配置的 `main.notificationsEnabled` 总开关，
 * 以及 app.ts 注入的会话跳转与命名服务（取不到时只降级，不影响弹窗）。
 * @module dsh-pet/src/client/notify
 */

import { clip, frameToToast, NOTIFY_ICONS as ICON_NAMES, type NotifyFrame } from '../shared/notify.ts';
import { ROUTE_PATH } from '../shared/constants.ts';

let pageVisible = typeof document !== 'undefined' && !document.hidden;
let pageFocused = typeof document !== 'undefined' && document.hasFocus();

function refreshVisible(): void {
  pageVisible = !document.hidden;
}
function refreshFocused(): void {
  pageFocused = document.hasFocus();
}

/** 注册聚焦与可见性监听，返回解绑函数。 */
function initFocusTracking(): () => void {
  if (typeof document === 'undefined') return () => {};
  document.addEventListener('visibilitychange', refreshVisible);
  window.addEventListener('focus', refreshFocused);
  window.addEventListener('blur', refreshFocused);
  return () => {
    document.removeEventListener('visibilitychange', refreshVisible);
    window.removeEventListener('focus', refreshFocused);
    window.removeEventListener('blur', refreshFocused);
  };
}

/** 用户是否在看本页（页面可见且持有焦点）。
 *  系统通知与工作状态播报共用这一条：用户在看就不打扰，走开了才提醒。
 *  {@link isNotifyWhenFocused} 打开时调用方不再走这条路。 */
export function isPageActive(): boolean {
  return pageVisible && pageFocused;
}

/**
 * 这一次要不要提醒。
 *
 * 总开关由调用方先判（系统通知与工作状态播报各有一个）；这里只回答「前台提醒」这一层：
 * 打开就提醒，关闭时只在用户走开 / 页面不可见时才提醒。
 *
 * @param whenFocused - 成品配置的 `main.notifyWhenFocused`。
 * @param pageActive - 用户是否正看着本页（{@link isPageActive}）。
 * @returns 该提醒时为 true。
 */
export function shouldRemind(whenFocused: boolean, pageActive: boolean): boolean {
  return whenFocused || !pageActive;
}

/** 图标 URL；pic 路由由宿主提供（`assets/pic` → `/dsh-pet-7340/pic/<file>`）。 */
const PIC = (name: string): string => `${ROUTE_PATH}/pic/${name}.png`;

/** 图标 URL 表；文件名以 shared 为单一来源，设置页的测试通知也用它。 */
export const NOTIFY_ICONS = {
  done: PIC(ICON_NAMES.done),
  error: PIC(ICON_NAMES.error),
  truncated: PIC(ICON_NAMES.truncated),
  approval: PIC(ICON_NAMES.approval),
  question: PIC(ICON_NAMES.question),
  test: PIC(ICON_NAMES.test),
} as const;

/** 当前生效的总开关；运行中可被 reloadNotifications 更新，设置页保存后即时生效。 */
let notifyEnabled = true;

/** 前台聚焦时是否也提醒；同样由 reloadNotifications 更新，缺键按 false。 */
let notifyWhenFocused = false;

/** 前台聚焦时是否也提醒；系统通知与工作状态播报共用这一条。 */
export function isNotifyWhenFocused(): boolean {
  return notifyWhenFocused;
}

/** 会话跳转与命名：由 app.ts 注入，取不到服务时退化为不跳会话、不认会话名。 */
export interface SessionNavigator {
  openSession(sessionId: string): void;
  /** 该会话的显示名（通知标题用）；没有名字、会话不在列表里或取不到时返回 undefined。 */
  sessionTitle?(sessionId: string): string | undefined;
}

/** 当前生效的会话跳转器（app.ts 注入；旧版 DSH 没有 uiWorkspace 时为 undefined）。 */
let sessionNavigator: SessionNavigator | undefined;

/**
 * 取某条会话的显示名（通知标题用）。
 *
 * @param navigator - app.ts 注入的会话服务；旧版 DSH 可能整个缺失。
 * @param sessionId - 帧携带的会话 id；缺失时连查询都不做。
 * @returns 会话名；没有注入器、服务没有该能力或查询抛错时返回 undefined，调用方回落固定文案。
 */
export function sessionTitleFrom(
  navigator: SessionNavigator | undefined,
  sessionId: string | undefined,
): string | undefined {
  if (sessionId === undefined) return undefined;
  try {
    return navigator?.sessionTitle?.(sessionId);
  } catch {
    // 宿主 store 的 getSnapshot 在首屏列表仍 pending 时可能抛；取不到名字只回落标题，绝不能连累弹窗。
    return undefined;
  }
}

/**
 * 切到指定会话，并把窗口叫到前台。
 *
 * 先切会话再叫窗口，用户看到窗口的那一刻就是目标会话。桌面宿主走 `/reveal`（经 shell 转发
 * `dsh://open`）；浏览器宿主没有激活窗口的权限，改为请宿主走 `/focus-browser`（X11 EWMH /
 * KDE KWin）——两条都只在对应形态下发，浏览器里再导航 `dsh://` 只会弹拦截框。
 * 宿主侧实现见 `POST /reveal`（{@link ../../host/reveal.ts}）与 `POST /focus-browser`
 * （{@link ../../host/focus-browser.ts}）。
 *
 * @param sessionId - 目标会话；缺省只尝试叫窗口。会话已删或服务缺失时静默跳过切换。
 */
export function jumpToSession(sessionId?: string): void {
  if (sessionId !== undefined) {
    // 跳转失败（会话已删 / 旧版没有该服务）绝不能连累「把窗口叫回来」那条腿。
    try {
      sessionNavigator?.openSession(sessionId);
    } catch {
      /* 不跳会话而已，继续叫窗口。 */
    }
  }
  window.focus();
  if (!/electron/i.test(navigator.userAgent)) {
    // 浏览器宿主没有激活窗口的权限（Wayland 不给跨应用激活）：交给跑在桌面会话里的宿主进程，
    // 它走 X11 EWMH / KDE KWin 把浏览器窗口叫到前台。失败静默——会话已经切好，不连累点击本身。
    void fetch(ROUTE_PATH + '/focus-browser', { method: 'POST' }).catch(() => {});
    return;
  }
  // 叫窗口走宿主侧 `/reveal`：宿主用 explorer 转发 dsh://open，前台权限由系统 shell 转交，
  // 被别的窗口盖住时也带得起来（页内直连 `dsh://` 只有最小化场景有效）。
  void fetch(ROUTE_PATH + '/reveal', { method: 'POST' })
    .then(async (response) => {
      const body: unknown = await response.json().catch(() => undefined);
      if (!revealSucceeded(response.status, body)) openProtocolFrame();
    })
    // 网络层失败或旧版宿主没有这个路由：一样退回页内深链，至少把最小化的窗口叫回来。
    .catch(() => openProtocolFrame());
}

/**
 * `/reveal` 的应答是否算「窗口已（被）唤起」。
 *
 * 宿主把「本该做但没做成」也回 200（`revealed:false`，例如 spawn 失败），所以不能只看 `ok`：
 * 只看状态码会把失败当成成功，连页内深链兜底都不走。
 *
 * @param status - HTTP 状态码。
 * @param body - 已解析的 JSON；解析失败时传 `undefined`。
 * @returns 仅当 2xx 且 `revealed === true` 时为 true。
 */
export function revealSucceeded(status: number, body: unknown): boolean {
  if (status < 200 || status >= 300) return false;
  return typeof body === 'object' && body !== null && (body as { revealed?: unknown }).revealed === true;
}

/** 页内深链兜底：隐藏 iframe 导航 `dsh://open`，由协议拉起宿主第二实例（只对最小化有效）。 */
function openProtocolFrame(): void {
  const frame = document.createElement('iframe');
  frame.style.display = 'none';
  frame.src = 'dsh://open';
  document.body.append(frame);
  setTimeout(() => frame.remove(), 1000);
}

/** 点通知：收起弹窗并跳到它指的那条会话（跳转细化见 {@link jumpToSession}）。 */
export function wireNotificationClick(n: Notification, sessionId?: string): void {
  n.onclick = () => {
    n.close();
    jumpToSession(sessionId);
  };
}

/** 发一条系统通知；总开关关闭、环境不支持、未授权或本页正在看时静默跳过。
 * 日志只在门之后记录：被拦下的触发不产生「弹窗」日志。 */
function toast(title: string, body?: string, icon?: string, sessionId?: string): void {
  if (!notifyEnabled) return;
  // 开关关着时维持「聚焦不打扰」；打开后照常弹，不再看页面是否活跃。
  if (!shouldRemind(notifyWhenFocused, isPageActive())) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  console.log('[dsh-pet] 【弹窗】' + title + (body ? '：' + body : ''));
  try {
    const opts: NotificationOptions = {};
    if (body) opts.body = clip(body);
    if (icon) opts.icon = icon;
    // 点击行为与真实事件通知共用 wireNotificationClick；图标加载失败只降级为无图标，不会关闭弹窗。
    const n = new Notification(title, opts);
    wireNotificationClick(n, sessionId);
  } catch {
    /* 个别桌面壳在构造时抛错：忽略，不打断业务。 */
  }
}

/**
 * 帧 → toast 并发出；未知帧静默跳过，帧里的 sessionId 一并透传给点击行为。
 * 标题优先用会话名：同一个宿主上可以并行跑多条会话，通知里必须能认出是哪一条回来了。
 */
function toastFrame(frame: NotifyFrame): void {
  const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : undefined;
  const t = frameToToast(frame, sessionTitleFrom(sessionNavigator, sessionId));
  if (!t) return;
  toast(t.title, t.body, PIC(t.icon), sessionId);
}

/** 申请通知权限的结果；失败时带原因与可选文案，供设置页红字展示。 */
export type PermissionResult =
  { ok: true } | { ok: false; reason: 'unsupported' | 'denied' | 'rejected' | 'error'; message?: string };

/**
 * 申请浏览器通知权限，必须在用户手势（点击）下调用，否则可能被静默压制。
 * 失败原因：`unsupported` 无 Notification、`denied` 已被阻止、`rejected` 询问时选了阻止、`error` 申请异常。
 */
export async function requestNotificationPermission(): Promise<PermissionResult> {
  if (typeof Notification === 'undefined') return { ok: false, reason: 'unsupported' };
  if (Notification.permission === 'granted') return { ok: true };
  if (Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  try {
    const p = await Notification.requestPermission();
    if (p === 'granted') return { ok: true };
    if (p === 'denied') return { ok: false, reason: 'rejected' };
    // 弹窗被直接关掉 / 未选择：浏览器仍是 default。
    return { ok: false, reason: 'error', message: '权限未授予（' + p + '）' };
  } catch (e) {
    return { ok: false, reason: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}

/** 读两个通知开关（成品配置 main 条目）；拉取或解析失败时按「总开关开启、不额外提醒」处理，不阻塞。 */
async function readNotifySettings(): Promise<{ enabled: boolean; whenFocused: boolean }> {
  try {
    const r = await fetch(ROUTE_PATH + '/config');
    if (!r.ok) return { enabled: true, whenFocused: false };
    const d = (await r.json().catch(() => null)) as { main?: Record<string, unknown> } | null;
    const main = d?.main;
    return {
      enabled: typeof main?.notificationsEnabled === 'boolean' ? main.notificationsEnabled : true,
      whenFocused: main?.notifyWhenFocused === true,
    };
  } catch {
    return { enabled: true, whenFocused: false };
  }
}

/** 重读两个开关（设置页保存开关后调用）；之后新触发的通知按新值执行，无需刷新页面。 */
export async function reloadNotifications(): Promise<void> {
  const settings = await readNotifySettings();
  notifyEnabled = settings.enabled;
  notifyWhenFocused = settings.whenFocused;
}

/** 一帧通知 → toast；由容器统一轮询 `/state` 发现 `sections.notify` 变化后调用。 */
export function notifyFromFrame(frame: unknown): void {
  toastFrame(frame as NotifyFrame);
}

/**
 * 初始化通知引擎：记住会话跳转器、读总开关、兜底申请权限并跟踪页面聚焦；不做轮询。
 * @param navigator - 会话跳转与命名服务；不传时点击只叫窗口、标题回落固定文案。
 * @returns 释放函数，摘掉聚焦监听。
 */
export function initNotify(navigator?: SessionNavigator): () => void {
  sessionNavigator = navigator;
  // 总开关读成品配置（拉取失败不阻塞，默认开启）；之后由设置页保存后 reloadNotifications 重读。
  void readNotifySettings().then((settings) => {
    notifyEnabled = settings.enabled;
    notifyWhenFocused = settings.whenFocused;
    if (typeof Notification !== 'undefined' && settings.enabled && Notification.permission === 'default') {
      // 兜底申请；无手势时浏览器可能压制，真正的申请在设置页开关或按钮点击处。
      void requestNotificationPermission();
    }
  });
  return initFocusTracking();
}
