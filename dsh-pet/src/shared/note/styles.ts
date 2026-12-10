/**
 * 笔记面板的样式：与待办面板同一套外壳（白底圆角气泡），内部是「列表 / 详情」两屏。
 *
 * 只有静态字符串与注入状态，不建 DOM、不读配置；尺寸锚在面板根字号 --t 上。
 * 不变量：高度系数与 NOTE_PANEL_METRICS 同源、档位只改盒子不改字号——任一处漂移都会让
 * 桌面窗口的上边距算少或让「多读几行」变成「字变大」。
 * @module dsh-pet/src/shared/note/styles
 */
import { BUBBLE_OVERLAP_RATIO, resolveFontPx } from '../fonts.ts';
import type { FontConfig } from '../types.ts';

/** 面板根字号相对气泡字号的比例：与待办面板取同一个值，两块面板并排时字号一致。 */
export const NOTE_FONT_SCALE = 0.618;

/** 面板缩放的默认倍率（= 1）。 */
export const NOTE_SCALE_DEFAULT = 1;

/** 面板缩放的可选档位：紧凑 / 标准 / 宽松。设置页与两端的取值都从这里来，只在这一处定义。 */
export const NOTE_SCALE_PRESETS = [0.85, 1, 1.25] as const;

/** 面板缩放的允许区间：配置里写了离谱的值（0、5、NaN）时夹回来，避免面板撑出屏幕。 */
export const NOTE_SCALE_MIN = 0.8;
export const NOTE_SCALE_MAX = 1.5;

/**
 * 三档尺寸各自的盒子几何：**只描述宽度与高度，不描述字号**。
 *
 * `widthEm` 是宽度的 em 倍数，基准是面板根字号 `--t`（不是气泡字号 `--f`）。
 * 这一点很关键：旧的宽度就是 `--t*32`，锚 `--t` 才能让标准档**精确**还原加档位之前的宽度
 * （宠物 240px 时 --f 只有 10.9px，但 --t 被抬到 12px，旧宽度是 384px 而不是 320px；
 * 若锚 --f，小宠物下标准档会比原来更窄——正好与「别让它更窄」的诉求相反）。
 * `--t` 本身由 `--f` 推导，所以面板仍然随宠物尺寸与字号等比缩放。
 *
 * `contentEm` 是内容区高度（em，基准同样是 `--t`）。三档递进，
 * 所以「宽松」一定比「标准」高——只加宽不加高的话，多出来的宽度只够让行更长。
 *
 * 数值来源：
 * - 标准 32：加档位之前就是 `calc(var(--t)*32)`，原样保留。
 * - 紧凑 25：在 `--t` 口径下等于 `--f*15.45`（25×0.618），比待办面板的 `--f*14.65` 宽一档，
 *   从源头保证「紧凑不窄于待办」；styles.test 对它做全尺寸区间断言。
 *   没有更贴近待办（24 ≈ 14.83）是因为小宠物下两者只差 3px，留点余量更稳。
 * - 宽松 44：默认宠物下约 572px，内容 24em。
 */
export const NOTE_PANEL_BOX = {
  compact: { widthEm: 25, contentEm: 14 },
  standard: { widthEm: 32, contentEm: 18 },
  roomy: { widthEm: 44, contentEm: 24 },
} as const;

/** 档位名：与 NOTE_PANEL_BOX 的键一一对应。 */
export type NotePanelPreset = keyof typeof NOTE_PANEL_BOX;

/**
 * 面板根字号的下限（px）。
 *
 * 面板的根字号本来是「气泡字号 × 0.618」，而气泡字号随宠物尺寸等比缩放：宠物调到 240px 时
 * 根字号只有 6.7px，字小到没法读。文字面板不是装饰，不该跟着宠物一起缩到看不清，
 * 所以这里设一个下限——**先抬到下限，再乘倍率**（顺序很重要：若先乘倍率再夹，
 * 小宠物无论选哪一档都会被夹成同一个值，档位就失去意义了）。
 */
export const NOTE_MIN_ROOT_PX = 12;

