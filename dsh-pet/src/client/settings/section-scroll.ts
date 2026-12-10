/**
 * 设置页切板块后的复位：只滚动最近的真正可滚动祖先，让 section 顶边落在容器顶部下方 8px。
 * 位移是纯算术（{@link planSectionScroll}），不读 DOM、不碰 `window`，可直接单测；
 * 祖先查找与写入由 {@link scrollSectionToTop} 负责，找不到可滚容器时什么都不做。
 * 刻意不用 `scrollIntoView`：单列布局下导航栏就在内容列上方，滚内容列会把整条 rail 顶出视口。
 * @module dsh-pet/src/client/settings/section-scroll
 */

/** section 顶边与容器顶边之间留出的空隙（px）：导航栏不贴死容器边缘。 */
const SECTION_GAP_PX = 8;
/** 目标与当前 scrollTop 相差不足此值即视为已就位（px），不写 scrollTop，避免亚像素抖动。 */
const IDLE_EPSILON_PX = 1;
/** 自己会滚的 overflow-y 取值；visible / hidden / clip 都不是「真正可滚动」。 */
const SCROLLABLE_OVERFLOW_Y: ReadonlySet<string> = new Set(['auto', 'scroll']);

/** 一次复位所需的实测值，语义同 `getBoundingClientRect().top` 与滚动元素的同名属性。 */
export interface SectionScrollInput {
  /** section 相对视口的顶边。 */
  readonly sectionTop: number;
  /** 滚动容器相对视口的顶边。 */
  readonly scrollerTop: number;
  /** 容器当前 `scrollTop`。 */
  readonly scrollTop: number;
  /** 容器最大可滚距离（`scrollHeight - clientHeight`）。 */
  readonly maxScroll: number;
}

/**
 * 算出把 section 顶边对到容器顶部下方 8px 该写哪个 scrollTop。
 *
 * @param input - 当前实测值，见 {@link SectionScrollInput}。
 * @returns 要写入的 `scrollTop`；没有可滚区间或已在目标位置时为 `null`，调用方据此跳过写入。
 */
export function planSectionScroll(input: SectionScrollInput): number | null {
  const { sectionTop, scrollerTop, scrollTop, maxScroll } = input;
  if (![sectionTop, scrollerTop, scrollTop, maxScroll].every(Number.isFinite)) return null;
  // 内容装得下就没有可滚区间：写 scrollTop 只会白震一下，而且可能把上级容器一起带偏。
  if (maxScroll <= 0) return null;
  const wanted = scrollTop + (sectionTop - scrollerTop) - SECTION_GAP_PX;
  const target = Math.min(Math.max(wanted, 0), maxScroll);
  return Math.abs(target - scrollTop) < IDLE_EPSILON_PX ? null : target;
}

/**
 * 从 `start` 的父节点往上找第一个「自己会滚且内容超出」的祖先。
 *
 * @param start - 起点元素，通常是设置页的 section。
 * @returns 可滚动祖先；走到 body / html 就收手并返回 `null`（它们的 scrollTop 等价于滚窗口，按要求一律不碰）。
 */
export function findScrollableAncestor(start: Element | null): HTMLElement | null {
  if (start === null) return null;
  const doc = start.ownerDocument;
  let el: HTMLElement | null = start.parentElement;
  while (el !== null) {
    // body / html 的滚动就是整页滚动：跨过它们等于动了 window，直接放弃。
    if (el === doc?.body || el === doc?.documentElement) return null;
    if (SCROLLABLE_OVERFLOW_Y.has(getComputedStyle(el).overflowY) && el.scrollHeight - el.clientHeight > 0) return el;
    el = el.parentElement;
  }
  return null;
}

/**
 * 把设置页 section 顶边复位到最近可滚祖先的顶部下方 8px；没有可滚祖先或已就位时不写任何值。
 *
 * @param section - 设置页根节点（`section.dsh-pet-cfg`），可以是尚未挂载的 ref。
 */
export function scrollSectionToTop(section: Element | null): void {
  if (section === null || !section.isConnected) return;
  const scroller = findScrollableAncestor(section);
  if (scroller === null) return;
  const target = planSectionScroll({
    sectionTop: section.getBoundingClientRect().top,
    scrollerTop: scroller.getBoundingClientRect().top,
    scrollTop: scroller.scrollTop,
    maxScroll: scroller.scrollHeight - scroller.clientHeight,
  });
  if (target === null) return;
  scroller.scrollTop = target;
}
