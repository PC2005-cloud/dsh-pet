/**
 * 页面可见性回执：按事件与心跳把「这个 DSH 页面是否被看见」报给宿主，
 * 宿主据此决定自动碎碎念与梦话要不要停口（不可见时不调模型，省 token）。
 *
 * 只在 DSH 页面里跑：桌宠自己的透明小窗加载的是 runtime/electron-helper 那套渲染页，不含本模块。
 * 不判断宠物、也不看窗口焦点——页面隐藏就算没人看；漏报全部由宿主 60s TTL 兜底。
 * @module dsh-pet/src/client/visibility-report
 */
import { ROUTE_PATH } from '../shared/constants.ts';
import { postAction } from '../shared/state.ts';

/** 心跳间隔（ms）：宿主可见性有效期 60s 是它的 3 倍，改这里必须同步看 host/page-visibility。 */
export const VISIBILITY_HEARTBEAT_MS = 20_000;

/** 触发一次判定的可见性事件。 */
export type VisibilityEvent = 'load' | 'visibility' | 'pagehide' | 'pageshow' | 'resume' | 'freeze';

/** 一次事件该做什么。 */
export interface VisibilityAction {
  /** 这次要上报的值。 */
  readonly visible: boolean;
  /** 心跳动作：起表（可见）或停表（不可见）。 */
  readonly heartbeat: 'start' | 'stop';
}

/** 一次上报的请求形状。 */
export interface VisibilityReportRequest {
  readonly url: string;
  readonly body: { readonly visible: boolean };
}

/**
 * 拼上报请求。
 *
 * @param visible - 页面此刻是否被看见。
 * @returns 可直接交给 `postAction` 的地址与请求体；不带 pet / surface，这是页面级的。
 */
export function visibilityReportRequest(visible: boolean): VisibilityReportRequest {
  return { url: ROUTE_PATH + '/page-visible', body: { visible } };
}

/**
 * 事件 → 上报值与心跳动作。
 *
 * `pagehide` 与 `freeze` 一律按没人看处理：这两条路径可能来不及送达，报丢了也有宿主 TTL 兜底。
 *
 * @param event - 触发判定的事件。
 * @param hidden - 此刻 `document.visibilityState === 'hidden'`。
 * @returns 要上报的可见值，以及心跳该起还是停。
 */
export function visibilityAction(event: VisibilityEvent, hidden: boolean): VisibilityAction {
  if (event === 'pagehide' || event === 'freeze') return { visible: false, heartbeat: 'stop' };
  const visible = !hidden;
  return { visible, heartbeat: visible ? 'start' : 'stop' };
}

/**
 * 启动上报：加监听、按事件起停心跳，第一次按当前状态报一次。
 *
 * @returns 清理函数（摘监听、停心跳）；插件卸载时由 `ctx.effect` 调用。
 */
export function initVisibilityReport(): () => void {
  if (typeof document === 'undefined') return () => {};

  /** 上一次真正下发的值；同值重复事件不再发，避免无意义请求。 */
  let lastSent: boolean | null = null;
  /** 是否有请求在飞。 */
  let inFlight = false;
  /** 飞行期间的最新目标值：回来再补发，保证宿主收到的顺序与页面状态一致。 */
  let queued: boolean | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  function stopHeartbeat(): void {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
  }

  function startHeartbeat(): void {
    stopHeartbeat();
    timer = setInterval(() => send(true), VISIBILITY_HEARTBEAT_MS);
  }

  /**
   * 发一次上报。
   *
   * 心跳每次都发（宿主靠最后一次的时间续期），事件路径靠 `lastSent` 去重；
   * 串行化是为了让「切走的 false」不会被一个更早发出、后到的 true 盖回去。
   */
  function send(visible: boolean): void {
    if (inFlight) {
      queued = visible;
      return;
    }
    inFlight = true;
    lastSent = visible;
    const request = visibilityReportRequest(visible);
    void postAction(request.url, request.body).finally(() => {
      inFlight = false;
      const next = queued;
      queued = null;
      if (next !== null && next !== lastSent) send(next);
    });
  }

  /** 页面卸载路径：`sendBeacon` 是唯一还能发出去的方式；没有它就退回 keepalive fetch。 */
  function sendOnUnload(): void {
    const request = visibilityReportRequest(false);
    const body = JSON.stringify(request.body);
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(request.url, new Blob([body], { type: 'application/json' }));
      return;
    }
    void fetch(request.url, {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body,
    }).catch(() => undefined);
  }

  /** 应用一次事件：先决定心跳，再决定要不要上报。 */
  function apply(event: VisibilityEvent, hidden: boolean): void {
    const action = visibilityAction(event, hidden);
    if (action.heartbeat === 'start') startHeartbeat();
    else stopHeartbeat();
    if (event === 'pagehide') {
      sendOnUnload();
      return;
    }
    // pageshow / resume 必须重发：它们多半发生在系统休眠或 BFCache 之后，宿主那边可能已经过期。
    const mustResend = event === 'pageshow' || event === 'resume';
    if (!mustResend && lastSent === action.visible) return;
    send(action.visible);
  }

  const onVisibility = (): void => apply('visibility', document.visibilityState === 'hidden');
  const onPageHide = (): void => apply('pagehide', true);
  const onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) apply('pageshow', document.visibilityState === 'hidden');
  };
  const onFreeze = (): void => apply('freeze', true);
  const onResume = (): void => apply('resume', document.visibilityState === 'hidden');

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  document.addEventListener('freeze', onFreeze);
  document.addEventListener('resume', onResume);
  // 首帧按当前状态报一次：页面本来就开在后台时也如实说「不可见」。
  apply('load', document.visibilityState === 'hidden');

  return () => {
    stopHeartbeat();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('freeze', onFreeze);
    document.removeEventListener('resume', onResume);
  };
}