/**
 * 面板最终使用的根字号（px）。
 *
 * CSS 侧的 `--t` 用同一个口径（`max(12px, var(--f)*0.618)`），桌面端算窗口上边距也走这里——
 * 两处必须同源，否则面板会被窗口上沿切掉。
 *
 * **与尺寸档位无关**：档位只改盒子（见 NOTE_PANEL_BOX），字号只由字号设置决定。
 *
 * @param font - 该宠物的 font 配置，缺失按默认口径。
 * @param size - 该宠物的宽度 px。
 * @returns 面板根字号（px）。
 */
export function noteRootFontPx(font: FontConfig | undefined, size: number): number {
  return Math.max(NOTE_MIN_ROOT_PX, resolveFontPx(font, size).bubble * NOTE_FONT_SCALE);
}

/**
 * 把配置里的倍率夹到允许区间。
 *
 * @param raw - 配置值；非有限数字按默认值处理。
 * @returns 落在 [NOTE_SCALE_MIN, NOTE_SCALE_MAX] 内的倍率。
 */
export function clampNotePanelScale(raw: unknown): number {
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : NOTE_SCALE_DEFAULT;
  return Math.min(NOTE_SCALE_MAX, Math.max(NOTE_SCALE_MIN, value));
}

/** 档位与它对应的配置数值：`notePanelScale` 沿用旧的 0.85 / 1 / 1.25，老配置不用迁移。 */
const NOTE_PRESET_VALUES: ReadonlyArray<readonly [number, NotePanelPreset]> = [
  [0.85, 'compact'],
  [1, 'standard'],
  [1.25, 'roomy'],
];

/**
 * 把配置数值就近吸附成档位。
 *
 * 吸附而不是取区间：手写 1.2 与 1.25 应当得到同一档，否则会出现「既不是紧凑也不是宽松」的中间态，
 * 桌面端算上边距与 CSS 又各自解读一次，两边就会错位。
 *
 * @param raw - 配置里的 notePanelScale。
 * @returns 三档之一；非法值按标准档。
 */
export function notePanelPresetOf(raw: unknown): NotePanelPreset {
  const value = clampNotePanelScale(raw);
  let best: NotePanelPreset = 'standard';
  let bestGap = Number.POSITIVE_INFINITY;
  for (const [presetValue, name] of NOTE_PRESET_VALUES) {
    const gap = Math.abs(presetValue - value);
    if (gap < bestGap) {
      bestGap = gap;
      best = name;
    }
  }
  return best;
}

/**
 * 取该档位的盒子几何。
 *
 * @param raw - 配置里的 notePanelScale。
 * @returns 宽度系数、宽度下限与内容区高度（em）。
 */
export function notePanelBoxOf(raw: unknown): (typeof NOTE_PANEL_BOX)[NotePanelPreset] {
  return NOTE_PANEL_BOX[notePanelPresetOf(raw)];
}

/**
 * 面板竖向预算（em，基准 = 面板根字号）。
 *
 * 系数与 NOTE_CSS 里的 height 表达式逐项对应（`1.23 + 1.615 + <内容> + 0.462 + 1.269`），
 * 刻意写成 CSS 里那串数字的和，而不是各自乘出来的精确值——两边同源，改一处必须改另一处。
 */
export const NOTE_PANEL_METRICS = {
  /** 头部：上下内边距 + 标题行。 */
  head: 1.23 + 1.615,
  /** 底部：内边距 + 一行灰字。 */
  footer: 0.462 + 1.269,
} as const;

/**
 * 面板总高度（em，基准 = 面板根字号）。
 *
 * @param raw - 配置里的 notePanelScale；决定内容区取哪一档高度。
 * @returns 头部 + 内容区 + 底部的总 em 数。
 */
export function notePanelHeightEm(raw: unknown): number {
  const m = NOTE_PANEL_METRICS;
  return m.head + notePanelBoxOf(raw).contentEm + m.footer;
}

