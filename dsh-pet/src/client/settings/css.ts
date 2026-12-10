/**
 * 设置页样式表与注入入口：三族类名——`dsh-pet-mp__*`（AI 模型选择器）、`dsh-pet-sel__*`（通用单选下拉）与 `dsh-pet-cfg__*`（配置卡片）。
 * 只放伪类、悬浮、过渡与容器查询这类内联 style 表达不了的东西，其余排版走组件内联 style。
 * 颜色与圆角取 `--dsw-alias-*` / `--dsw-radius-*` token；填充按钮上的白字与阴影回退值是刻意例外。
 * 注入按 `data-plugin-css` 去重，同一页面重复渲染设置页不会长第二份样式。
 * @module dsh-pet/src/client/settings/css
 */

/** 设置页样式表；按类名族分段拼成单段文本，行内注释标出反直觉的那几条规则。 */
const SETTINGS_CSS = [
  '.dsh-pet-mp{position:relative;min-width:0;display:flex;flex-direction:column;gap:4px}',
  // 触发器与通用单选下拉同一套玻璃令牌：不写死高度，改 min-height，箭头盒固定 12px。
  '.dsh-pet-mp__trigger{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:100%;max-width:340px;height:auto;min-height:var(--dshpet-ctl-min-h);padding:var(--dshpet-ctl-pad-y) 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dshpet-ctl-radius);background:var(--dshpet-ctl-fill);color:var(--dsw-alias-label-primary);font-size:var(--dshpet-ctl-font);line-height:20px;text-align:left;cursor:pointer;outline:none;box-shadow:var(--dshpet-ctl-groove)}',
  '.dsh-pet-mp__trigger:hover:not(:disabled){border-color:var(--dsw-alias-state-business-primary);background:var(--dshpet-glass-hover)}',
  '.dsh-pet-mp__trigger:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}',
  '.dsh-pet-mp__trigger[aria-expanded="true"]{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 45%,transparent);background:var(--dshpet-glass-hover)}',
  '.dsh-pet-mp__trigger:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
  '.dsh-pet-mp__trigger:disabled{opacity:.5;color:var(--dsw-alias-label-tertiary);cursor:default}',
  '.dsh-pet-mp__label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
  '.dsh-pet-mp__sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex-shrink:1000;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary))}',
  // 箭头统一成 12×12 线箭头（隐藏字符本身），与通用下拉和独立模式的 SVG 同一造型。
  '.dsh-pet-mp__chevron{position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;width:12px;height:12px;margin-left:auto;font-size:0;line-height:12px;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary))}',
  '.dsh-pet-mp__chevron::before{content:"";position:absolute;left:3px;top:2px;width:5px;height:5px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg)}',
  '.dsh-pet-mp__chevron.is-open,.dsh-pet-mp__trigger[aria-expanded="true"] .dsh-pet-mp__chevron{transform:rotate(180deg)}',
  // 浮层用 fixed 脱离设置页的滚动容器（不被 overflow 裁掉）；z-index 与插件右键菜单同一档。
  // 浮层是拟物玻璃：半透明底 + 高斯模糊，边缘高光与双层投影；不支持模糊时退回实色（见下面的 @supports）。
  '.dsh-pet-mp__panel{position:fixed;z-index:2147483000;display:flex;flex-direction:column;gap:4px;max-height:var(--dshpet-panel-max);padding:var(--dshpet-panel-pad);overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;border:1px solid var(--dshpet-stroke);border-radius:var(--dshpet-panel-radius);background:var(--dshpet-glass-strong);-webkit-backdrop-filter:blur(18px) saturate(1.45);backdrop-filter:blur(18px) saturate(1.45);box-shadow:var(--dshpet-panel-shadow);color:var(--dsw-alias-label-primary)}',
  '.dsh-pet-mp__search{box-sizing:border-box;width:100%;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:13px;outline:none}',
  '.dsh-pet-mp__search:focus{border-color:var(--dsw-alias-state-business-primary)}',
  // overflow-x 必须显式 hidden：只设 overflow-y 时 CSS 会把另一轴的 visible 抬成 auto，
  // 而条目是 width:100% + 左右 padding，横向会多出 16px，于是冒出没用的横向滚动条。
  '.dsh-pet-mp__list{display:flex;flex-direction:column;gap:2px;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}',
  '.dsh-pet-mp__group{padding:8px 10px 4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
  '.dsh-pet-mp__item{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;min-height:var(--dshpet-item-h);padding:0 10px;border:none;border-radius:8px;background:transparent;color:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}',
  '.dsh-pet-mp__item:hover:not(:disabled),.dsh-pet-mp__item.is-active{background:var(--dsw-alias-interactive-bg-hover)}',
  '.dsh-pet-mp__item[aria-checked="true"]{background:var(--dshpet-accent-soft);color:var(--dsw-alias-label-primary);font-weight:500}',
  '.dsh-pet-mp__item[aria-checked="true"]:hover:not(:disabled){background:var(--dshpet-accent-soft-hover)}',
  '.dsh-pet-mp__item:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}',
  '.dsh-pet-mp__name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
  '.dsh-pet-mp__check{flex:none;width:14px;margin-left:auto;text-align:center;color:var(--dshpet-accent-ink)}',
  '.dsh-pet-mp__status{padding:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',

  // 通用单选下拉：触发器叠加在 __inp 之上，复合选择器压过输入框的底色/边框/内距；浮层与模型选择器同一套外观。
  '.dsh-pet-sel{position:relative;min-width:0}',
  '.dsh-pet-cfg__inp.dsh-pet-sel__trigger{box-sizing:border-box;display:flex;align-items:center;gap:6px;height:auto;min-height:var(--dshpet-ctl-min-h);padding:var(--dshpet-ctl-pad-y) 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dshpet-ctl-radius);background:var(--dshpet-ctl-fill);color:var(--dsw-alias-label-primary);font-size:var(--dshpet-ctl-font);line-height:20px;text-align:left;cursor:pointer;outline:none;box-shadow:var(--dshpet-ctl-groove)}',
  '.dsh-pet-cfg__inp.dsh-pet-sel__trigger:hover:not(:disabled){border-color:var(--dsw-alias-state-business-primary);background:var(--dshpet-glass-hover)}',
  '.dsh-pet-cfg__inp.dsh-pet-sel__trigger:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}',
  '.dsh-pet-cfg__inp.dsh-pet-sel__trigger[aria-expanded="true"]{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 45%,transparent);background:var(--dshpet-glass-hover)}',
  '.dsh-pet-cfg__inp.dsh-pet-sel__trigger:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
  '.dsh-pet-cfg__inp.dsh-pet-sel__trigger:disabled{opacity:.5;color:var(--dsw-alias-label-tertiary);cursor:default}',
  '.dsh-pet-sel__label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
  // 箭头固定 12×12 盒（与独立模式的 SVG 同尺寸）：用边框画线箭头，不依赖字体，旋转基线稳定。
  '.dsh-pet-sel__chevron{position:relative;flex:none;width:12px;height:12px;margin-left:auto;color:var(--dsw-alias-label-tertiary)}',
  '.dsh-pet-sel__chevron::before{content:"";position:absolute;left:3px;top:2px;width:5px;height:5px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg)}',
  '.dsh-pet-sel__chevron.is-open,.dsh-pet-cfg__inp.dsh-pet-sel__trigger[aria-expanded="true"] .dsh-pet-sel__chevron{transform:rotate(180deg)}',
  '.dsh-pet-sel__panel{position:fixed;z-index:2147483000;display:flex;flex-direction:column;gap:2px;max-height:var(--dshpet-panel-max);padding:var(--dshpet-panel-pad);overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;border:1px solid var(--dshpet-stroke);border-radius:var(--dshpet-panel-radius);background:var(--dshpet-glass-strong);-webkit-backdrop-filter:blur(18px) saturate(1.45);backdrop-filter:blur(18px) saturate(1.45);box-shadow:var(--dshpet-panel-shadow);color:var(--dsw-alias-label-primary)}',
  '.dsh-pet-sel__list{display:flex;flex-direction:column;gap:2px;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}',
  '.dsh-pet-sel__group{padding:8px 10px 4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);text-align:left}',
  '.dsh-pet-sel__item{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;min-height:var(--dshpet-item-h);padding:0 10px;border:none;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}',
  '.dsh-pet-sel__item:hover:not(:disabled),.dsh-pet-sel__item.is-active{background:var(--dsw-alias-interactive-bg-hover)}',
  '.dsh-pet-sel__item[aria-selected="true"]{background:var(--dshpet-accent-soft);color:var(--dsw-alias-label-primary);font-weight:500}',
  '.dsh-pet-sel__item[aria-selected="true"]:hover:not(:disabled){background:var(--dshpet-accent-soft-hover)}',
  '.dsh-pet-sel__item:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}',
  '.dsh-pet-sel__name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
  '.dsh-pet-sel__check{flex:none;width:14px;margin-left:auto;text-align:center;color:var(--dshpet-accent-ink)}',

  // 左侧分区导航的拟态玻璃令牌统一挂 --dshpet-*：与宿主 --dsw-* 同名会覆盖主题值，且后注入的样式优先。
  // 容器查询的容器是这个 section（窄屏判断整页宽度），内容列自己也是容器（卡片网格只按内容宽度算）。
  '.dsh-pet-cfg{container-type:inline-size;display:flex;flex-direction:column;gap:12px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;--dshpet-rail-w:176px;--dshpet-rail-w-compact:148px;--dshpet-rail-pad:12px;--dshpet-rail-gap:20px;--dshpet-rail-radius:20px;--dshpet-nav-h:40px;--dshpet-nav-radius:14px;--dshpet-blur:18px;--dshpet-glass-fill:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 58%,transparent);--dshpet-glass-strong:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 84%,transparent);--dshpet-glass-hover:color-mix(in srgb,var(--dsw-static-neutral-00,#fff) 30%,var(--dsw-alias-interactive-bg-hover));--dshpet-stroke:color-mix(in srgb,var(--dsw-static-neutral-00,#fff) 45%,var(--dsw-alias-border-l2));--dshpet-hi:color-mix(in srgb,var(--dsw-static-neutral-00,#fff) 70%,transparent);--dshpet-hi-soft:color-mix(in srgb,var(--dsw-static-neutral-00,#fff) 42%,transparent);--dshpet-grain-ink:oklch(0% 0 0 / .16);--dshpet-grain-lite:oklch(100% 0 0 / .18);--dshpet-aurora-a:color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent);--dshpet-aurora-b:color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent);--dshpet-shadow-rail:0 1px 2px oklch(0% 0 0 / .05),0 18px 40px -22px oklch(0% 0 0 / .30);--dshpet-accent-base:oklch(0.76 0.12 232);--dshpet-accent:color-mix(in srgb,var(--dshpet-accent-base) 88%,var(--dsw-alias-label-primary));--dshpet-accent-ink:color-mix(in srgb,var(--dshpet-accent) 58%,var(--dsw-alias-label-primary));--dshpet-accent-soft:color-mix(in srgb,var(--dshpet-accent) 12%,transparent);--dshpet-accent-soft-hover:color-mix(in srgb,var(--dshpet-accent) 18%,transparent);--dshpet-toggle-on:var(--dshpet-accent);--dshpet-toggle-on-hover:color-mix(in srgb,var(--dshpet-accent) 90%,var(--dsw-alias-label-primary));--dshpet-toggle-off:color-mix(in srgb,var(--dsw-alias-label-tertiary) 30%,var(--dsw-alias-bg-layer-1));--dshpet-toggle-off-hover:color-mix(in srgb,var(--dsw-alias-label-tertiary) 38%,var(--dsw-alias-bg-layer-1));--dshpet-toggle-groove:inset 0 1px 2px oklch(0% 0 0 / .22),inset 0 -1px 0 var(--dshpet-hi-soft);--dshpet-toggle-edge-off:0 0 0 1px color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent);--dshpet-toggle-glow:0 0 0 1px color-mix(in srgb,var(--dshpet-accent-ink) 42%,transparent),0 0 8px -1px color-mix(in srgb,var(--dshpet-accent) 48%,transparent);--dshpet-knob-shadow:inset 0 1px 0 oklch(100% 0 0 / .9),0 1px 2px oklch(0% 0 0 / .28),0 0 0 1px oklch(0% 0 0 / .14);--dshpet-ctl-min-h:28px;--dshpet-ctl-pad-y:4px;--dshpet-ctl-font:13px;--dshpet-ctl-radius:8px;--dshpet-ctl-fill:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 66%,transparent);--dshpet-ctl-groove:inset 0 1px 2px oklch(0% 0 0 / .06),inset 0 -1px 0 var(--dshpet-hi-soft);--dshpet-panel-radius:12px;--dshpet-panel-pad:4px;--dshpet-item-h:30px;--dshpet-panel-max:320px;--dshpet-panel-shadow:inset 0 1px 0 var(--dshpet-hi),0 1px 2px oklch(0% 0 0 / .06),0 14px 32px -14px oklch(0% 0 0 / .32),0 32px 64px -32px oklch(0% 0 0 / .28);--dshpet-glass-fallback:var(--dsw-alias-bg-layer-1);--dshpet-btn-h:30px;--dshpet-btn-h-sm:26px;--dshpet-btn-pad-x:14px;--dshpet-btn-pad-x-sm:10px;--dshpet-btn-font:12px;--dshpet-btn-radius:8px;--dshpet-btn-fill:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 64%,transparent);--dshpet-btn-inset:inset 0 1px 0 var(--dshpet-hi),inset 0 -1px 0 color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);--dshpet-btn-lift:0 1px 2px oklch(0% 0 0 / .06),0 6px 14px -10px oklch(0% 0 0 / .28);--dshpet-primary-fill:color-mix(in srgb,var(--dshpet-accent) 18%,var(--dshpet-glass-strong));--dshpet-primary-fill-hover:color-mix(in srgb,var(--dshpet-accent) 26%,var(--dshpet-glass-strong));--dshpet-primary-fill-active:color-mix(in srgb,var(--dshpet-accent) 32%,var(--dshpet-glass-strong));--dshpet-primary-stroke:color-mix(in srgb,var(--dshpet-accent) 55%,var(--dsw-alias-border-l2));--dshpet-primary-glow:0 6px 16px -10px color-mix(in srgb,var(--dshpet-accent) 55%,transparent);--dshpet-tile-radius:10px;--dshpet-tile-on-fill:color-mix(in oklch,oklch(100% 0 0) 10%,var(--dsw-alias-bg-layer-1));--dshpet-tile-on-fill-active:color-mix(in oklch,oklch(24% 0.014 255) 5%,var(--dshpet-tile-on-fill));--dshpet-tile-on-stroke:color-mix(in srgb,var(--dshpet-accent) 32%,var(--dshpet-stroke));--dshpet-tile-on-stroke-hover:color-mix(in srgb,var(--dshpet-accent) 54%,var(--dshpet-stroke));--dshpet-tile-on-ink:var(--dsw-alias-label-primary);--dshpet-tile-on-shadow:inset 0 1px 0 var(--dshpet-hi),0 1px 2px oklch(0% 0 0 / .06),0 8px 18px -14px oklch(0% 0 0 / .30);--dshpet-tile-on-shadow-hover:inset 0 1px 0 var(--dshpet-hi),0 2px 4px oklch(0% 0 0 / .07),0 12px 22px -14px oklch(0% 0 0 / .38);--dshpet-tile-off-fill:color-mix(in oklch,oklch(24% 0.014 255) 7%,var(--dsw-alias-bg-layer-1));--dshpet-tile-off-fill-hover:color-mix(in oklch,oklch(24% 0.014 255) 11%,var(--dsw-alias-bg-layer-1));--dshpet-tile-off-stroke:color-mix(in srgb,var(--dsw-alias-label-tertiary) 40%,transparent);--dshpet-tile-off-ink:var(--dsw-alias-label-secondary);--dshpet-tile-off-shadow:inset 0 1px 2px oklch(0% 0 0 / .10),inset 0 -1px 0 var(--dshpet-hi-soft)}',
  '.dsh-pet-cfg__title{display:flex;align-items:center;gap:6px;margin:0;font-size:16px;font-weight:500;line-height:24px}',

  // 两列布局：窄容器先单列 + 顶部横条，640px 起恢复紧凑竖栏，720px 起用标准栏宽；两列之间不画分隔线。
  '.dsh-pet-cfg__layout{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start;min-width:0}',
  // 栏本体：半透明底、双层颗粒与两团极光全进 background 栈——不用伪元素，颗粒天然不压住文字。
  // 颗粒用 repeating-conic-gradient 抖动实现，不能用 data: URI（独立模式 CSP 的 img-src 会拦 SVG）。
  '.dsh-pet-cfg__rail{box-sizing:border-box;position:static;min-width:0;padding:6px;border:1px solid var(--dshpet-stroke);border-radius:16px;background-color:var(--dshpet-glass-fill);background-image:radial-gradient(120% 90% at 0% 0%,var(--dshpet-aurora-a),transparent 62%),radial-gradient(120% 90% at 100% 100%,var(--dshpet-aurora-b),transparent 62%),repeating-conic-gradient(var(--dshpet-grain-ink) 0deg 90deg,transparent 90deg 180deg),repeating-conic-gradient(var(--dshpet-grain-lite) 0deg 90deg,transparent 90deg 180deg);background-size:auto,auto,2px 2px,3px 3px;background-position:0 0,100% 100%,0 0,1px 1px;background-repeat:no-repeat,no-repeat,repeat,repeat;box-shadow:inset 0 1px 0 var(--dshpet-hi),inset 0 -1px 0 color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent),var(--dshpet-shadow-rail);-webkit-backdrop-filter:blur(var(--dshpet-blur)) saturate(1.45);backdrop-filter:blur(var(--dshpet-blur)) saturate(1.45);scroll-margin-top:12px}',
  '.dsh-pet-cfg__rail>nav{display:flex;flex-direction:column;min-width:0}',
  '.dsh-pet-cfg__nav{display:flex;flex-direction:row;gap:4px;min-width:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}',
  '.dsh-pet-cfg__nav::-webkit-scrollbar{display:none}',
  '.dsh-pet-cfg__navItem{position:relative;box-sizing:border-box;display:flex;align-items:center;gap:10px;flex:0 0 auto;height:36px;padding:0 14px;border:1px solid transparent;border-radius:12px;background-color:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;text-align:left;white-space:nowrap;cursor:pointer;outline:none}',
  '.dsh-pet-cfg__navItem:hover{background-color:var(--dshpet-glass-hover);border-color:var(--dshpet-stroke);color:var(--dsw-alias-label-primary);box-shadow:inset 0 1px 0 var(--dshpet-hi-soft)}',
  // 按下态 = hover 再压 6% label-primary；只改底色，不做 translateY / scale。
  '.dsh-pet-cfg__navItem:active{background-color:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,var(--dshpet-glass-hover))}',
  '.dsh-pet-cfg__navItem[aria-selected="true"]{background-color:var(--dshpet-glass-strong);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 38%,transparent);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:inset 0 1px 0 var(--dshpet-hi),inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent),0 8px 18px -14px oklch(0% 0 0 / .45)}',
  '.dsh-pet-cfg__navItem[aria-selected="true"]::before{content:"";position:absolute;left:5px;top:50%;width:3px;height:18px;margin-top:-9px;border-radius:999px;background:var(--dsw-alias-state-business-primary)}',
  '.dsh-pet-cfg__navItem:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
  '.dsh-pet-cfg__navIcon{flex:none;width:16px;height:16px}',
  '.dsh-pet-cfg__navLabel{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  // 内容列自身是容器：卡片里的 @container 网格按内容列宽度算，而不是按整页宽度。
  '.dsh-pet-cfg__main{display:flex;flex-direction:column;gap:12px;min-width:0;container-type:inline-size}',
  // 面板全部挂载、hidden 切换；作者 display:flex 会盖掉 UA 的 [hidden]，必须显式补回。
  '.dsh-pet-cfg__panel{display:flex;flex-direction:column;gap:12px}',
  '.dsh-pet-cfg__panel[hidden]{display:none}',
  // 操作条贴在内容列底部：宿主滚动容器成立时跟着视口，不成立时自然退化成流内一条。
  '.dsh-pet-cfg__actionBar{position:sticky;bottom:0;z-index:2;padding:10px 0 4px;background:linear-gradient(to top,var(--dsw-alias-bg-layer-1) 68%,transparent)}',
  '.dsh-pet-cfg__actionBar .dsh-pet-cfg__actions{margin-top:0}',

  // 支持 backdrop-filter 时才是玻璃；不支持就退回主题实色，透明底会让文字压不住背景。
  '@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.dsh-pet-cfg__rail{background-color:var(--dsw-alias-bg-layer-1)}.dsh-pet-mp__panel,.dsh-pet-sel__panel{background:var(--dshpet-glass-fallback)}}',
  '@container (min-width:640px){.dsh-pet-cfg__layout{grid-template-columns:var(--dshpet-rail-w-compact) minmax(0,1fr);gap:16px}.dsh-pet-cfg__rail{position:sticky;top:0;padding:var(--dshpet-rail-pad);border-radius:var(--dshpet-rail-radius)}.dsh-pet-cfg__rail>nav{flex:1;min-height:0}.dsh-pet-cfg__nav{flex-direction:column;overflow-x:hidden;overflow-y:auto}.dsh-pet-cfg__navItem{height:var(--dshpet-nav-h);padding:0 12px;border-radius:var(--dshpet-nav-radius)}}',
  '@container (min-width:720px){.dsh-pet-cfg__layout{grid-template-columns:var(--dshpet-rail-w) minmax(0,1fr);gap:var(--dshpet-rail-gap)}}',
  // <640：顶部横条放不下七个页签，收掉图标与项内距、允许折成两行，不做横向滚动。
  '@container (max-width:639px){.dsh-pet-cfg__nav{flex-wrap:wrap;overflow:visible}.dsh-pet-cfg__navItem{padding:0 10px}.dsh-pet-cfg__navIcon{display:none}}',
  // 过渡只在允许动效时启用；属性白名单里没有 transform，避免悬停时整条导航跳动。
  '@media (prefers-reduced-motion:no-preference){.dsh-pet-cfg__navItem{transition:background-color .14s ease,border-color .14s ease,box-shadow .14s ease,color .14s ease}.dsh-pet-cfg__toggle input[type=checkbox]{transition:background-color .16s ease,box-shadow .16s ease}.dsh-pet-cfg__toggle input[type=checkbox]::after{transition:transform .18s cubic-bezier(.2,.8,.2,1)}.dsh-pet-mp__chevron,.dsh-pet-sel__chevron{transition:transform .14s ease}.dsh-pet-mp__trigger,.dsh-pet-cfg__inp.dsh-pet-sel__trigger{transition:background-color .12s ease,border-color .12s ease,box-shadow .12s ease}.dsh-pet-cfg__btn,.dsh-pet-cfg__tab{transition:background-color .12s ease,border-color .12s ease,box-shadow .12s ease,color .12s ease}.dsh-pet-cfg__menuTile{transition:background-color .12s ease,border-color .12s ease,box-shadow .12s ease,color .12s ease,transform .12s ease}.dsh-pet-cfg__menuTile:hover:not(:disabled):not([aria-disabled="true"]){transform:translateY(-1px)}}',

  '.dsh-pet-cfg__card{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px}',
  '.dsh-pet-cfg__cardHead{display:flex;align-items:center;gap:6px;min-height:20px}',
  '.dsh-pet-cfg__cardTitle{font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary)}',
  // 卡片头右侧动作组：auto margin 挂在这层，标题始终左对齐，动作跟着右边缘。
  '.dsh-pet-cfg__cardActs{margin-left:auto;display:flex;align-items:center;gap:6px}',

  // 折叠卡（高级配置 / 卸载与存储）：标题行常驻，正文收进裁剪层。
  // 卡片自身的 gap 归零，头与正文的间距改由正文内层的 padding-top 提供——收起时随裁剪一起消失，底部不留空缝。
  '.dsh-pet-cfg__card.is-fold{gap:0}',
  '.dsh-pet-cfg__foldToggle{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0;min-height:20px;padding:0;border:none;border-radius:4px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;outline:none}',
  '.dsh-pet-cfg__foldToggle:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}',
  // 箭头用小三角而不是字符：不依赖字体、缩进也不受行高影响。
  '.dsh-pet-cfg__chevron{flex:none;margin-left:auto;width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-top:5px solid currentColor;color:var(--dsw-alias-label-tertiary);transition:transform .12s}',
  '.dsh-pet-cfg__chevron.is-open{transform:rotate(180deg)}',
  '.dsh-pet-cfg__fold{display:grid;grid-template-rows:0fr;transition:grid-template-rows .12s ease}',
  '.dsh-pet-cfg__card.is-open .dsh-pet-cfg__fold{grid-template-rows:1fr}',
  '.dsh-pet-cfg__foldClip{min-height:0;overflow:hidden}',
  '.dsh-pet-cfg__foldBody{display:flex;flex-direction:column;gap:10px;padding-top:10px}',

  '.dsh-pet-cfg__grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px 16px;align-items:end}',
  '.dsh-pet-cfg__grid4{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px 16px;align-items:end}',
  '.dsh-pet-cfg__grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 16px;align-items:end}',

  '@container (max-width:600px){.dsh-pet-cfg__grid4{grid-template-columns:repeat(2,minmax(0,1fr))}}',
  '@container (max-width:400px){.dsh-pet-cfg__grid2,.dsh-pet-cfg__grid3,.dsh-pet-cfg__grid4{grid-template-columns:minmax(0,1fr)}}',

  '.dsh-pet-cfg__field{display:flex;flex-direction:column;gap:4px;min-width:0}',
  '.dsh-pet-cfg__flabel{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--dsw-alias-label-secondary)}',

  // 顶部一行：头像作左列，右侧是 2×2 的输入网格；窄容器降成单列，头像回到输入之上。
  '.dsh-pet-cfg__topRow{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px 18px;align-items:stretch;margin-bottom:10px}',

  // 头像：宽度固定，高度**撑满右侧两行**——否则头像下方会空出一大块（右列比 72px 高得多）。
  // 能换的时候整块就是按钮：悬浮出遮罩、点它直接开文件框，没有独立按钮。
  '.dsh-pet-cfg__avatarCol{position:relative;width:120px;flex:none}',
  '.dsh-pet-cfg__avatarImg{display:block;width:100%;height:100%;min-height:72px;border-radius:14px;border:1px solid var(--dsw-alias-border-l2);object-fit:cover;background:var(--dsw-alias-bg-layer-1)}',
  '.dsh-pet-cfg__avatarPick{position:relative;display:block;height:100%;border-radius:14px}',
  // 键盘可达：input 铺满整块且透明（display:none 会让它不可聚焦）；焦点与悬浮一样出遮罩。
  '.dsh-pet-cfg__avatarPick:focus-within{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
  // 遮罩用 token，缺 token 时回退到半透明黑：与本文件其它「token + fallback」写法一致，
  // 不在规则里直接写字面色值。文字色同理用静态白 token。
  '.dsh-pet-cfg__avatarMask{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;border-radius:14px;background:var(--dsw-alias-bg-mask,rgba(0,0,0,.55));color:var(--dsw-static-neutral-00,#fff);font-size:12px;line-height:1;opacity:0;transition:opacity .12s;pointer-events:none}',
  '.dsh-pet-cfg__avatarPick:hover .dsh-pet-cfg__avatarMask,.dsh-pet-cfg__avatarPick:focus-within .dsh-pet-cfg__avatarMask,.dsh-pet-cfg__avatarMask.is-busy{opacity:1}',
  '.dsh-pet-cfg__file{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:0}',

  // 竖排时没有「右侧两行」可撑：头像回到 72px 的方块，否则会被拉成整宽的大图。
  '@container (max-width:400px){.dsh-pet-cfg__topRow{grid-template-columns:minmax(0,1fr)}.dsh-pet-cfg__avatarCol{width:72px}.dsh-pet-cfg__avatarImg{height:72px;min-height:0}}',

  '.dsh-pet-cfg__inp{box-sizing:border-box;width:100%;min-height:28px;padding:4px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none}',
  '.dsh-pet-cfg__inp:focus{border-color:var(--dsw-alias-state-business-primary)}',
  '.dsh-pet-cfg__inp:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}',

  // 输入框与旁边的动作按钮并排：按钮按自身内容宽度不压缩，输入框吃掉剩余宽度。
  '.dsh-pet-cfg__row{display:flex;gap:8px;align-items:center}',
  '.dsh-pet-cfg__row>.dsh-pet-cfg__inp{flex:1;min-width:0}',

  // 一级菜单卡：全项平铺（数量随 MENU_ORDER 走）。亮色实边 = 显示，暗色虚线凹槽 = 隐藏；点按即切换，顺序仍按行模型的显示段。
  // 网格是卡内网格，容器查询的容器是内容列 .dsh-pet-cfg__main（卡片只按内容宽度算列数）。
  '.dsh-pet-cfg__menuActs{display:inline-flex;align-items:center;gap:8px;min-width:0}',
  '.dsh-pet-cfg__menuCount{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
  '.dsh-pet-cfg__menuGrid{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;grid-auto-rows:minmax(40px,auto);align-items:stretch;min-width:0}',
  // 段标签横跨全部列；两段并存时才出现。行高由网格给 40px，文字贴底留出与上一行的呼吸。
  '.dsh-pet-cfg__menuSect{display:flex;align-items:flex-end;grid-column:1/-1;min-width:0;padding:0 2px 4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
  '.dsh-pet-cfg__menuSect.is-second{margin-top:4px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2)}',
  // 格子本体：两种状态共用一套盒模型，只换描边、底色、字色与阴影，尺寸与光标不变，切换时不跳。
  '.dsh-pet-cfg__menuTile{box-sizing:border-box;position:relative;display:flex;align-items:center;gap:6px;width:100%;min-width:0;min-height:40px;padding:6px 10px;border:1px solid var(--dshpet-tile-on-stroke);border-radius:var(--dshpet-tile-radius);background:var(--dshpet-tile-on-fill);color:var(--dshpet-tile-on-ink);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer;outline:none;box-shadow:var(--dshpet-tile-on-shadow);user-select:none}',
  '.dsh-pet-cfg__menuTile[aria-pressed="true"]:hover:not(:disabled):not([aria-disabled="true"]){border-color:var(--dshpet-tile-on-stroke-hover);box-shadow:var(--dshpet-tile-on-shadow-hover)}',
  '.dsh-pet-cfg__menuTile[aria-pressed="true"]:active:not(:disabled):not([aria-disabled="true"]){background:var(--dshpet-tile-on-fill-active);box-shadow:inset 0 2px 3px oklch(0% 0 0 / .12)}',
  // 隐藏态是「空槽」：虚线 + 内凹阴影 + 次级字色，刻意不整卡降透明度（文字仍要读得清）。
  '.dsh-pet-cfg__menuTile[aria-pressed="false"]{border-style:dashed;border-color:var(--dshpet-tile-off-stroke);background:var(--dshpet-tile-off-fill);color:var(--dshpet-tile-off-ink);box-shadow:var(--dshpet-tile-off-shadow)}',
  '.dsh-pet-cfg__menuTile[aria-pressed="false"]:hover:not(:disabled):not([aria-disabled="true"]){border-style:solid;border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 40%,transparent);background:var(--dshpet-tile-off-fill-hover);color:var(--dsw-alias-label-primary)}',
  '.dsh-pet-cfg__menuTile:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;position:relative;z-index:1}',
  // 保存中整卡 .6；最后一项的 aria-disabled 不加透明度，只把光标与悬停反馈收掉（观感上仍是亮格）。
  '.dsh-pet-cfg__menuTile:disabled{opacity:.6;cursor:not-allowed}',
  '.dsh-pet-cfg__menuTile[aria-disabled="true"]{cursor:not-allowed}',
  '.dsh-pet-cfg__menuTileIdx{flex:none;font-size:11px;line-height:16px;font-variant-numeric:tabular-nums;color:var(--dshpet-accent-ink)}',
  '.dsh-pet-cfg__menuTileName{flex:1;min-width:0;overflow-wrap:anywhere;text-align:left}',
  '.dsh-pet-cfg__menuTileTag{flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
  // 列数只随内容列宽度变：<360 单列，≥360 两列，≥540 三列（容器 = .dsh-pet-cfg__main）。
  '@container (min-width:360px){.dsh-pet-cfg__menuGrid{grid-template-columns:repeat(2,minmax(0,1fr))}}',
  '@container (min-width:540px){.dsh-pet-cfg__menuGrid{grid-template-columns:repeat(3,minmax(0,1fr))}}',

  // 人设复用 __inp 的边框与字号，只补高度与纵向缩放；人设没有长度上限，右下角只显示字数、不阻断输入。
  '.dsh-pet-cfg__persona{display:flex;flex-direction:column;gap:2px;min-width:0}',
  '.dsh-pet-cfg__area{min-height:66px;resize:vertical;line-height:18px}',
  '.dsh-pet-cfg__count{font-size:11px;color:var(--dsw-alias-label-tertiary);text-align:right}',

  '.dsh-pet-cfg__toggle{display:flex;align-items:center;gap:6px;min-width:0;font-size:13px;color:var(--dsw-alias-label-primary)}',
  '.dsh-pet-cfg__toggle>label{display:inline-flex;align-items:center;gap:6px;cursor:pointer;min-width:0}',
  // 标签必须单行：开关格在 3 列网格里只有 180–200px，允许断行会把「前台聚焦时也提醒」劈成两行。
  // 极窄时用省略号收尾，完整文案在 title 里（见 ui.ts 的 toggleCell）。
  '.dsh-pet-cfg__toggle>label>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
  // 开关走原生 checkbox：appearance:none 后自己画轨道与旋钮，键盘、读屏与表单语义都不变。
  // 轨道底色直接写在 input 上——即使浏览器不渲染 input 伪元素，开关的开/关也能从蓝/灰底色看出来。
  '.dsh-pet-cfg__toggle input[type=checkbox]{-webkit-appearance:none;appearance:none;position:relative;flex:none;box-sizing:border-box;width:36px;height:20px;margin:0;border:none;border-radius:999px;background:var(--dshpet-toggle-off);box-shadow:var(--dshpet-toggle-groove),var(--dshpet-toggle-edge-off);cursor:pointer;outline:none}',
  // 命中区比视觉轨道大一圈（40×24），边缘不用瞄准。
  '.dsh-pet-cfg__toggle input[type=checkbox]::before{content:"";position:absolute;inset:-2px;border-radius:inherit}',
  '.dsh-pet-cfg__toggle input[type=checkbox]::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:var(--dsw-static-neutral-00,#fff);box-shadow:var(--dshpet-knob-shadow)}',
  '.dsh-pet-cfg__toggle input[type=checkbox]:checked{background:var(--dshpet-toggle-on);box-shadow:var(--dshpet-toggle-groove),var(--dshpet-toggle-glow)}',
  '.dsh-pet-cfg__toggle input[type=checkbox]:checked::after{transform:translateX(16px)}',
  '.dsh-pet-cfg__toggle input[type=checkbox]:hover:not(:disabled){background:var(--dshpet-toggle-off-hover)}',
  '.dsh-pet-cfg__toggle input[type=checkbox]:checked:hover:not(:disabled){background:var(--dshpet-toggle-on-hover)}',
  // 按下时槽底再压深一点：关态 26%，开态 20%（蓝色上更轻）。
  '.dsh-pet-cfg__toggle input[type=checkbox]:active{box-shadow:var(--dshpet-toggle-groove),inset 0 2px 3px oklch(0% 0 0 / .26)}',
  '.dsh-pet-cfg__toggle input[type=checkbox]:checked:active{box-shadow:var(--dshpet-toggle-groove),inset 0 2px 3px oklch(0% 0 0 / .20)}',
  '.dsh-pet-cfg__toggle input[type=checkbox]:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
  '.dsh-pet-cfg__toggle input[type=checkbox]:disabled{opacity:.45;cursor:not-allowed}',
  '.dsh-pet-cfg__toggle input[type=checkbox]:disabled+span{color:var(--dsw-alias-label-tertiary)}',
  '.dsh-pet-cfg__toggle>label:has(>input:disabled){cursor:not-allowed}',

  // 悬浮说明气泡：由 ./tip-layer 按光标挂到 body 上，不画在触发元素里——右列与贴顶的说明
  // 会被窗口边缘或滚动容器裁掉。这里只管外观，坐标由 tooltipPlacement 写进 style。
  '.pet-cfg-tip{position:fixed;left:0;top:0;z-index:2147483000;max-width:320px;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-tooltip-bg);color:var(--dsw-static-neutral-00);font-size:12px;font-style:normal;font-weight:400;line-height:18px;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none;opacity:0;transition:opacity .12s ease;box-shadow:var(--dsw-elevation-prominent,0 6px 20px rgba(0,0,0,.22))}',
  '.pet-cfg-tip.is-on{opacity:1}',

  // 问号：气泡的一个圆形宿主外观。
  '.dsh-pet-cfg__q{display:inline-flex;align-items:center;justify-content:center;flex:none;width:14px;height:14px;border:1px solid var(--dsw-alias-label-tertiary);border-radius:50%;color:var(--dsw-alias-label-tertiary);font-size:10px;font-style:normal;line-height:1;cursor:help;user-select:none}',
  // 折叠卡把问号放进了标题按钮里：包一层 span 以便单独拦截点击（点问号只出气泡、不开合）。
  '.dsh-pet-cfg__qWrap{display:inline-flex;flex:none;align-items:center}',

  // 按钮基座：30 高的拟物玻璃（小号 26）；主色换成浅蓝，不再用宿主的蓝色填充。
  '.dsh-pet-cfg__btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--dshpet-btn-h);padding:0 var(--dshpet-btn-pad-x);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dshpet-btn-radius);background:var(--dshpet-btn-fill);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--dshpet-btn-font);font-weight:500;line-height:20px;white-space:nowrap;cursor:pointer;box-shadow:var(--dshpet-btn-inset),var(--dshpet-btn-lift)}',
  '.dsh-pet-cfg__btn:hover:not(:disabled){background:var(--dshpet-glass-hover)}',
  '.dsh-pet-cfg__btn:active:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,var(--dshpet-glass-hover));box-shadow:var(--dshpet-btn-inset),inset 0 2px 3px oklch(0% 0 0 / .12)}',
  '.dsh-pet-cfg__btn:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
  '.dsh-pet-cfg__btn:disabled{opacity:.5;cursor:default}',
  // 主按钮：蓝玻璃（18/26/32% 蓝叠在玻璃底上），字用压暗的 accent-ink；旧的蓝色填充整条删掉，hover 不再闪蓝。
  '.dsh-pet-cfg__btn.is-primary{border-color:var(--dshpet-primary-stroke);background:var(--dshpet-primary-fill);color:var(--dshpet-accent-ink);box-shadow:inset 0 1px 0 var(--dshpet-hi),inset 0 0 0 1px color-mix(in srgb,var(--dshpet-accent) 22%,transparent),var(--dshpet-btn-lift),var(--dshpet-primary-glow)}',
  '.dsh-pet-cfg__btn.is-primary:hover:not(:disabled){background:var(--dshpet-primary-fill-hover)}',
  '.dsh-pet-cfg__btn.is-primary:active:not(:disabled){background:var(--dshpet-primary-fill-active)}',
  // 保存按钮右上角的主色点：有未保存改动时出现，不改变按钮本身的尺寸与配色。
  '.dsh-pet-cfg__btnSave{position:relative}',
  '.dsh-pet-cfg__saveDot{position:absolute;top:-3px;right:-3px;width:7px;height:7px;border-radius:50%;background:var(--dshpet-accent);box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-1)}',
  '.dsh-pet-cfg__dirty{font-size:12px;line-height:18px;color:var(--dshpet-accent-ink);white-space:nowrap}',
  // 危险操作保留红色语义：只纳入玻璃按钮的高度、圆角与阴影，不改红字红边本身。
  '.dsh-pet-cfg__btn.is-danger{border-color:var(--dsw-alias-state-error-secondary);background:transparent;color:var(--dsw-alias-state-error-primary)}',
  '.dsh-pet-cfg__btn.is-sm{height:var(--dshpet-btn-h-sm);padding:0 var(--dshpet-btn-pad-x-sm)}',
  // ghost 是“可选 / 新增”的虚线语义（刻意偏离纯玻璃规范的一处），只换配色与圆角，外阴影收掉。
  '.dsh-pet-cfg__btn.is-ghost{border-style:dashed;background:transparent;color:var(--dsw-alias-label-secondary);box-shadow:none}',
  '.dsh-pet-cfg__btn.is-ghost:hover:not(:disabled){background:var(--dshpet-glass-hover);box-shadow:inset 0 1px 0 var(--dshpet-hi-soft)}',

  '.dsh-pet-cfg__tabs{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
  '.dsh-pet-cfg__tabsLabel{font-size:12px;color:var(--dsw-alias-label-secondary)}',
  // 种类条单独一行：与下面的宠物条隔开，避免两组按钮读成一行。
  '.dsh-pet-cfg__kinds{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}',
  // 分段页签与按钮同一套玻璃观感；选中态保留 business-primary 描边，不染蓝。
  '.dsh-pet-cfg__tab{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;height:var(--dshpet-btn-h);padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dshpet-btn-radius);background:var(--dshpet-btn-fill);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:500;line-height:20px;white-space:nowrap;cursor:pointer;box-shadow:var(--dshpet-btn-inset)}',
  '.dsh-pet-cfg__tab:hover:not(:disabled){background:var(--dshpet-glass-hover)}',
  '.dsh-pet-cfg__tab:active:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,var(--dshpet-glass-hover))}',
  '.dsh-pet-cfg__tab:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
  '.dsh-pet-cfg__tab:disabled{opacity:.5;cursor:default}',
  '.dsh-pet-cfg__tab.is-active,.dsh-pet-cfg__tab[aria-selected="true"]{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);box-shadow:inset 0 1px 0 var(--dshpet-hi)}',
  '.dsh-pet-cfg__tab.is-active:hover:not(:disabled),.dsh-pet-cfg__tab[aria-selected="true"]:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}',
  '.dsh-pet-cfg__tab.is-ghost{border-style:dashed;background:transparent;color:var(--dsw-alias-label-secondary);box-shadow:none}',

  '.dsh-pet-cfg__actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:4px}',
  '.dsh-pet-cfg__msg{margin-left:4px;font-size:12px;color:var(--dsw-alias-state-success-primary)}',
  '.dsh-pet-cfg__msg.is-err{color:var(--dsw-alias-state-error-primary)}',
  '.dsh-pet-cfg__note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
  '.dsh-pet-cfg__path{font-size:12px;line-height:18px;word-break:break-all;user-select:text;color:var(--dsw-alias-label-secondary)}',
  '.dsh-pet-cfg__path b{color:var(--dsw-alias-label-primary);font-weight:400}',
  '.dsh-pet-cfg__cmd{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Courier New",monospace;font-size:12px;line-height:18px;word-break:break-all;user-select:text;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}',
].join('\n');

/** 注入去重用的标记值，写在 `<style>` 的 `data-plugin-css` 上。 */
const settingsCssTag = 'dsh-pet/settings.css';

/** 把设置页样式注入 `document.head`：幂等，且没有 document（SSR 或单测）时直接返回。 */
export function injectSettingsCss(): void {
  if (typeof document === 'undefined') return;
  if (document.querySelector('style[data-plugin-css="' + settingsCssTag + '"]') !== null) return;
  const tag = document.createElement('style');
  tag.dataset.plugin = 'dsh-pet';
  tag.dataset.pluginCss = settingsCssTag;
  tag.textContent = SETTINGS_CSS;
  document.head.appendChild(tag);
}
