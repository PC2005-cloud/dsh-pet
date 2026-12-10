/**
 * 笔记面板的图标集：手写内联 SVG。
 *
 * 为什么不用 emoji：emoji 的形状取决于系统 emoji 字体，桌面端（Chromium）与网页端、不同 Windows 版本
 * 画出来都不一样，`🗄` 这类尤其容易渲染成「看不出是什么」的方块；而且 emoji 无法可靠跟随 `currentColor`，
 * 「删除要红、其余要灰」这种诉求根本表达不出来。
 *
 * 为什么不引图片或图标库：图标只是几十个字符的路径数据，随 shared-core 一起打包，不增加安装体积、
 * 没有授权问题、任意 DPI 都清晰，也省掉了「素材缺失时退化成占位图」的分支。
 *
 * 路径都是 24×24 网格上的基础几何（直线、折线、矩形、圆），描边统一 1.8、端点为圆头，
 * 由 {@link createNoteIcon} 构造。数据与构造分开是为了让「每个图标都有路径」这件事可以脱离 DOM 断言。
 * @module dsh-pet/src/shared/note/icons
 */

/** 图标的语义名。 */
export type NoteIconName =
  /** 返回列表（左尖角）。 */
  | 'back'
  /** 跳到待办面板（清单 + 勾）。 */
  | 'todo'
  /** 置顶（图钉）。 */
  | 'pin'
  /** 归档（收纳盒 + 指向盒内的向下箭头）。 */
  | 'archive'
  /** 删除（垃圾桶）。 */
  | 'trash'
  /** 编辑（铅笔）。 */
  | 'edit'
  /** 预览（眼睛）。 */
  | 'preview'
  /** 笔记（纸张 + 横线）：待办面板头部那颗「打开笔记」用它。 */
  | 'note'
  /** 关闭面板（叉）。 */
  | 'close';

/** 一个图标的画法：若干 `d` 路径 + 若干圆。 */
export interface NoteIconShape {
  /** 路径数据（`<path d="...">`）。 */
  paths: readonly string[];
  /** 圆：`[cx, cy, r]`。 */
  circles?: readonly (readonly [number, number, number])[];
  /** 是否用「实心」方式画（目前只有置顶用到，保留扩展位）。 */
  filled?: boolean;
}

/**
 * 图标画法表。
 *
 * 删与改刻意保持同一种「物体轮廓」画法：垃圾桶是盖 + 桶身 + 两条竖线，
 * 归档是顶盖 + 盒身 + 向内的箭头，二者在 24px 下不会互相认错。
 */
export const NOTE_ICON_SHAPES: Readonly<Record<NoteIconName, NoteIconShape>> = {
  // 左尖角：`‹` 的矢量版，比文字符号在不同字号下更稳定。
  back: { paths: ['M15 5 8 12l7 7'] },
  // 清单 + 三个勾：与「待办」的语义直接对应。
  todo: {
    paths: ['M9 6h11M9 12h11M9 18h11', 'm4 6 1.5 1.5L8 4.8', 'm4 12 1.5 1.5L8 10.8', 'm4 18 1.5 1.5L8 16.8'],
  },
  // 置顶：侧视图钉 —— 帽、肩、收窄的腰、底座、针。图钉是「钉住」的直接隐喻，
  // 比「箭头指到顶」更符合用户对「置顶」的第一反应。
  pin: {
    paths: [
      'M12 17v4', // 针
      'M7 17h10', // 底座
      'M9.5 17 9 7', // 左腰（上收）
      'M14.5 17 15 7', // 右腰（上收）
      'M9 7h6', // 肩
      'M7 3h10v4H7z', // 帽
    ],
  },
  // 笔记：纸张折角 + 两条横线。与 todo 的「勾选框清单」区分开，24px 下不会认错。
  note: { paths: ['M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M9 12h6M9 16h6'] },
  // 归档：顶盖 + 盒身 + 指向盒内的向下箭头。
  archive: {
    paths: ['M3 4h18v4H3z', 'M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8', 'M12 11v5', 'm9.5 13.5 2.5 2.5 2.5-2.5'],
  },
  // 删除：盖 + 提手 + 桶身 + 两条竖线。
  trash: { paths: ['M3 6h18', 'M9 6V4h6v2', 'm6 6 1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13', 'M10 10v6M14 10v6'] },
  // 编辑：铅笔（笔杆 + 笔尖）。
  edit: { paths: ['M4 20h4L20 8l-4-4L4 16z', 'm14 6 4 4'] },
  // 预览：眼睛 + 瞳孔。
  preview: { paths: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z'], circles: [[12, 12, 3]] },
  // 关闭：两条对角线。
  close: { paths: ['M6 6l12 12M18 6 6 18'] },
};

/** SVG 命名空间：`createElement` 造出来的不是 SVG 元素，必须走 `createElementNS`。 */
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * 造一个图标元素。
 *
 * 描边用 `currentColor`：颜色由外层按钮的 `color` 决定（删除按钮给红色即可），
 * 图标本身不认识主题。
 *
 * @param name - 图标语义名。
 * @param sizePx - 渲染尺寸（px）；缺省 1em，随外层字号缩放。
 * @returns 可直接 append 的 SVG 元素。
 */
export function createNoteIcon(name: NoteIconName, sizePx?: number): SVGElement {
  const shape = NOTE_ICON_SHAPES[name];
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  // 不给 px 时用 1em：图标随按钮字号缩放，面板整体缩放时不用逐处改尺寸。
  const size = sizePx === undefined ? '1em' : `${sizePx}px`;
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);

  for (const d of shape.paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    if (shape.filled === true) {
      path.setAttribute('fill', 'currentColor');
      path.setAttribute('stroke', 'none');
    }
    svg.appendChild(path);
  }
  for (const [cx, cy, r] of shape.circles ?? []) {
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', String(cx));
    circle.setAttribute('cy', String(cy));
    circle.setAttribute('r', String(r));
    svg.appendChild(circle);
  }
  return svg;
}
