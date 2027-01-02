/**
 * 设置页启动：分区切换、初次加载、保存按钮与快捷键接线。
 *
 * 配置页把桌宠与 AI 两块放在同一个面板里，各自加载各自的接口：桌宠读 /config，
 * AI 读 /standalone-ai/settings，两套保存互不影响。
 * 缺令牌时只提示、不发任何请求——本页所有写操作都依赖那次运行有效的凭证。
 * @module dsh-pet/src/standalone/settings-page/script/boot
 */

/** 生成启动片段。 */
export function bootScript(): string {
  return `
let protocolSelect = null;
let serviceSelect = null;

function mountProtocolSelect() {
  const host = byId('protocol-host');
  if (!host) return;
  protocolSelect = createSelect(
    [
      { value: 'openai-compatible', label: 'OpenAI 兼容' },
      { value: 'anthropic', label: 'Anthropic' },
    ],
    'openai-compatible',
    () => forgetModelOptions(),
    { plugin: true },
  );
  protocolSelect.root.firstElementChild.setAttribute('aria-labelledby', 'protocol-label');
  host.append(protocolSelect.root);
}

function mountServiceSelect() {
  const host = byId('service-host');
  if (!host) return;
  // 选项由 populateAi 读到的服务商目录重填；这里先给一项，避免首帧空白。
  serviceSelect = createSelect([{ value: 'custom', label: '自定义' }], 'custom', (picked) => {
    onServicePicked(picked);
  }, { plugin: true });
  serviceSelect.root.firstElementChild.setAttribute('aria-labelledby', 'service-label');
  host.append(serviceSelect.root);
}

function selectTab(name) {
  for (const cell of document.querySelectorAll('[data-tab]')) {
    const active = cell.dataset.tab === name;
    cell.setAttribute('aria-selected', active ? 'true' : 'false');
    const panel = byId('panel-' + cell.dataset.tab);
    if (panel) panel.hidden = !active;
    if (active && cell.dataset.title) {
      const title = byId('page-title');
      if (title) title.textContent = cell.dataset.title;
    }
  }
}

function wireTabs() {
  const cells = Array.prototype.slice.call(document.querySelectorAll('.navCell'));
  cells.forEach((cell, index) => {
    cell.addEventListener('click', () => selectTab(cell.dataset.tab));
    cell.addEventListener('keydown', (event) => {
      const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
      const backward = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
      if (!forward && !backward) return;
      event.preventDefault();
      const step = forward ? 1 : -1;
      const next = cells[(index + step + cells.length) % cells.length];
      next.focus();
      selectTab(next.dataset.tab);
    });
  });
}

async function loadVoiceCatalog() {
  // 音色与识别实现都是宿主目录：注册了哪些实现，页面就列哪些。
  // 拉不到就回落构建期注入的内置清单，至少内置实现还能选。
  try {
    const body = await callApi('GET', '/voice/voices');
    if (body && Array.isArray(body.providers)) {
      state.voiceOptions = body.providers.flatMap((group) =>
        (group.voices || []).map((voice) => ({
          id: voice.id,
          name: voice.name,
          tag: voice.tag || '',
          provider: group.name,
        })),
      );
    }
  } catch {
    /* 回落内置清单 */
  }
  try {
    const body = await callApi('GET', '/voice/hear-providers');
    if (body && Array.isArray(body.providers)) state.speechProviders = body.providers;
  } catch {
    /* 回落空列表：下拉只显示当前值 */
  }
  try {
    const body = await callApi('GET', '/memory/providers');
    if (body && Array.isArray(body.providers)) state.memoryProviders = body.providers;
  } catch {
    /* 回落空列表：下拉只显示当前值 */
  }
  try {
    const body = await callApi('GET', '/balance/providers');
    if (body && Array.isArray(body.providers)) state.balanceProviders = body.providers;
  } catch {
    /* 回落空列表：下拉只剩「跟随当前对话服务商」 */
  }
  try {
    const body = await callApi('GET', '/sound/list');
    if (body && Array.isArray(body.files)) {
      state.soundFiles = body.files.filter((name) => typeof name === 'string');
    }
  } catch {
    /* 回落空列表：下拉仍保留当前配置值 */
  }
}

async function loadPets() {
  const status = byId('pet-status');
  setStatus(status, '正在读取本机配置…');
  try {
    const config = await callApi('GET', '/config');
    const meta = await callApi('GET', '/config/meta').catch(() => null);
    const defaults = await callApi('GET', '/config/defaults').catch(() => null);
    if (!config || config.ok === false || !config.main) throw new Error('读取配置失败：宿主没有返回可用的配置。');
    state.meta = meta;
    state.defaults = defaults && defaults.main ? pickGlobals(defaults.main, false) : null;
    initDrafts(config);
    renderPetsPanel();
    byId('pet-save').disabled = false;
    setStatus(status, '');
  } catch (error) {
    setStatus(status, (error && error.message) || String(error), 'error');
  }
}

async function loadAi() {
  const status = byId('status');
  try {
    populateAi(await aiRequest('GET'));
    byId('save').disabled = false;
    setStatus(status, '设置只在本机保存。');
  } catch (error) {
    setStatus(status, (error && error.message) || String(error), 'error');
  }
}

function boot() {
  wireTips();
  wireTabs();
  selectTab('chat');
  // 刷新后地址栏里的令牌已被清掉，此时靠首次访问换来的 HttpOnly cookie 继续；
  // cookie 也没了的时候，各面板自己的请求会失败并显示重新打开设置的提示。
  mountServiceSelect();
  mountProtocolSelect();
  wireAiPanel();
  byId('pet-save').addEventListener('click', savePets);
  document.addEventListener('keydown', handleSettingsShortcut);
  window.addEventListener('beforeunload', (event) => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });
  // 目录先于配置渲染：voiceCard 要用它决定下拉里有哪些音色与识别实现
  loadVoiceCatalog().then(loadPets);
  loadAi();
}

function saveAllSettings() {
  const petSave = byId('pet-save');
  if (petSave && !petSave.disabled) void savePets();
  const aiSave = byId('save');
  const aiForm = byId('settings');
  if (aiSave && !aiSave.disabled && aiForm && typeof aiForm.requestSubmit === 'function') aiForm.requestSubmit();
}

function handleSettingsShortcut(event) {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
  if (String(event.key || '').toLowerCase() !== 's') return;
  const panel = byId('panel-config');
  if (!panel || panel.hidden) return;
  event.preventDefault();
  saveAllSettings();
}
`;
}
