/**
 * Web 端「指定位置」选点层：全屏接管一次鼠标，左键选点后调用 `/position`，右键取消。
 * 不负责菜单与启动门禁；不依赖 React。close 后移除节点与监听，并且只通知一次 onClose。
 * @module dsh-pet/src/client/pet/card/position-picker
 */
import { ROUTE_PATH } from '../../../shared/constants.ts';

/** 失败提示的停留时长（毫秒）。 */
const PICK_ERROR_MS = 3200;

/** 视口像素 → 宠物中心的归一化坐标。 */
export interface PickPositionPoint {
  x: number;
  y: number;
}

/** 一次位置请求的结果；失败时带可显示的 message。 */
export interface PickPositionResult {
  ok: boolean;
  message?: string;
}

/** 选点请求使用的 fetch 形状；测试可注入替身。 */
export type PickPositionFetcher = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * 把视口像素坐标换成宠物中心的归一化坐标（0~1）。
 *
 * @param clientX - 点击的视口横坐标（px）。
 * @param clientY - 点击的视口纵坐标（px）。
 * @param width - 视口宽度（px）。
 * @param height - 视口高度（px）。
 */
export function pickPositionPoint(clientX: number, clientY: number, width: number, height: number): PickPositionPoint {
  const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
  return {
    x: width > 0 ? clamp01(clientX / width) : 0.5,
    y: height > 0 ? clamp01(clientY / height) : 0.5,
  };
}

/**
 * 发一次「指定位置」：line 模式 + 当前宠物移动池随机动画，目标使用视口归一化中心坐标。
 *
 * @param petId - 目标宠物 id。
 * @param point - 点击位置的归一化中心坐标。
 * @param fetcher - fetch 实现；缺省全局 fetch。
 */
export async function sendPickPosition(
  petId: string,
  point: PickPositionPoint,
  fetcher: PickPositionFetcher = fetch,
): Promise<PickPositionResult> {
  const url = ROUTE_PATH + '/position?pet=' + encodeURIComponent(petId) + '&surface=web';
  try {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ x: point.x, y: point.y, mode: 'line', anim: 'random' }),
    });
    const data = (await response.json().catch(() => null)) as {
      ok?: unknown;
      reason?: unknown;
      message?: unknown;
    } | null;
    if (response.ok && data?.ok === true) return { ok: true };
    const reason =
      data && typeof data.message === 'string' && data.message
        ? data.message
        : data && typeof data.reason === 'string' && data.reason
          ? data.reason
          : 'HTTP ' + response.status;
    return { ok: false, message: reason };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/** 选点层的启动参数。 */
export interface PositionPickerOptions {
  /** 目标宠物 id。 */
  petId: string;
  /** 选点层关闭时调用；可能因左键确认、右键取消或外部卸载触发。 */
  onClose?: () => void;
  /** 选点失败提示；用于调用方日志或测试观察，不需要时留空。 */
  onError?: (message: string) => void;
  /** 测试注入：默认全局 document。 */
  doc?: Document;
  /** 测试注入：默认全局 window。 */
  win?: Window;
  /** 测试注入：默认全局 fetch。 */
  fetcher?: PickPositionFetcher;
}

/** 已挂载的选点层句柄。 */
export interface PositionPicker {
  /** 选点层根节点。 */
  el: HTMLElement;
  /** 关闭并清理；重复调用无副作用。 */
  close: () => void;
}

/**
 * 挂载一次性的指定位置选点层。
 *
 * @param options - 目标宠物、初始光标位置与可注入依赖。
 * @returns 可随时关闭的句柄。
 */
export function mountPositionPicker(options: PositionPickerOptions): PositionPicker {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const fetcher = options.fetcher ?? fetch;
  const root = doc.createElement('div');
  root.className = 'dsh-pet-pick';
  root.setAttribute('role', 'presentation');
  root.setAttribute('aria-label', '选择桌宠要去的位置：左键确认，右键取消');

  let closed = false;
  let sending = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    root.removeEventListener('click', onClick);
    root.removeEventListener('contextmenu', onCancel);
    root.remove();
    options.onClose?.();
  };

  const showError = (message: string): void => {
    const toast = doc.createElement('div');
    toast.className = 'dsh-pet-pick-toast';
    toast.textContent = '指定位置失败：' + message;
    doc.body.appendChild(toast);
    win.setTimeout(() => toast.remove(), PICK_ERROR_MS);
  };

  const onClick = (event: MouseEvent): void => {
    if (event.button !== 0 || sending) return;
    sending = true;
    event.preventDefault();
    event.stopPropagation();
    const point = pickPositionPoint(event.clientX, event.clientY, win.innerWidth, win.innerHeight);
    close();
    void sendPickPosition(options.petId, point, fetcher).then((result) => {
      if (result.ok) return;
      const message = result.message ?? '未知错误';
      options.onError?.(message);
      showError(message);
    });
  };

  const onCancel = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    close();
  };

  root.addEventListener('click', onClick);
  root.addEventListener('contextmenu', onCancel);
  doc.body.appendChild(root);

  return { el: root, close };
}
