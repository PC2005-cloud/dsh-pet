/**
 * 设置页 HTML 外壳：左侧固定分区导航 + 右侧内容区，配置页把桌宠与 AI 两块合并在一处。
 *
 * 页面只在本机回环上由 ./server 提供；CSP 是 `style-src 'self'`，所以这里不许出现内联样式，
 * 也不许内联脚本。桌宠配置面板的内容依赖 GET /config，初始只有一句占位文案。
 * 图标走设置页自己的公开资源路径（/standalone-ai/icon.png），内容读自包内 assets/logo.png，
 * 不复制第二份图；不能用插件路由 /logo——浏览器取 favicon 不带 Origin 也不带令牌，会被判成文件来源而 403。
 * 导航项以 `data-tab` 声明，脚本按约定找 `panel-<tab>`，新增分区只需照此加一对按钮与面板。
 * @module dsh-pet/src/standalone/settings-page/chrome
 */

/** 设置页 HTML。 */
export const settingsPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><base href="/"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>桌宠设置</title><link rel="icon" type="image/png" href="/standalone-ai/icon.png"><link rel="stylesheet" href="/standalone-ai/settings.css">
<script src="/standalone-ai/settings.js" defer></script><script src="/standalone-ai/chat-panel.js" defer></script></head><body>
<main class="shell">
<aside class="side">
<div class="brand"><img class="brandLogo" src="/standalone-ai/icon.png" alt=""><span>桌宠</span></div>
<nav class="nav" aria-label="设置分区"><div class="navList" role="tablist">
<button type="button" class="navCell" role="tab" id="tab-chat" data-tab="chat" data-title="对话" aria-controls="panel-chat" aria-selected="true"><svg class="navGlyph" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.4h10a1.1 1.1 0 0 1 1.1 1.1v5.6A1.1 1.1 0 0 1 13 11.2H8.2L5 13.6v-2.4H3a1.1 1.1 0 0 1-1.1-1.1V4.5A1.1 1.1 0 0 1 3 3.4Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg><span class="navLabel">对话</span></button>
<button type="button" class="navCell" role="tab" id="tab-config" data-tab="config" data-title="配置" aria-controls="panel-config" aria-selected="false"><svg class="navGlyph" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M2.6 4.6h10.8M2.6 11.4h10.8"/><circle cx="6.2" cy="4.6" r="1.6" fill="currentColor" stroke="none"/><circle cx="9.8" cy="11.4" r="1.6" fill="currentColor" stroke="none"/></g></svg><span class="navLabel">配置</span></button>
</div></nav>
<div class="sideFoot">独立模式</div>
</aside>
<div class="main">
<div class="topbar"><h1 class="pageTitle" id="page-title">对话</h1><span class="dirty" id="dirty" hidden>有未保存的改动</span></div>
<div class="options">
<section class="panel" id="panel-config" role="tabpanel" aria-labelledby="tab-config" hidden>
<div class="scroll">
<div id="pet-config" class="dsh-pet-cfg">
<div id="pet-cards"><p class="empty">正在读取本机配置…</p></div>
<div class="footer"><p class="status" id="pet-status" role="status" aria-live="polite"></p><button class="btn primary" id="pet-save" type="button" disabled title="Ctrl+S / Cmd+S">保存</button></div>
</div>
<form id="settings" class="dsh-pet-cfg" aria-describedby="privacy">
<div class="dsh-pet-cfg__card">
<div class="dsh-pet-cfg__cardHead">
<span class="dsh-pet-cfg__cardTitle">模型连接</span>
<i class="dsh-pet-cfg__q" data-tip="独立模式自己连服务商，不经过 DSH。" aria-label="独立模式自己连服务商，不经过 DSH。" role="img">?</i>
</div>
<div class="dsh-pet-cfg__grid2">
<div class="dsh-pet-cfg__field">
<span class="dsh-pet-cfg__flabel" id="service-label">服务商 <i class="dsh-pet-cfg__q" data-tip="选定后自动填好协议与地址，密钥和模型按服务分开保存，换服务不会互相覆盖。自定义服务商没有余额接口。" aria-label="选定后自动填好协议与地址，密钥和模型按服务分开保存，换服务不会互相覆盖。自定义服务商没有余额接口。" role="img">?</i></span>
<div id="service-host"></div>
</div>
<div class="dsh-pet-cfg__field">
<span class="dsh-pet-cfg__flabel" id="protocol-label">接口协议</span>
<div id="protocol-host"></div>
</div>
</div>
<div class="dsh-pet-cfg__grid2">
<div class="dsh-pet-cfg__field">
<label class="dsh-pet-cfg__flabel" for="baseUrl">接口地址（Base URL） <i class="dsh-pet-cfg__q" data-tip="服务商提供的基础接口地址，支持 HTTP 与 HTTPS，通常以 /v1 结尾。不要把密钥放进地址。" aria-label="服务商提供的基础接口地址，支持 HTTP 与 HTTPS，通常以 /v1 结尾。不要把密钥放进地址。" role="img">?</i></label>
<input class="dsh-pet-cfg__inp" id="baseUrl" name="baseUrl" type="url" placeholder="https://example.com/v1" maxlength="2048" spellcheck="false">
</div>
<div class="dsh-pet-cfg__field">
<label class="dsh-pet-cfg__flabel" for="model">模型名称 <i class="dsh-pet-cfg__q" data-tip="可以直接手填；点右侧按钮向端点拉取可用列表后选择。拉取只用本次填写的地址与密钥，不会保存。" aria-label="可以直接手填；点右侧按钮向端点拉取可用列表后选择。拉取只用本次填写的地址与密钥，不会保存。" role="img">?</i></label>
<div id="model-combo" class="dsh-pet-cfg__row">
<input class="dsh-pet-cfg__inp" id="model" name="model" type="text" maxlength="200" placeholder="填写或拉取服务商的模型 ID，例如 deepseek-chat" spellcheck="false">
<button id="model-toggle" class="dsh-pet-cfg__btn is-sm" type="button" aria-label="拉取并选择模型" aria-haspopup="listbox" aria-expanded="false"></button>
</div>
<p class="dsh-pet-cfg__msg" id="model-result" role="status" aria-live="polite"></p>
</div>
</div>
<div class="dsh-pet-cfg__grid2">
<div class="dsh-pet-cfg__field">
<label class="dsh-pet-cfg__flabel" for="apiKey"><span id="key-label">API 密钥</span> <span class="hintInline" id="key-state">尚未读取</span> <i class="dsh-pet-cfg__q" data-tip="密钥只写入本机配置，不会回显。留空会保留这个服务商已保存的那把；要彻底删除请点下方按钮。" aria-label="密钥只写入本机配置，不会回显。留空会保留这个服务商已保存的那把；要彻底删除请点下方按钮。" role="img">?</i></label>
<input class="dsh-pet-cfg__inp" id="apiKey" name="apiKey" type="password" autocomplete="new-password" maxlength="8192" placeholder="留空保留已保存的密钥">
<div class="keyActions" id="key-actions" hidden><button id="key-delete" class="dsh-pet-cfg__btn is-sm is-ghost" type="button">删除已保存的密钥</button></div>
</div>
<div class="dsh-pet-cfg__field">
<label class="dsh-pet-cfg__flabel" for="deepseekApiKey">DeepSeek 语音密钥 <span class="hintInline" id="deepseek-key-state">尚未读取</span> <i class="dsh-pet-cfg__q" data-tip="只给 DeepSeek 语音合成与识别用，和上面的对话密钥分开存——对话走别家服务商时也能单独用 DeepSeek 语音。留空则依次沿用「服务商选 DeepSeek 官方时的那把密钥」，最后才回落 DSH 凭据。" aria-label="只给 DeepSeek 语音合成与识别用，和上面的对话密钥分开存——对话走别家服务商时也能单独用 DeepSeek 语音。留空则依次沿用「服务商选 DeepSeek 官方时的那把密钥」，最后才回落 DSH 凭据。" role="img">?</i></label>
<input class="dsh-pet-cfg__inp" id="deepseekApiKey" name="deepseekApiKey" type="password" autocomplete="new-password" maxlength="4096" placeholder="留空保留已保存的密钥">
<div class="keyActions" id="deepseek-key-actions" hidden><button id="deepseek-key-delete" class="dsh-pet-cfg__btn is-sm is-ghost" type="button">删除已保存的密钥</button></div>
</div>
</div>
<div class="dsh-pet-cfg__grid2">
<div class="dsh-pet-cfg__field">
<span class="dsh-pet-cfg__flabel">连接检测 <i class="dsh-pet-cfg__q" data-tip="用当前填写的协议、地址、模型与密钥测试一次连接，不会保存配置。" aria-label="用当前填写的协议、地址、模型与密钥测试一次连接，不会保存配置。" role="img">?</i></span>
<div class="dsh-pet-cfg__row">
<button id="test-btn" class="dsh-pet-cfg__btn is-sm" type="button">测试连接</button>
<span id="test-result" class="dsh-pet-cfg__msg" role="status" aria-live="polite"></span>
</div>
</div>
<div class="dsh-pet-cfg__field">
<span class="dsh-pet-cfg__flabel">余额查询 <i class="dsh-pet-cfg__q" data-tip="余额查询默认跟随上方服务商，用的就是这家已保存的那把密钥；想单独指定别家，在「余额」卡里选（即配置 main.balanceProvider）。自定义服务商没有余额接口。" aria-label="余额查询默认跟随上方服务商，用的就是这家已保存的那把密钥；想单独指定别家，在「余额」卡里选（即配置 main.balanceProvider）。自定义服务商没有余额接口。" role="img">?</i></span>
<div class="dsh-pet-cfg__row">
<button id="balance-btn" class="dsh-pet-cfg__btn is-sm" type="button" disabled>查询余额</button>
<span id="balance-result" class="dsh-pet-cfg__msg" role="status" aria-live="polite"></span>
</div>
</div>
</div>
</div>
<p id="privacy" class="dsh-pet-cfg__note">所有配置与密钥仅保存在当前机器。</p>
<div class="footer"><p class="status" id="status" role="status" aria-live="polite">正在读取本机设置…</p><button id="save" class="btn primary" type="submit" disabled title="Ctrl+S / Cmd+S">保存</button></div>
</form>
</div>
</section>
<section class="panel" id="panel-chat" role="tabpanel" aria-labelledby="tab-chat">
<div class="pet-chat-host" id="pet-chat-root"></div>
</section>
</div>
</div>
</main>
<noscript>需要启用 JavaScript 才能保存设置。请从桌宠右键菜单打开本页。</noscript>
</body></html>`;