/** 面板样式：外框 + 列表屏 + 详情屏 + 共用控件。 */
export const NOTE_CSS = [
  // ── 外框：沿用气泡的白底圆角；padding 归 0，让头部贴边 ──
  '.dsh-pet-bubble.dsh-pet-note-bubble,.pet-bubble.dsh-pet-note-bubble{padding:0;',
  // 宽度**不能**写在这一层：--t 定义在下面的 .dsh-pet-note 上（自定义属性只向下继承），
  // 这里引用 var(--t) 会整条声明失效、宽度退回内容撑开的值——正是以前「面板总是很窄」的原因。
  // 所以外框只负责夹回视口并让内层决定宽度（基础样式的 width:max-content 会贴住内层）。
  'max-width:calc(100vw - 16px);pointer-events:auto;cursor:default}',
  // --t 与 noteRootFontPx 同一口径：先把「气泡字号 × 0.618」抬到最小可读字号。不含档位倍率。
  // overflow 必须显式 hidden：高度是固定值，子元素一旦溢出，浏览器会把这一层也变成可滚区域，
  // 结果就是「外层滚整块内容 + 内层滚正文」两条滚动条。滚动只归下面 .dsh-pet-note-body 一个。
  '.dsh-pet-note{--t:calc(max(12px,var(--f)*0.618));display:flex;flex-direction:column;position:relative;',
  'overflow:hidden;',
  // 宽度按档位取（--note-wm 由 panel.ts 写入，单位是 --t 的倍数）：锚 --t 才能与旧的
  // calc(var(--t)*32) 对齐，小宠物下也不会因为 --f 太小而比原来更窄。再夹回视口。
  'width:min(calc(var(--t)*var(--note-wm,32)),calc(100vw - 16px));',
  // 高度固定：见模块头，桌面窗口容不下更高的面板。内容区高度按档位取（--note-ch）。
  'height:calc(var(--t)*(1.23 + 1.615 + var(--note-ch,18) + 0.462 + 1.269));',
  'font-size:var(--t);line-height:1.5;color:#2b2b2b;font-family:inherit;user-select:none}',

  // ── 头部（两屏共用）──
  '.dsh-pet-note-head{display:flex;align-items:center;gap:.462em;padding:.615em .692em;flex:0 0 auto;',
  'border-bottom:1px solid rgba(0,0,0,.06)}',
  '.dsh-pet-note-title{font-size:1.077em;font-weight:600;flex:1;min-width:0;',
  'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dsh-pet-note-count{font-size:.846em;color:rgba(43,43,43,.45);flex:0 0 auto}',
  '.dsh-pet-note-iconbtn{border:none;background:transparent;color:rgba(43,43,43,.55);font-size:1em;line-height:1;',
  'padding:.308em .385em;border-radius:.462em;cursor:pointer;flex:0 0 auto;display:inline-flex;',
  'align-items:center;justify-content:center}',
  '.dsh-pet-note-iconbtn>svg{display:block;width:1.231em;height:1.231em}',
  '.dsh-pet-note-iconbtn:hover{background:rgba(0,0,0,.06)}',
  '.dsh-pet-note-iconbtn.is-on{color:#2b2b2b;background:rgba(0,0,0,.08)}',
  // 危险操作（删除）：常态就是红的，不靠 hover 才暴露。
  '.dsh-pet-note-iconbtn.dsh-pet-note-danger{color:#c0392b}',
  '.dsh-pet-note-iconbtn.dsh-pet-note-danger:hover{background:rgba(192,57,43,.1);color:#a93226}',
  '.dsh-pet-note-iconbtn.dsh-pet-note-danger.is-armed{background:rgba(192,57,43,.14);color:#a93226}',

  // ── 两屏切换 ──
  '.dsh-pet-note-view{display:none;flex:1;min-height:0;flex-direction:column;overflow:hidden}',
  '.dsh-pet-note-view.is-on{display:flex}',

  // ── 列表屏：搜索行 + 清单 ──
  '.dsh-pet-note-search{display:flex;align-items:center;gap:.385em;padding:.462em .692em 0;flex:0 0 auto}',
  '.dsh-pet-note-input{width:100%;border:1px solid rgba(0,0,0,.12);border-radius:.615em;',
  'background:rgba(255,255,255,.9);padding:.385em .615em;font-size:1em;line-height:1.4;color:#2b2b2b;',
  'font-family:inherit;min-width:0;box-sizing:border-box}',
  '.dsh-pet-note-input:focus{outline:none;border-color:rgba(68,102,232,.5)}',
  '.dsh-pet-note-filter{flex:0 0 auto;border:1px solid rgba(0,0,0,.12);border-radius:.615em;cursor:pointer;',
  'background:rgba(255,255,255,.9);font-family:inherit;font-size:1em;line-height:1.4;color:#2b2b2b;',
  'padding:.385em .538em;max-width:9em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dsh-pet-note-filter.is-on{border-color:rgba(68,102,232,.5);color:#4466e8;background:rgba(68,102,232,.09)}',

  // ── 清单 ──
  '.dsh-pet-note-list{list-style:none;margin:0;padding:.385em .462em;overflow-y:auto;flex:1 1 auto;min-height:0;',
  'scrollbar-width:thin}',
  '.dsh-pet-note-row{display:flex;align-items:flex-start;gap:.385em;padding:.462em .385em;border-radius:.538em;',
  'cursor:pointer}',
  '.dsh-pet-note-row:hover{background:rgba(0,0,0,.045)}',
  '.dsh-pet-note-pin{flex:0 0 auto;width:1em;font-size:.923em;color:#4466e8;text-align:center}',
  '.dsh-pet-note-row-main{flex:1;min-width:0}',
  '.dsh-pet-note-row-title{font-size:1em;font-weight:600;overflow:hidden;text-overflow:ellipsis;',
  'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-word}',
  '.dsh-pet-note-row-meta{display:flex;align-items:center;gap:.385em;margin-top:.154em;',
  'font-size:.846em;color:rgba(43,43,43,.45);flex-wrap:wrap}',
  // 分类标签：淡品牌底 + 描边，浅色主题下不会退化成纯文字
  '.dsh-pet-note-tag{display:inline-block;max-width:8em;padding:0 .462em;border-radius:999px;',
  'background:rgba(68,102,232,.1);color:#4466e8;border:1px solid rgba(68,102,232,.18);',
  'font-size:.923em;font-weight:600;line-height:1.5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dsh-pet-note-row-todo{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:10em}',

  // ── 空态与页脚 ──
  '.dsh-pet-note-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;',
  'gap:.231em;padding:1.2em;text-align:center}',
  '.dsh-pet-note-empty-title{font-size:1em;color:rgba(43,43,43,.6)}',
  '.dsh-pet-note-empty-hint{font-size:.846em;color:rgba(43,43,43,.4)}',
  // 来自待办时的筛选条：点 ✕ 清除筛选，回到全部笔记。
  '.dsh-pet-note-chiprow{display:flex;align-items:center;gap:.385em;padding:.385em .692em 0;flex:0 0 auto}',
  '.dsh-pet-note-chip{display:inline-flex;align-items:center;gap:.308em;max-width:100%;padding:.231em .538em;',
  'border-radius:999px;background:rgba(68,102,232,.1);color:#4466e8;border:1px solid rgba(68,102,232,.2);',
  'font-size:.846em;min-width:0}',
  '.dsh-pet-note-chip-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dsh-pet-note-chip-x{border:none;background:transparent;color:inherit;cursor:pointer;font-family:inherit;',
  'font-size:1em;line-height:1;padding:0 .154em;flex:0 0 auto;opacity:.75}',
  '.dsh-pet-note-chip-x:hover{opacity:1}',
  // hidden 守卫：`[hidden]` 的 display:none 来自浏览器默认样式表，会被上面的 display:flex 覆盖。
  // 漏了这几条，「加载中…」会一直挂在底部（并和列表各占一半高度）、阅读态的工具条也藏不住。
  '.dsh-pet-note-empty[hidden],.dsh-pet-note-list[hidden],.dsh-pet-note-tools[hidden],',
  '.dsh-pet-note-chiprow[hidden],.dsh-pet-note-view[hidden]{display:none}',
  '.dsh-pet-note-foot{flex:0 0 auto;display:flex;align-items:center;gap:.462em;padding:.231em .692em .462em;',
  'font-size:.846em;color:rgba(43,43,43,.38)}',
  '.dsh-pet-note-foot-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',

  // ── 详情屏 ──
  '.dsh-pet-note-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;',
  'padding:.462em .692em;scrollbar-width:thin}',
  // 标题与分类、关联按钮同一行：标题吃剩余宽度（flex-basis 取 0，否则输入框的固有宽度会把
  // 分类与按钮挤到下一行；min-width:0 才允许它真的压缩）。
  '.dsh-pet-note-titleinput{flex:1 1 0;min-width:0;border:none;background:transparent;font-family:inherit;',
  'font-size:1.077em;font-weight:600;color:#2b2b2b;padding:.154em 0;box-sizing:border-box}',
  '.dsh-pet-note-titleinput:focus{outline:none}',
  '.dsh-pet-note-metarow{display:flex;align-items:center;gap:.385em;margin:.154em 0 .462em;flex-wrap:wrap}',
  '.dsh-pet-note-mini{display:flex;align-items:center;gap:.231em;font-size:.846em;color:rgba(43,43,43,.5)}',
  '.dsh-pet-note-mini .dsh-pet-note-input{font-size:1.09em;padding:.231em .462em;max-width:9em}',
  '.dsh-pet-note-linkbtn{border:1px solid rgba(0,0,0,.12);border-radius:999px;background:rgba(255,255,255,.9);',
  'font-family:inherit;font-size:.846em;color:rgba(43,43,43,.6);padding:.231em .538em;cursor:pointer;',
  'max-width:11em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dsh-pet-note-linkbtn.is-on{color:#4466e8;border-color:rgba(68,102,232,.35);background:rgba(68,102,232,.08)}',

  // ── 正文：编辑用 textarea，阅读用渲染结果 ──
  // 编辑态与阅读态共用同一个滚动区：textarea 不自己滚（高度由 panel-bind / render 同步成内容高），
  // 否则文本框与正文容器各画一条竖向滚动条，看起来就是「两条」。
  '.dsh-pet-note-textarea{width:100%;border:none;background:transparent;resize:none;font-family:inherit;',
  'font-size:1em;line-height:1.6;color:#2b2b2b;padding:0;min-height:100%;box-sizing:border-box;overflow:hidden}',
  '.dsh-pet-note-textarea:focus{outline:none}',
  '.dsh-pet-note-preview{font-size:1em;line-height:1.6;word-break:break-word;user-select:text}',
  '.dsh-pet-note-preview .dsh-pet-note-p{margin:0 0 .462em}',
  '.dsh-pet-note-preview .dsh-pet-note-h{margin:.615em 0 .308em;font-weight:600;line-height:1.35}',
  // 六级标题按标签分档：渲染时 `#` 已整体下移两级（h3~h6），这里给每档字号，否则六级全是同一号字、
  // 只剩加粗，长文里看不出层级。
  '.dsh-pet-note-preview h3.dsh-pet-note-h{font-size:1.385em}',
  '.dsh-pet-note-preview h4.dsh-pet-note-h{font-size:1.231em}',
  '.dsh-pet-note-preview h5.dsh-pet-note-h{font-size:1.077em}',
  '.dsh-pet-note-preview h6.dsh-pet-note-h{font-size:1em}',
  '.dsh-pet-note-preview .dsh-pet-note-h:first-child{margin-top:0}',
  '.dsh-pet-note-preview .dsh-pet-note-list{margin:0 0 .462em;padding-left:1.231em;display:block;overflow:visible}',
  '.dsh-pet-note-preview .dsh-pet-note-li{margin:.154em 0}',
  '.dsh-pet-note-preview .dsh-pet-note-quote{margin:0 0 .462em;padding-left:.615em;',
  'border-left:.231em solid rgba(68,102,232,.3);color:rgba(43,43,43,.7)}',
  // 只设 overflow-x 时另一轴会被抬成 auto：代码块会因此变成第二个竖向滚动区，
  // 所以 overflow-y 必须显式 hidden——竖向滚动只归正文容器。
  '.dsh-pet-note-preview .dsh-pet-note-code{margin:0 0 .462em;padding:.462em .615em;border-radius:.462em;',
  'background:rgba(0,0,0,.045);overflow-x:auto;overflow-y:hidden;font-size:.923em;line-height:1.5}',
  // 代码不换字体：面板内统一用设置里选的那个字体，只靠底色与缩进区分代码块。
  // 必须显式 inherit：浏览器对 pre / code 的默认样式自带 monospace，不覆盖就还是两套字形。
  '.dsh-pet-note-preview .dsh-pet-note-code,.dsh-pet-note-preview .dsh-pet-note-code-body,',
  '.dsh-pet-note-preview .dsh-pet-note-inline{font-family:inherit}',
  // 行内代码用独立 class，不能与围栏块共用（见 markdown.ts 的 appendInline）。
  '.dsh-pet-note-preview .dsh-pet-note-inline{padding:0 .154em;border-radius:.231em;background:rgba(0,0,0,.06)}',
  '.dsh-pet-note-preview .dsh-pet-note-link{color:#4466e8;text-decoration:none}',
  '.dsh-pet-note-preview .dsh-pet-note-link:hover{text-decoration:underline}',

  // ── Markdown 工具条 ──
  '.dsh-pet-note-tools{display:flex;align-items:center;gap:.154em;padding:.231em .692em;flex:0 0 auto;',
  'border-top:1px solid rgba(0,0,0,.06)}',
  '.dsh-pet-note-tool{border:none;background:transparent;color:rgba(43,43,43,.6);cursor:pointer;',
  'font-family:inherit;font-size:.923em;line-height:1.3;padding:.231em .385em;border-radius:.385em}',
  '.dsh-pet-note-tool:hover{background:rgba(0,0,0,.06)}',
  '.dsh-pet-note-chars{margin-left:auto;font-size:.846em;color:rgba(43,43,43,.38);flex:0 0 auto}',

  // ── 错误行 ──
  '.dsh-pet-note-error{padding:0 .692em .385em;font-size:.846em;color:#c0392b;flex:0 0 auto}',

  // ── 菜单（自绘：原生 select 在桌面端会被渲染成系统深色控件）──
  // max-width 兜住长分类名：菜单按内容取宽，不设上限时一个长名字就能把它撑出面板。
  '.dsh-pet-note-menu{position:absolute;z-index:3;min-width:8em;max-width:calc(100% - .923em);max-height:12em;',
  'overflow-y:auto;',
  'background:#fff;border:1px solid rgba(0,0,0,.12);border-radius:.538em;padding:.231em;',
  'box-shadow:0 4px 16px rgba(0,0,0,.14);font-size:1em}',
  '.dsh-pet-note-menu-item{display:block;width:100%;text-align:left;border:none;background:transparent;',
  'font-family:inherit;font-size:1em;line-height:1.5;color:#2b2b2b;padding:.308em .538em;border-radius:.385em;',
  'cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dsh-pet-note-menu-item:hover{background:rgba(0,0,0,.06)}',
  '.dsh-pet-note-menu-item.is-on{color:#4466e8;font-weight:600}',
  '.dsh-pet-note-menu-item.is-danger{color:#c0392b}',
  '.dsh-pet-note-menu-sep{height:1px;margin:.231em .308em;background:rgba(0,0,0,.08)}',
  // 自绘悬浮提示：替代系统 title。样式与菜单同源（深底浅字），位置由 render 的 showNoteTip 夹进面板。
  '.dsh-pet-note-tip{position:absolute;z-index:4;max-width:calc(100% - .923em);padding:.231em .462em;',
  'border-radius:.385em;background:rgba(43,43,43,.92);color:#fff;font-size:.846em;line-height:1.3;',
  'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;opacity:0;',
  'transition:opacity .12s ease}',
  '.dsh-pet-note-tip.is-on{opacity:1}',
].join('');

