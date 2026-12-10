/**
 * 设置页 HTML 外壳：左侧拟态玻璃分区导航 + 右侧内容区，配置页把桌宠与 AI 两块合并在一处。
 *
 * 页面只在本机回环上由 ./server 提供；CSP 是 `style-src 'self'`，所以这里不许出现内联样式，
 * 也不许内联脚本。桌宠配置面板的内容依赖 GET /config，初始只有一句占位文案。
 * 图标走设置页自己的公开资源路径（/standalone-ai/icon.png），内容读自包内 assets/logo.png，
 * 不复制第二份图；不能用插件路由 /logo——浏览器取 favicon 不带 Origin 也不带令牌，会被判成文件来源而 403。
 * 导航项以 `data-tab` 声明，脚本按约定找 `panel-<tab>`，新增分区只需照此加一对按钮与面板。
 * 六个设置板块（pet / look / motion / talk / system / advanced）的 id、名称与顺序必须与
 * DSH 版设置页和 zh 字典逐字一致；对话面板排在它们之前，用 .navSep 与设置板块分组，它本身不是设置板块。
 * 设置板块的动态卡片由脚本按板块 id 追加到对应的 `#section-<id>` 宿主；talk 面板中间夹着静态的
 * AI 表单，所以它的后半段卡片落在 `#section-talk-tail`（顺序与 DSH 版 Voice → Model → Memory → Balance 对齐）。
 * @module dsh-pet/src/standalone/settings-page/chrome
 */

/**
 * 「对话」页签的气泡内部路径：它不属于六个设置板块，但外壳与板块图标完全相同。
 */
const CHAT_GLYPH =
  '<path d="M3 3.4h10a1.1 1.1 0 0 1 1.1 1.1v5.6A1.1 1.1 0 0 1 13 11.2H8.2L5 13.6v-2.4H3a1.1 1.1 0 0 1-1.1-1.1V4.5A1.1 1.1 0 0 1 3 3.4Z"/>';

/**
 * 六个设置板块的线性图标内部路径（16×16 坐标）：宠物、外观与场景、动作与手感、语音与对话、系统与交互、高级与数据。
 * 与 DSH 版 `client/settings.ts` 的 `NAV_GLYPHS` 是同一套 path 数据，两边必须逐字一致；
 * 独立模式的 `settings.test.ts` 会读那份源码核对，避免两套图标悄悄分叉。
 */
const SECTION_GLYPHS: Record<string, string> = {
  // 宠物：四趾 + 掌垫。
  pet: '<path d="M8 8.9c-1.8 0-3.3 1.2-3.3 2.4 0 .8.9 1.3 2 1.3.6 0 1.1-.2 1.3-.3.2.1.7.3 1.3.3 1.1 0 2-.5 2-1.3 0-1.2-1.5-2.4-3.3-2.4Z"/><circle cx="4.9" cy="5.7" r="1"/><circle cx="6.95" cy="4.25" r="1"/><circle cx="9.05" cy="4.25" r="1"/><circle cx="11.1" cy="5.7" r="1"/>',
  // 外观与场景：相框里一轮太阳与山脊。
  look: '<rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.8"/><circle cx="5.8" cy="6.2" r="1.1"/><path d="M3.4 11.6l2.9-3 2.1 2.1 1.6-1.5 2.6 2.4"/>',
  // 动作与手感：向右滚动的球与三道速度线。
  motion: '<circle cx="9.9" cy="8.1" r="3.1"/><path d="M2 5.7h2.6M1.7 8.1h2.9M2.4 10.5h2.2"/>',
  // 语音与对话：麦克风。
  talk: '<rect x="6.2" y="2.6" width="3.6" height="6" rx="1.8"/><path d="M4.6 8.2v.5a3.4 3.4 0 0 0 6.8 0v-.5M8 12.1v1.7M6.3 13.8h3.4"/>',
  // 系统与交互：齿轮（外圈 + 轮毂 + 八齿）。
  system:
    '<circle cx="8" cy="8" r="3.3"/><circle cx="8" cy="8" r="1.35"/><path d="M11.3 8h1.6M8 11.3v1.6M4.7 8H3.1M8 4.7V3.1M10.33 10.33l1.14 1.14M5.67 10.33 4.53 11.47M5.67 5.67 4.53 4.53M10.33 5.67l1.14-1.14"/>',
  // 高级与数据：数据库圆柱。
  advanced:
    '<ellipse cx="8" cy="4.4" rx="4.4" ry="1.7"/><path d="M3.6 4.4v7.2a4.4 1.7 0 0 0 8.8 0V4.4M3.6 8.1a4.4 1.7 0 0 0 8.8 0"/>',
};

