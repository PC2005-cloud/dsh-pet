/**
 * 设置页样式：照 DSH 设置对话框的令牌与排版写成一份普通 CSS。
 *
 * 令牌值取自 dsh-client-ui-theme 与 dsh-client-ui-settings-general 的浅色主题，
 * 名字保持 `--dsw-*` 原样，改版时能对着上游逐项核对。
 * 不内联样式、不引 CDN：页面 CSP 是 default-src 'none'。
 * @module dsh-pet/src/standalone/settings-page/style
 */
import { PANEL_CSS } from '../../client/chat/panel-css.ts';

/** 设置页样式表。 */
export const settingsStyle = `:root{
  color-scheme:light;
  --dsw-static-neutral-bluish-00:#fff;--dsw-static-neutral-bluish-50:#f9fafb;--dsw-static-neutral-bluish-75:#f1f3f5;
  --dsw-static-neutral-bluish-100:#ebeef2;--dsw-static-neutral-bluish-200:#e1e5ee;--dsw-static-neutral-bluish-300:#cfd3d6;
  --dsw-static-neutral-bluish-600:#81858c;--dsw-static-neutral-bluish-700:#61666b;--dsw-static-neutral-bluish-1000:#0f1115;
  --dsw-static-blue-500:#3b82f6;--dsw-static-red-500:#ef4444;--dsw-static-green-600:#15803d;
  --dsw-alias-bg-base:var(--dsw-static-neutral-bluish-50);--dsw-alias-bg-layer-2:var(--dsw-static-neutral-bluish-00);
  --dsw-alias-label-primary:var(--dsw-static-neutral-bluish-1000);--dsw-alias-label-secondary:var(--dsw-static-neutral-bluish-700);
  --dsw-alias-label-tertiary:var(--dsw-static-neutral-bluish-600);
  --dsw-alias-border-l1:#0000000a;--dsw-alias-border-l2:#0000001a;--dsw-alias-border-l3:#0000001f;--dsw-alias-border-l4:#00000029;
  --dsw-alias-interactive-bg-hover:#2631480f;--dsw-alias-interactive-bg-active:#2631481a;
  --dsw-alias-settings-card-fill:var(--dsw-alias-bg-layer-2);--dsw-alias-settings-card-stroke:var(--dsw-alias-border-l4);
  --dsw-specific-sidebar-nav-item-active:var(--dsw-static-neutral-bluish-100);
  --dsw-elevation-prominent:0 0 0 .5px var(--dsw-alias-border-l4),0 3px 8px 0 #0000000a,0 0 20px 0 #0000000d;
  --dsw-alias-bg-mask-1:#0000003d;
  --dsw-radius-xs:4px;--dsw-radius-sm:8px;--dsw-radius-md:12px;--dsw-radius-lg:16px;--dsw-radius-panel:28px;
  --dsw-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei UI",sans-serif;
  --dsh-scrollbar-thumb:var(--dsw-alias-border-l4);--dsh-scrollbar-thumb-hover:var(--dsw-alias-border-l3);
  --dsh-sidebar-width:208px;--dsh-content-width:880px;
  --dsw-static-neutral-00:#fff;--dsw-alias-bg-layer-1:var(--dsw-static-neutral-bluish-00);
  --dsw-font-s-14:14px/1.55 var(--dsw-font-family);--dsw-font-xxs-12:12px/1.55 var(--dsw-font-family);
  --dsw-font-xxxs-11:11px/1.45 var(--dsw-font-family);
  --dsw-radius-xl:20px;
  --dsw-specific-bubble:#e8f0fe;--dsw-specific-input-major:var(--dsw-alias-bg-layer-2);
  --dsw-alias-bg-module-platform:var(--dsw-static-neutral-bluish-75);--dsw-alias-bg-multi-select:#3b82f61a;
  --dsw-alias-button-info-fill:var(--dsw-static-blue-500);--dsw-alias-button-info-hover:#2f6fe0;
  --dsw-alias-interactive-bg-hover-danger:#ef44441a;
  --dsw-alias-label-caption:var(--dsw-static-neutral-bluish-600);
  --dsw-alias-label-primary-foreground:var(--dsw-static-neutral-bluish-00);
  --dsw-alias-state-business-primary:var(--dsw-static-blue-500);
  --dsw-alias-state-error-primary:var(--dsw-static-red-500);--dsw-alias-state-error-secondary:var(--dsw-static-red-500);
  --dsw-alias-tooltip-bg:#1f2329;
  --ds-ease-in-out:cubic-bezier(.4,0,.2,1);--ds-transition-duration-fast:.12s;
  /* 左侧拟态玻璃导航：统一 --dshpet-*，不与宿主 --dsw-* 同名（后注入的同名变量会盖掉主题值）。 */
  --dshpet-rail-w:176px;--dshpet-rail-w-compact:148px;--dshpet-rail-pad:12px;--dshpet-rail-gap:20px;
  --dshpet-rail-radius:20px;--dshpet-nav-h:40px;--dshpet-nav-radius:14px;--dshpet-blur:18px;
  --dshpet-glass-fill:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 58%,transparent);
  --dshpet-glass-strong:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 84%,transparent);
  --dshpet-glass-hover:color-mix(in srgb,var(--dsw-static-neutral-00) 30%,var(--dsw-alias-interactive-bg-hover));
  --dshpet-stroke:color-mix(in srgb,var(--dsw-static-neutral-00) 45%,var(--dsw-alias-border-l2));
  --dshpet-hi:color-mix(in srgb,var(--dsw-static-neutral-00) 70%,transparent);
  --dshpet-hi-soft:color-mix(in srgb,var(--dsw-static-neutral-00) 42%,transparent);
  --dshpet-grain-ink:oklch(0% 0 0 / .16);--dshpet-grain-lite:oklch(100% 0 0 / .18);
  --dshpet-aurora-a:color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent);
  --dshpet-aurora-b:color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent);
  --dshpet-shadow-rail:0 1px 2px oklch(0% 0 0 / .05),0 18px 40px -22px oklch(0% 0 0 / .30);
  /* 控件族的拟物玻璃令牌：与 DSH 版逐项同值；浮层挂在 body 上，所以必须放 :root 而不是某个容器。 */
  --dshpet-accent-base:oklch(0.76 0.12 232);
  --dshpet-accent:color-mix(in srgb,var(--dshpet-accent-base) 88%,var(--dsw-alias-label-primary));
  --dshpet-accent-ink:color-mix(in srgb,var(--dshpet-accent) 58%,var(--dsw-alias-label-primary));
  --dshpet-accent-soft:color-mix(in srgb,var(--dshpet-accent) 12%,transparent);
  --dshpet-accent-soft-hover:color-mix(in srgb,var(--dshpet-accent) 18%,transparent);
  --dshpet-toggle-on:var(--dshpet-accent);
  --dshpet-toggle-on-hover:color-mix(in srgb,var(--dshpet-accent) 90%,var(--dsw-alias-label-primary));
  --dshpet-toggle-off:color-mix(in srgb,var(--dsw-alias-label-tertiary) 30%,var(--dsw-alias-bg-layer-1));
  --dshpet-toggle-off-hover:color-mix(in srgb,var(--dsw-alias-label-tertiary) 38%,var(--dsw-alias-bg-layer-1));
  --dshpet-toggle-groove:inset 0 1px 2px oklch(0% 0 0 / .22),inset 0 -1px 0 var(--dshpet-hi-soft);
  --dshpet-toggle-edge-off:0 0 0 1px color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent);
  --dshpet-toggle-glow:0 0 0 1px color-mix(in srgb,var(--dshpet-accent-ink) 42%,transparent),0 0 8px -1px color-mix(in srgb,var(--dshpet-accent) 48%,transparent);
  --dshpet-knob-shadow:inset 0 1px 0 oklch(100% 0 0 / .9),0 1px 2px oklch(0% 0 0 / .28),0 0 0 1px oklch(0% 0 0 / .14);
  --dshpet-ctl-min-h:36px;--dshpet-ctl-pad-y:7px;--dshpet-ctl-font:14px;--dshpet-ctl-radius:8px;
  --dshpet-ctl-fill:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 66%,transparent);
  --dshpet-ctl-groove:inset 0 1px 2px oklch(0% 0 0 / .06),inset 0 -1px 0 var(--dshpet-hi-soft);
  --dshpet-panel-radius:12px;--dshpet-panel-pad:4px;--dshpet-item-h:30px;--dshpet-panel-max:320px;
  --dshpet-panel-shadow:inset 0 1px 0 var(--dshpet-hi),0 1px 2px oklch(0% 0 0 / .06),0 14px 32px -14px oklch(0% 0 0 / .32),0 32px 64px -32px oklch(0% 0 0 / .28);
  --dshpet-glass-fallback:var(--dsw-alias-bg-layer-1);
  --dshpet-btn-h:30px;--dshpet-btn-h-sm:26px;--dshpet-btn-pad-x:14px;--dshpet-btn-pad-x-sm:10px;
  --dshpet-btn-font:12px;--dshpet-btn-radius:8px;
  --dshpet-btn-fill:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 64%,transparent);
  --dshpet-btn-inset:inset 0 1px 0 var(--dshpet-hi),inset 0 -1px 0 color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);
  --dshpet-btn-lift:0 1px 2px oklch(0% 0 0 / .06),0 6px 14px -10px oklch(0% 0 0 / .28);
  --dshpet-primary-fill:color-mix(in srgb,var(--dshpet-accent) 18%,var(--dshpet-glass-strong));
  --dshpet-primary-fill-hover:color-mix(in srgb,var(--dshpet-accent) 26%,var(--dshpet-glass-strong));
  --dshpet-primary-fill-active:color-mix(in srgb,var(--dshpet-accent) 32%,var(--dshpet-glass-strong));
  --dshpet-primary-stroke:color-mix(in srgb,var(--dshpet-accent) 55%,var(--dsw-alias-border-l2));
  --dshpet-primary-glow:0 6px 16px -10px color-mix(in srgb,var(--dshpet-accent) 55%,transparent);
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{height:100%}
body{margin:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:14px/1.55 var(--dsw-font-family);-webkit-font-smoothing:antialiased}
a{color:var(--dsw-static-blue-500)}
::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-thumb{background:var(--dsh-scrollbar-thumb);border-radius:99px;border:3px solid transparent;background-clip:content-box}::-webkit-scrollbar-thumb:hover{background:var(--dsh-scrollbar-thumb-hover);background-clip:content-box}
/* 首列 = 栏宽 + 四周各 12px 外边距；栏本身是浮动卡片，不再用 border-right 画分隔。 */
.shell{display:grid;grid-template-columns:calc(var(--dshpet-rail-w) + 24px) minmax(0,1fr);width:100vw;height:100vh;overflow:hidden;background:var(--dsw-alias-bg-base)}
/* 栏本体：半透明底、双层颗粒与两团极光全进 background 栈（不用伪元素，天然不压字）。
   颗粒用 repeating-conic-gradient 抖动实现，绝不能用 data: URI——CSP 的 img-src 只放 self/blob。 */
.side{display:flex;flex-direction:column;min-width:0;min-height:0;margin:12px;padding:var(--dshpet-rail-pad);border:1px solid var(--dshpet-stroke);border-radius:var(--dshpet-rail-radius);background-color:var(--dshpet-glass-fill);background-image:radial-gradient(120% 90% at 0% 0%,var(--dshpet-aurora-a),transparent 62%),radial-gradient(120% 90% at 100% 100%,var(--dshpet-aurora-b),transparent 62%),repeating-conic-gradient(var(--dshpet-grain-ink) 0deg 90deg,transparent 90deg 180deg),repeating-conic-gradient(var(--dshpet-grain-lite) 0deg 90deg,transparent 90deg 180deg);background-size:auto,auto,2px 2px,3px 3px;background-position:0 0,100% 100%,0 0,1px 1px;background-repeat:no-repeat,no-repeat,repeat,repeat;box-shadow:inset 0 1px 0 var(--dshpet-hi),inset 0 -1px 0 color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent),var(--dshpet-shadow-rail);-webkit-backdrop-filter:blur(var(--dshpet-blur)) saturate(1.45);backdrop-filter:blur(var(--dshpet-blur)) saturate(1.45)}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.side{background-color:var(--dsw-alias-bg-layer-1)}}
.brand{display:flex;align-items:center;gap:9px;padding:2px 8px 14px;font-size:14px;font-weight:600;line-height:22px;color:var(--dsw-alias-label-primary)}
.brandLogo{flex:none;width:24px;height:24px;border-radius:var(--dsw-radius-sm);object-fit:cover;background:var(--dsw-alias-bg-layer-1)}
.nav{display:flex;flex:1;flex-direction:column;min-width:0;min-height:0}
.navList{display:flex;flex-direction:column;gap:4px;min-height:0;overflow-y:auto}
/* 四状态与 DSH 版同值：默认只有文字色；hover / 选中才出现玻璃底与描边，不画整条分隔线。 */
.navCell{position:relative;box-sizing:border-box;display:flex;align-items:center;gap:10px;height:var(--dshpet-nav-h);padding:0 12px;border:1px solid transparent;border-radius:var(--dshpet-nav-radius);background-color:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;text-align:left;white-space:nowrap;cursor:pointer;outline:none}
.navCell:hover{background-color:var(--dshpet-glass-hover);border-color:var(--dshpet-stroke);color:var(--dsw-alias-label-primary);box-shadow:inset 0 1px 0 var(--dshpet-hi-soft)}
.navCell:active{background-color:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,var(--dshpet-glass-hover))}
.navCell[aria-selected=true]{background-color:var(--dshpet-glass-strong);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 38%,transparent);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:inset 0 1px 0 var(--dshpet-hi),inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent),0 8px 18px -14px oklch(0% 0 0 / .45)}
.navCell[aria-selected=true]::before{content:"";position:absolute;left:5px;top:50%;width:3px;height:18px;margin-top:-9px;border-radius:999px;background:var(--dsw-alias-state-business-primary)}
/* 文件宠物条目下其余板块没有可编辑内容：置灰并挡住 hover，点击与方向键都不进。 */
.navCell[aria-disabled=true]{color:var(--dsw-static-neutral-bluish-300);cursor:default}
.navCell[aria-disabled=true]:hover{background-color:transparent;border-color:transparent;color:var(--dsw-static-neutral-bluish-300);box-shadow:none}
.navCell:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.navGlyph{flex:none;width:16px;height:16px;display:block}
.navLabel{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 对话不是设置板块：一条渐隐线把它与六个板块分组，不画整条分隔线。 */
.navSep{flex:none;height:1px;margin:8px 6px;background:linear-gradient(90deg,transparent,var(--dsw-alias-border-l3),transparent)}
.sideFoot{flex:none;margin-top:10px;padding:9px 10px 2px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.main{display:flex;flex-direction:column;min-width:0;min-height:0}
.dirty{font-size:12px;color:var(--dsw-alias-state-business-primary);white-space:nowrap}
.options{display:flex;flex:1;flex-direction:column;min-width:0;min-height:0}
.panel{display:flex;flex:1;flex-direction:column;min-height:0;overflow:hidden}
.scroll{flex:1;min-height:0;overflow-y:auto;padding:22px 30px 4px}
.scroll>*{width:100%;max-width:var(--dsh-content-width);margin-left:auto;margin-right:auto}
/* 对话面板自己管内边距与滚动，这里只负责给它一个确定高度的容器；宽度与配置页对齐。 */
.pet-chat-host{display:flex;flex:1;flex-direction:column;min-height:0;overflow:hidden;width:100%;max-width:var(--dsh-content-width);margin-left:auto;margin-right:auto}
.card{background:var(--dsw-alias-settings-card-fill);border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-lg);padding:18px 20px;margin-bottom:14px}
.card:first-child{margin-top:2px}
.cardHead{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:0 0 4px}
.cardTitle{margin:0;font-size:15px;font-weight:600;line-height:22px}
.cardHint{margin:0 0 12px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}
.field{margin:12px 0 0}
.field>label,.fieldLabel{display:block;margin:0 0 6px;font-size:13px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.fieldHint{margin:6px 0 0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}
.row{display:flex;gap:8px;align-items:center}
.row>input{flex:1;min-width:0}
input[type=text],input[type=url],input[type=password],input[type=number],select,textarea{display:block;width:100%;min-height:36px;padding:7px 10px;border:1px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px}
textarea{min-height:72px;resize:vertical;line-height:1.6}
input:hover,select:hover,textarea:hover{border-color:var(--dsw-static-neutral-bluish-300)}
/* :where() 把元素选择器权重降到 0：对话面板用「外层容器 focus-within 变色」代替逐控件焦点环，
   保持 input:focus-visible 的 (0,1,1) 会压过面板里的 .pet-chat-input{outline:none}，把焦点环画进输入框。 */
:where(input,select,textarea,button):focus-visible,.navCell:focus-visible{outline:2px solid var(--dsw-static-blue-500);outline-offset:1px}
input:disabled,select:disabled,textarea:disabled{background:var(--dsw-static-neutral-bluish-50);color:var(--dsw-alias-label-tertiary);cursor:not-allowed}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.rowCheck{display:flex;align-items:flex-start;gap:10px;padding:9px 0;border-top:1px solid var(--dsw-alias-border-l1);cursor:pointer}
.rowCheck:first-of-type{border-top:0}
/* 开关仍用原生 checkbox：appearance:none 后自绘轨道与旋钮，键盘/读屏/表单语义不变。
   轨道底色直接落在 input 上——即使浏览器不渲染 input 伪元素，蓝/灰也能表达开/关。 */
.rowCheck input{-webkit-appearance:none;appearance:none;position:relative;flex:none;box-sizing:border-box;width:36px;height:20px;margin:0;border:none;border-radius:999px;background:var(--dshpet-toggle-off);box-shadow:var(--dshpet-toggle-groove),var(--dshpet-toggle-edge-off);cursor:pointer;outline:none}
.rowCheck input::before{content:"";position:absolute;inset:-2px;border-radius:inherit}
.rowCheck input::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:var(--dsw-static-neutral-00);box-shadow:var(--dshpet-knob-shadow)}
.rowCheck input:checked{background:var(--dshpet-toggle-on);box-shadow:var(--dshpet-toggle-groove),var(--dshpet-toggle-glow)}
.rowCheck input:checked::after{transform:translateX(16px)}
.rowCheck input:hover:not(:disabled){background:var(--dshpet-toggle-off-hover)}
.rowCheck input:checked:hover:not(:disabled){background:var(--dshpet-toggle-on-hover)}
.rowCheck input:active{box-shadow:var(--dshpet-toggle-groove),inset 0 2px 3px oklch(0% 0 0 / .26)}
.rowCheck input:checked:active{box-shadow:var(--dshpet-toggle-groove),inset 0 2px 3px oklch(0% 0 0 / .20)}
.rowCheck input:focus-visible{outline:2px solid var(--dsw-static-blue-500);outline-offset:2px}
/* 全局 input:disabled 会把底色刷成实色灰：这里按开/关重写底色，置灰时仍能看出状态。 */
.rowCheck input:disabled{opacity:.45;cursor:not-allowed;background:var(--dshpet-toggle-off);box-shadow:var(--dshpet-toggle-groove),var(--dshpet-toggle-edge-off)}
.rowCheck input:checked:disabled{background:var(--dshpet-toggle-on);box-shadow:var(--dshpet-toggle-groove),var(--dshpet-toggle-glow)}
.rowCheck input:disabled~.rowCheckText{color:var(--dsw-alias-label-tertiary)}
/* 标题自己带 color，父级置灰传不下去，必须单独点一遍。 */
.rowCheck input:disabled~.rowCheckText .rowCheckTitle{color:var(--dsw-alias-label-tertiary)}
.rowCheckText{min-width:0}
.rowCheckTitle{display:block;font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary);line-height:1.5}
.rowCheckHint{display:block;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-tertiary)}
/* 按钮基座：30 高的拟物玻璃（小号 26）；主色换成浅蓝，不再用宿主的黑底白字。 */
.btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--dshpet-btn-h);padding:0 var(--dshpet-btn-pad-x);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dshpet-btn-radius);background:var(--dshpet-btn-fill);color:var(--dsw-alias-label-primary);font:500 var(--dshpet-btn-font)/1 var(--dsw-font-family);box-shadow:var(--dshpet-btn-inset),var(--dshpet-btn-lift);cursor:pointer;white-space:nowrap}
.btn:hover:not(:disabled){background:var(--dshpet-glass-hover)}
.btn:active:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,var(--dshpet-glass-hover));box-shadow:var(--dshpet-btn-inset),inset 0 2px 3px oklch(0% 0 0 / .12)}
.btn:focus-visible{outline:2px solid var(--dsw-static-blue-500);outline-offset:2px}
.btn:disabled{opacity:.5;cursor:not-allowed}
/* 主按钮：蓝玻璃（18/26/32% 蓝叠玻璃底），字用压暗的 accent-ink。 */
.btn.primary{background:var(--dshpet-primary-fill);border-color:var(--dshpet-primary-stroke);color:var(--dshpet-accent-ink);box-shadow:inset 0 1px 0 var(--dshpet-hi),inset 0 0 0 1px color-mix(in srgb,var(--dshpet-accent) 22%,transparent),var(--dshpet-btn-lift),var(--dshpet-primary-glow)}
.btn.primary:hover:not(:disabled){background:var(--dshpet-primary-fill-hover)}
.btn.primary:active:not(:disabled){background:var(--dshpet-primary-fill-active)}
/* ghost 保留虚线“可选 / 新增”语义（刻意偏离纯玻璃规范的一处）：透明底、无外阴影，hover 只留内高光。 */
.btn.ghost{border:1px dashed var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);box-shadow:none}
.btn.ghost:hover:not(:disabled){background:var(--dshpet-glass-hover);box-shadow:inset 0 1px 0 var(--dshpet-hi-soft)}
.tabs{display:flex;gap:4px;flex-wrap:wrap;margin:0 0 12px}
/* 分段页签与按钮同一套玻璃观感；选中态保留 business-primary 描边，不染蓝。 */
.tab{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;height:var(--dshpet-btn-h);padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dshpet-btn-radius);background:var(--dshpet-btn-fill);color:var(--dsw-alias-label-primary);font:500 13px/1 var(--dsw-font-family);box-shadow:var(--dshpet-btn-inset);cursor:pointer}
.tab:hover:not(:disabled){background:var(--dshpet-glass-hover)}
.tab:active:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,var(--dshpet-glass-hover))}
.tab:focus-visible{outline:2px solid var(--dsw-static-blue-500);outline-offset:2px}
.tab:disabled{opacity:.5;cursor:not-allowed}
.tab[aria-selected=true]{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);box-shadow:inset 0 1px 0 var(--dshpet-hi)}
.tab[aria-selected=true]:hover{background:var(--dsw-alias-interactive-bg-active)}
/* 常驻底部操作条：桌宠与 AI 两套保存都归口到这里；按钮靠 form 属性关联面板里的表单。 */
.actionBar{flex:none;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px 20px;padding:10px 30px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}
.actionGroup{display:flex;align-items:center;gap:10px;min-width:0;flex:0 1 auto}
.actionBar .status{margin:0;flex:1 1 160px;min-width:0;overflow-wrap:anywhere}
.status{margin:0;min-height:20px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}
.status[data-error=true]{color:var(--dsw-static-red-500)}
.status[data-ok=true]{color:var(--dsw-static-green-600)}
.pathRow{display:flex;align-items:center;gap:8px;padding:6px 0;font-size:12px;color:var(--dsw-alias-label-secondary);border-top:1px solid var(--dsw-alias-border-l1)}
.pathRow:first-child{border-top:0}
.pathKey{flex:none;width:80px;color:var(--dsw-alias-label-tertiary)}
.pathValue{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,"SF Mono",Consolas,monospace;font-size:11.5px}
.hintInline{font-weight:400;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.testRow{display:flex;align-items:center;gap:12px;margin-top:14px;flex-wrap:wrap}
.combo{position:relative;display:flex;align-items:center}
.combo input{padding-right:40px}
/* 组合框右侧的小图标按钮收进 ghost 按钮族：28×28、6 圆角，只有悬停才出玻璃底。 */
.comboToggle{position:absolute;right:4px;display:flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.comboToggle:hover:not(:disabled){background:var(--dshpet-glass-hover);box-shadow:inset 0 1px 0 var(--dshpet-hi-soft)}
.comboToggle:focus-visible{outline:2px solid var(--dsw-static-blue-500);outline-offset:2px}
.comboToggle:disabled{opacity:.45;cursor:not-allowed}
.keyActions{display:flex;justify-content:flex-end;margin-top:8px}
.keyActions .btn{height:var(--dshpet-btn-h-sm);padding:0 var(--dshpet-btn-pad-x-sm);font-size:12px}
.avatarRow{display:flex;align-items:center;gap:12px;margin:0 0 14px}
.avatarImg{flex:none;width:56px;height:56px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l2);object-fit:cover;background:var(--dsw-alias-bg-layer-1)}
.avatarBox{display:flex;flex-direction:column;gap:6px;min-width:0;align-items:flex-start}
.avatarBox .fieldHint{margin:0}
.avatarBox .status{margin:0;min-height:0}
.gridTight{margin-top:14px}
.fieldTight{margin:0}
.fineprint{margin:8px 0 0;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.petBar{display:flex;align-items:center;gap:8px;margin:0 0 10px}
.select{position:relative}
/* 触发器不写死高度：min-height + 纵向内距跟随令牌，和 DSH 版同一套玻璃底/内凹槽。 */
.selectTrigger{box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;height:auto;min-height:var(--dshpet-ctl-min-h);padding:var(--dshpet-ctl-pad-y) 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dshpet-ctl-radius);background:var(--dshpet-ctl-fill);color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--dshpet-ctl-font);line-height:20px;text-align:left;box-shadow:var(--dshpet-ctl-groove);cursor:pointer}
.selectTrigger:hover:not(:disabled){border-color:var(--dsw-alias-state-business-primary);background:var(--dshpet-glass-hover)}
.selectTrigger:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.selectTrigger[aria-expanded=true]{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 45%,transparent);background:var(--dshpet-glass-hover)}
.selectTrigger:focus-visible{outline:2px solid var(--dsw-static-blue-500);outline-offset:2px}
.selectTrigger:disabled{opacity:.5;color:var(--dsw-alias-label-tertiary);cursor:not-allowed}
.selectValue{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.selectChevron{flex:none;width:12px;height:12px;color:var(--dsw-alias-label-tertiary)}
.selectTrigger[aria-expanded=true] .selectChevron{transform:rotate(180deg)}
/* 浮层：半透明底 + 高斯模糊 + 双层投影；不支持模糊时退回实色（见文件末尾 @supports）。 */
.selectMenu{position:fixed;z-index:60;display:flex;flex-direction:column;gap:2px;margin:0;max-height:var(--dshpet-panel-max);padding:var(--dshpet-panel-pad);list-style:none;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;background:var(--dshpet-glass-strong);border:1px solid var(--dshpet-stroke);border-radius:var(--dshpet-panel-radius);box-shadow:var(--dshpet-panel-shadow);-webkit-backdrop-filter:blur(18px) saturate(1.45);backdrop-filter:blur(18px) saturate(1.45)}
.selectGroup{padding:8px 10px 4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.selectItem{position:relative;box-sizing:border-box;display:block;min-height:var(--dshpet-item-h);padding:0 28px 0 10px;border-radius:8px;font-size:var(--dshpet-ctl-font);line-height:var(--dshpet-item-h);color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.selectItem:hover,.selectItem.active{background:var(--dsw-alias-interactive-bg-hover)}
.selectItem[aria-selected=true]{background:var(--dshpet-accent-soft);font-weight:500}
.selectItem[aria-selected=true]:hover,.selectItem[aria-selected=true].active{background:var(--dshpet-accent-soft-hover)}
/* 选中对勾由 CSS 画，不改脚本：脚本里条目只有一行文字与 aria-selected。 */
.selectItem[aria-selected=true]::after{content:"✓";position:absolute;right:10px;top:50%;transform:translateY(-50%);color:var(--dshpet-accent-ink);font-weight:500}
.selectSearchRow{position:sticky;top:0;z-index:1;margin:-4px -4px 4px;padding:6px;background:var(--dshpet-glass-strong);border-bottom:1px solid var(--dshpet-stroke)}
.selectSearch{box-sizing:border-box;width:100%;height:28px;padding:0 8px;font-size:var(--dshpet-ctl-font);line-height:20px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;outline:none}
.selectEmpty{padding:8px 10px;font-size:13px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dialogMask{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--dsw-alias-bg-mask-1)}
.dialog{width:min(420px,100%);padding:20px 22px 16px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent)}
.dialogTitle{margin:0 0 8px;font-size:15px;font-weight:600;line-height:22px}
.dialogText{margin:0;font-size:13px;line-height:1.65;color:var(--dsw-alias-label-secondary);white-space:pre-line;word-break:break-word}
.dialogActions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}
.personaWrap{position:relative}
.personaCount{position:absolute;right:10px;bottom:8px;padding:2px 5px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-2);font-size:11px;line-height:1.2;color:var(--dsw-alias-label-tertiary);pointer-events:none}
/* 危险操作保留红色语义，只纳入玻璃按钮的高度、圆角与阴影。 */
.btn.danger{background:var(--dsw-static-red-500);border-color:transparent;color:#fff;box-shadow:inset 0 1px 0 oklch(100% 0 0 / .22),0 6px 14px -10px color-mix(in srgb,var(--dsw-static-red-500) 55%,transparent)}
.btn.danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-static-red-500) 90%,var(--dsw-static-neutral-bluish-1000))}
.btn.danger:active:not(:disabled){background:color-mix(in srgb,var(--dsw-static-red-500) 84%,var(--dsw-static-neutral-bluish-1000))}
.petBar .select{flex:1;min-width:0}
.empty{padding:16px 0;font-size:13px;color:var(--dsw-alias-label-tertiary)}
/* 640–899：紧凑竖栏；≥900：标准栏宽，两者都保持四周 12px 外边距的浮动卡片。 */
@media (min-width:640px) and (max-width:899px){
  .shell{grid-template-columns:calc(var(--dshpet-rail-w-compact) + 24px) minmax(0,1fr)}
  .sideFoot{display:none}
}
/* <640：单列 + 顶部横条，.brand 只留 24px logo；七个页签收掉图标与项内距、折成两行，不做横向滚动。 */
@media (max-width:639px){
  .shell{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
  .side{flex-direction:row;align-items:center;margin:0;padding:7px 10px;border-width:0 0 1px;border-radius:0;gap:8px}
  .brand{padding:0;gap:0;flex:none}
  .brand span{display:none}
  .nav{flex:1;flex-direction:row;min-width:0}
  .navList{flex-direction:row;flex-wrap:wrap;gap:4px;min-height:0}
  .navCell{flex:0 0 auto;height:36px;padding:0 10px;border-radius:12px}
  .navGlyph{display:none}
  .navLabel{flex:none}
  .navSep,.sideFoot{display:none}
  .scroll{padding:16px 16px 4px}
  .actionBar{padding:8px 16px}
  .grid2,.grid3{grid-template-columns:1fr}
}
/* 不支持 backdrop-filter 时浮层退回主题实色，避免透明底压不住背后的文字。 */
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.selectMenu{background:var(--dshpet-glass-fallback)}}
/* 过渡只在允许动效时启用；属性白名单里没有 transform，导航不会在悬停时位移。 */
@media(prefers-reduced-motion:no-preference){.btn,.tab{transition:background-color .12s ease,border-color .12s ease,box-shadow .12s ease,color .12s ease}.navCell{transition:background-color .14s ease,border-color .14s ease,box-shadow .14s ease,color .14s ease}.rowCheck input{transition:background-color .16s ease,box-shadow .16s ease}.rowCheck input::after{transition:transform .18s cubic-bezier(.2,.8,.2,1)}.selectTrigger{transition:background-color .12s ease,border-color .12s ease,box-shadow .12s ease}.selectChevron{transition:transform .14s ease}.comboToggle{transition:background-color .12s ease,box-shadow .12s ease}}
${PANEL_CSS}
`;
