/**
 * 浏览器半侧的可见性上报：页面可见/隐藏时告诉宿主，后台碎碎念与梦话据此暂停。
 *
 * 只负责「什么时候发、发什么」；请求实现由调用方注入（app 里是 fetch，测试里是数组）。
 * 心跳与 visibilitychange 双保险：页面隐藏会立刻发一次 false，随后定时器即使被后台节流，
 * 宿主也会在 TTL 后把这条登记判为过期；重新可见时立刻发 true，不用等下一拍。
 *
 * @module dsh-pet/src/client/presence
 */

/** 上报体：与宿主 /presence 的入参同构。 */
export interface PresenceBody {
  /** 本次页面生命周期的随机 id；多标签页互不覆盖。 */
  readonly client: string;
  /** 浏览器 overlay 固定 web；桌面 Helper 自己上报 desktop。 */
  readonly surface: 'web';
  /** 当前是否可见。 */
  readonly visible: boolean;
}

/** 可注入的 DOM 能力：默认取全局 document/window，测试传假对象。 */
export interface PresenceDom {
  readonly visibilityState?: string;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** 安装参数。 */
export interface PresenceReporterOptions {
  /** 发送一次上报；keepalive 用于 pagehide（页面正在卸载）。 */
  post: (body: PresenceBody, keepalive: boolean) => void;
  /** 心跳间隔（ms），默认 30s。 */
  intervalMs?: number;
  /** 文档对象；缺省取全局 document，取不到则不安装。 */
  doc?: PresenceDom;
  /** 窗口对象（pagehide）；缺省取全局 window。 */
  win?: PresenceDom;
  /** 随机 id 生成器；缺省用 crypto.randomUUID 或 Math.random。 */
  makeId?: () => string;
}

/** 默认心跳间隔：宿主 TTL 90s，30s 一拍留两次余量。 */
export const PRESENCE_INTERVAL_MS = 30_000;

/**
 * 造一个随机 client id。
 *
 * @returns 页面生命周期内稳定的 id。
 */
function defaultId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  return 'web-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * 安装可见性上报，返回清理函数。
 *
 * @param options - 发送实现、DOM 与心跳参数。
 * @returns 卸载时调用：摘监听、停心跳、发一次不可见。
 */
export function installPresenceReporter(options: PresenceReporterOptions): () => void {
  const doc = options.doc ?? (typeof document === 'undefined' ? undefined : (document as unknown as PresenceDom));
  if (doc === undefined) return () => {};
  const win = options.win ?? (typeof window === 'undefined' ? undefined : (window as unknown as PresenceDom));
  const id = (options.makeId ?? defaultId)();
  const intervalMs = options.intervalMs ?? PRESENCE_INTERVAL_MS;
  /** 当前是否可见：只有明确的 hidden 才算不可见（prerender 等状态按可见处理）。 */
  const visibleNow = (): boolean => doc.visibilityState !== 'hidden';
  const send = (visible: boolean, keepalive = false): void => {
    options.post({ client: id, surface: 'web', visible }, keepalive);
  };

  send(visibleNow());
  const onVisibility = (): void => send(visibleNow());
  const onHide = (): void => send(false, true);
  doc.addEventListener('visibilitychange', onVisibility);
  win?.addEventListener('pagehide', onHide);
  const timer = setInterval(() => send(visibleNow()), intervalMs);

  return () => {
    clearInterval(timer);
    doc.removeEventListener('visibilitychange', onVisibility);
    win?.removeEventListener('pagehide', onHide);
    // 卸载（插件禁用/页面卸载）时补一次不可见，尽快让宿主停止后台生成；失败也无所谓，TTL 会兜底。
    send(false, true);
  };
}