/**
 * 把图标内部路径包成 16×16 线性 svg：七个页签（对话 + 六个板块）共用同一套外壳，
 * 描边属性放在根上由子元素继承，路径本身不重复写 fill / stroke。
 * @param inner - 图标内部的 SVG 元素串。
 * @returns 完整的 svg 元素串。
 */
const navGlyph = (inner: string): string =>
  `<svg class="navGlyph" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

/** 设置页 HTML。 */
export const settingsPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><base href="/"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>桌宠设置</title><link rel="icon" type="image/png" href="/standalone-ai/icon.png"><link rel="stylesheet" href="/standalone-ai/settings.css">
<script src="/standalone-ai/settings.js" defer></script><script src="/standalone-ai/chat-panel.js" defer></script></head><body>
<main class="shell">
<aside class="side">
<div class="brand"><img class="brandLogo" src="/standalone-ai/icon.png" alt=""><span>桌宠</span></div>
<nav class="nav" aria-label="设置分区"><div class="navList" role="tablist" aria-orientation="vertical">
<button type="button" class="navCell" role="tab" id="tab-chat" data-tab="chat" title="对话" aria-controls="panel-chat" aria-selected="true" tabindex="0">${navGlyph(CHAT_GLYPH)}<span class="navLabel">对话</span></button>
<div class="navSep" role="presentation" aria-hidden="true"></div>
<button type="button" class="navCell" role="tab" id="tab-pet" data-tab="pet" title="宠物" aria-controls="panel-pet" aria-selected="false" tabindex="-1">${navGlyph(SECTION_GLYPHS.pet)}<span class="navLabel">宠物</span></button>
<button type="button" class="navCell" role="tab" id="tab-look" data-tab="look" title="外观与场景" aria-controls="panel-look" aria-selected="false" tabindex="-1">${navGlyph(SECTION_GLYPHS.look)}<span class="navLabel">外观与场景</span></button>
<button type="button" class="navCell" role="tab" id="tab-motion" data-tab="motion" title="动作与手感" aria-controls="panel-motion" aria-selected="false" tabindex="-1">${navGlyph(SECTION_GLYPHS.motion)}<span class="navLabel">动作与手感</span></button>
<button type="button" class="navCell" role="tab" id="tab-talk" data-tab="talk" title="语音与对话" aria-controls="panel-talk" aria-selected="false" tabindex="-1">${navGlyph(SECTION_GLYPHS.talk)}<span class="navLabel">语音与对话</span></button>
<button type="button" class="navCell" role="tab" id="tab-system" data-tab="system" title="系统与交互" aria-controls="panel-system" aria-selected="false" tabindex="-1">${navGlyph(SECTION_GLYPHS.system)}<span class="navLabel">系统与交互</span></button>
<button type="button" class="navCell" role="tab" id="tab-advanced" data-tab="advanced" title="高级与数据" aria-controls="panel-advanced" aria-selected="false" tabindex="-1">${navGlyph(SECTION_GLYPHS.advanced)}<span class="navLabel">高级与数据</span></button>
</div></nav>
<div class="sideFoot">独立模式</div>
</aside>
<div class="main">
<div class="options">
<section class="panel" id="panel-chat" role="tabpanel" aria-labelledby="tab-chat">
<div class="pet-chat-host" id="pet-chat-root"></div>
</section>
<section class="panel" id="panel-pet" role="tabpanel" aria-labelledby="tab-pet" hidden>
<div class="scroll" id="scroll-pet"><div id="section-pet"><p class="empty">正在读取本机配置…</p></div></div>
</section>
<section class="panel" id="panel-look" role="tabpanel" aria-labelledby="tab-look" hidden>
<div class="scroll" id="scroll-look"><div id="section-look"></div></div>
</section>
<section class="panel" id="panel-motion" role="tabpanel" aria-labelledby="tab-motion" hidden>
<div class="scroll" id="scroll-motion"><div id="section-motion"></div></div>
</section>
<section class="panel" id="panel-talk" role="tabpanel" aria-labelledby="tab-talk" hidden>
<div class="scroll" id="scroll-talk">
<div id="section-talk"></div>
<form id="settings" aria-describedby="privacy">
<div class="card"><div class="cardHead"><h2 class="cardTitle">模型连接</h2></div>
<p class="cardHint">独立模式自己连服务商，不经过 DSH；所有配置只保存在当前机器。</p>
<div class="field"><span class="fieldLabel" id="service-label">服务商</span><div id="service-host"></div><p class="fieldHint" id="service-note">选定后自动填好协议与地址，密钥和模型按服务分开保存，换服务不会互相覆盖。自定义服务商没有余额接口。</p></div>
<div class="field"><span class="fieldLabel" id="protocol-label">接口协议</span><div id="protocol-host"></div></div>
<div class="field"><label for="baseUrl">接口地址（Base URL）</label><input id="baseUrl" name="baseUrl" type="url" placeholder="https://example.com/v1" maxlength="2048" spellcheck="false" aria-describedby="endpoint-note"><p class="fieldHint" id="endpoint-note">服务商提供的基础接口地址，支持 HTTP 与 HTTPS，通常以 /v1 结尾。不要把密钥放进地址。</p></div>
<div class="field"><label for="model">模型名称</label><div class="combo" id="model-combo"><input id="model" name="model" type="text" maxlength="200" placeholder="填写或拉取服务商的模型 ID，例如 deepseek-chat" spellcheck="false" aria-describedby="model-note"><button id="model-toggle" class="comboToggle" type="button" aria-label="拉取并选择模型" aria-haspopup="listbox" aria-expanded="false"></button></div><p class="fieldHint" id="model-note">可以直接手填；点右侧箭头向端点拉取可用列表后选择。拉取只用本次填写的地址与密钥，不会保存。</p><p class="status" id="model-result" role="status" aria-live="polite"></p></div>
<div class="field"><label for="apiKey"><span id="key-label">API 密钥</span> <span class="hintInline" id="key-state">尚未读取</span></label><input id="apiKey" name="apiKey" type="password" autocomplete="new-password" maxlength="8192" placeholder="留空保留已保存的密钥" aria-describedby="key-note"><div class="keyActions" id="key-actions" hidden><button id="key-delete" class="btn ghost" type="button">删除已保存的密钥</button></div><p id="key-note" class="fieldHint">密钥只写入本机配置，不会回显。留空会保留这个服务商已保存的那把；要彻底删除请点上面的按钮。</p></div>
<div class="field"><label for="deepseekApiKey">DeepSeek 语音密钥 <span class="hintInline" id="deepseek-key-state">尚未读取</span></label><input id="deepseekApiKey" name="deepseekApiKey" type="password" autocomplete="new-password" maxlength="4096" placeholder="留空保留已保存的密钥" aria-describedby="deepseek-key-note"><div class="keyActions" id="deepseek-key-actions" hidden><button id="deepseek-key-delete" class="btn ghost" type="button">删除已保存的语音密钥</button></div><p id="deepseek-key-note" class="fieldHint">只给 DeepSeek 语音合成与识别用，和上面的对话密钥分开存——对话走别家服务商时也能单独用 DeepSeek 语音。留空则依次沿用「服务商选 DeepSeek 官方时的那把密钥」，最后才回落 DSH 凭据。</p></div>
<div class="field"><p class="fieldHint" id="balance-note">余额查询默认跟随上方服务商，用的就是这家已保存的那把密钥；想单独指定别家，在「余额」卡里选（即配置 <code>main.balanceProvider</code>）。自定义服务商没有余额接口。</p><div class="testRow"><button id="balance-btn" class="btn ghost" type="button" disabled>查询余额</button><span id="balance-result" class="status" role="status" aria-live="polite"></span></div></div>
<div class="testRow"><button id="test-btn" class="btn" type="button">测试连接</button><span id="test-result" class="status" role="status" aria-live="polite"></span></div>
</div>
<p id="privacy" class="fineprint">所有配置与密钥仅保存在当前机器。</p>
</form>
<div id="section-talk-tail"></div>
</div>
</section>
<section class="panel" id="panel-system" role="tabpanel" aria-labelledby="tab-system" hidden>
<div class="scroll" id="scroll-system"><div id="section-system"></div></div>
</section>
<section class="panel" id="panel-advanced" role="tabpanel" aria-labelledby="tab-advanced" hidden>
<div class="scroll" id="scroll-advanced"><div id="section-advanced"></div></div>
</section>
</div>
<div class="actionBar" id="action-bar" hidden>
<div class="actionGroup" id="pet-group"><span class="dirty" id="dirty-pet" hidden>桌宠有未保存的改动</span><p class="status" id="pet-status" role="status" aria-live="polite"></p><button class="btn primary" id="pet-save" type="button" disabled>保存桌宠配置</button></div>
<div class="actionGroup" id="ai-group" hidden><span class="dirty" id="dirty-ai" hidden>AI 有未保存的改动</span><p class="status" id="status" role="status" aria-live="polite">正在读取本机设置…</p><button id="save" class="btn primary" type="submit" form="settings" disabled>保存 AI 设置</button></div>
</div>
</div>
</main>
<noscript>需要启用 JavaScript 才能保存设置。请从桌宠右键菜单打开本页。</noscript>
</body></html>`;
