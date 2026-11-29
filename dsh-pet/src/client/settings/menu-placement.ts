/** 下拉面板的定位：下方放得下就向下开，否则翻到上方，高度夹在实际可用空间内。 */

/** 面板最大高度（px）：再高就要滚动，太矮则连「未显示」段都放不下。 */
export const PANEL_MAX_HEIGHT_PX = 432;
/** 面板与按钮的间距（px）。 */
export const PANEL_GAP_PX = 6;
/** 视口边缘留白（px）。 */
export const VIEWPORT_MARGIN_PX = 8;
/** 向下开至少需要的空间（px）：不够就改成向上翻。 */
export const MIN_SPACE_BELOW_PX = 240;

/** 触发按钮的矩形（只用得到这三个边）。 */
export interface PlacementAnchor {
  readonly top: number;
  readonly bottom: number;
  readonly right: number;
}

/** 定位结果：向下开给 `top`，向上开给 `bottom`；宽度由 CSS 决定，这里只给右边界。 */
export interface PanelPlacement {
  readonly right: number;
  readonly top: number | null;
  readonly bottom: number | null;
  readonly maxHeight: number;
}

/**
 * 算面板该往哪开。
 *
 * @param anchor - 按钮矩形（视口坐标）。
 * @param viewport - 视口尺寸。
 * @returns 定位；下方与上方都没有空间时仍返回向上开（高度会是负数，由调用方夹到最小）。
 */
export function panelPlacement(
  anchor: PlacementAnchor,
  viewport: { readonly width: number; readonly height: number },
): PanelPlacement {
  const spaceBelow = viewport.height - anchor.bottom - PANEL_GAP_PX - VIEWPORT_MARGIN_PX;
  const spaceAbove = anchor.top - PANEL_GAP_PX - VIEWPORT_MARGIN_PX;
  const right = Math.max(VIEWPORT_MARGIN_PX, viewport.width - anchor.right);
  if (spaceBelow >= MIN_SPACE_BELOW_PX || spaceBelow >= spaceAbove) {
    return {
      right,
      top: anchor.bottom + PANEL_GAP_PX,
      bottom: null,
      maxHeight: Math.max(0, Math.min(PANEL_MAX_HEIGHT_PX, spaceBelow)),
    };
  }
  return {
    right,
    top: null,
    bottom: viewport.height - anchor.top + PANEL_GAP_PX,
    maxHeight: Math.max(0, Math.min(PANEL_MAX_HEIGHT_PX, spaceAbove)),
  };
}