let noteCssInjected = false;

/** 把面板样式注入文档一次；重复挂载不会重复插入。 */
export function injectNoteCss(): void {
  if (noteCssInjected || typeof document === 'undefined') return;
  noteCssInjected = true;
  const tag = document.createElement('style');
  tag.dataset.plugin = 'dsh-pet';
  tag.dataset.pluginCss = 'dsh-pet/note';
  tag.textContent = NOTE_CSS;
  document.head.appendChild(tag);
}

/**
 * 面板占用的窗口上边距（px）：桌面窗口余量必须容得下整块面板，否则面板顶端被窗口上沿切掉。
 *
 * 算法与 {@link todoPanelTopMarginPx} 同口径。面板高度是常量（两屏共用同一高度）：
 * 切列表/详情、展开菜单都不改变窗口尺寸。
 *
 * @param font - 该宠物的 font 配置，缺失按默认口径。
 * @param size - 该宠物的宽度 px。
 * @returns 需要为面板预留的上边距（px）。
 */
export function notePanelTopMarginPx(
  font: FontConfig | undefined,
  size: number,
  scale: number = NOTE_SCALE_DEFAULT,
): number {
  // 高度取该档位的内容区高度：与 CSS 的 --note-ch 同一个来源，否则切换档位后上边距会算少。
  const panelPx = notePanelHeightEm(scale) * noteRootFontPx(font, size);
  const overlap = (Number(size) || 0) * BUBBLE_OVERLAP_RATIO;
  return Math.max(0, Math.ceil(panelPx - overlap));
}
