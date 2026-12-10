/**
 * 设置页启动：分区切换、初次加载与保存按钮接线。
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
    () => {
      forgetModelOptions();
      markAiDirty(true);
    },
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
  });
  serviceSelect.root.firstElementChild.setAttribute('aria-labelledby', 'service-label');
  host.append(serviceSelect.root);
}

function selectTab(name) {
  for (const cell of document.querySelectorAll('[data-tab]')) {
    const active = cell.dataset.tab === name;
    cell.setAttribute('aria-selected', active ? 'true' : 'false');
    // roving tabindex：Tab 键只在选中项上停一次，方向键负责在项之间移动。
    cell.tabIndex = active ? 0 : -1;
    const panel = byId('panel-' + cell.dataset.tab);
    if (panel) panel.hidden = !active;
    if (active) {
      // 顶栏标题已并进浏览器标签页：板块名只保留导航上的可见文字这一份。
      const name = cell.textContent.trim();
      document.title = name ? '桌宠设置 · ' + name : '桌宠设置';
    }
  }
  // 对话不是设置板块：底部保存条只在六个设置板块里常驻，回到对话时让面板自己的输入区独占底部。
  const bar = byId('action-bar');
  if (bar) bar.hidden = name === 'chat';
  // AI 保存按钮只属于「语音与对话」：表单在别的板块是隐藏的，按钮也不该出现。
  const aiGroup = byId('ai-group');
  if (aiGroup) aiGroup.hidden = name !== 'talk';
  // 内容列回到顶部：每个板块有自己的滚动容器，切过去从头看。
  const scroller = byId('scroll-' + name);
  if (scroller) scroller.scrollTop = 0;
  syncTabAvailability();
}

/** 文件宠物条目下没有全局可编辑项的板块：说明只留在宠物板块，其余板块禁用。 */
const PACK_ONLY_LOCKED = ['look', 'motion', 'talk', 'system', 'advanced'];

function tabLocked(name) {
  return state.entry !== 'main' && PACK_ONLY_LOCKED.indexOf(name) >= 0;
}

/** 按当前条目同步导航可用性：禁用的页签置 aria-disabled、退出 Tab 序列，恢复默认条目后立即恢复。 */
function syncTabAvailability() {
  for (const cell of document.querySelectorAll('[data-tab]')) {
    const locked = tabLocked(cell.dataset.tab);
    if (locked) cell.setAttribute('aria-disabled', 'true');
    else cell.removeAttribute('aria-disabled');
    const active = cell.getAttribute('aria-selected') === 'true';
    cell.tabIndex = !locked && active ? 0 : -1;
  }
}

function wireTabs() {
  const cells = Array.prototype.slice.call(document.querySelectorAll('.navCell'));
  // 方向键只在可用页签之间循环；禁用的板块整块跳过。
  const enabledCells = () => cells.filter((cell) => cell.getAttribute('aria-disabled') !== 'true');
  cells.forEach((cell) => {
    cell.addEventListener('click', () => {
      if (cell.getAttribute('aria-disabled') === 'true') return;
      selectTab(cell.dataset.tab);
    });
    cell.addEventListener('keydown', (event) => {
      const list = enabledCells();
      const current = list.indexOf(cell);
      if (current < 0) return;
      let next = null;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = list[(current + 1) % list.length];
      else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = list[(current - 1 + list.length) % list.length];
      else if (event.key === 'Home') next = list[0];
      else if (event.key === 'End') next = list[list.length - 1];
      if (!next) return;
      event.preventDefault();
      // 方向键移动焦点同时切换板块；切换后焦点留在 tab 上，不落进面板。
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
}

async function loadPets() {
  const status = byId('pet-status');
  setStatus(status, '正在读取本机配置…');
  try {
    const config = await callApi('GET', '/config');
    const meta = await callApi('GET', '/config/meta').catch(() => null);
    if (!config || config.ok === false || !config.main) throw new Error('读取配置失败：宿主没有返回可用的配置。');
    state.meta = meta;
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
  wireTabs();
  selectTab('chat');
  // 刷新后地址栏里的令牌已被清掉，此时靠首次访问换来的 HttpOnly cookie 继续；
  // cookie 也没了的时候，各面板自己的请求会失败并显示重新打开设置的提示。
  mountServiceSelect();
  mountProtocolSelect();
  wireAiPanel();
  byId('pet-save').addEventListener('click', savePets);
  window.addEventListener('beforeunload', (event) => {
    if (!hasDirty()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  // 目录先于配置渲染：voiceCard 要用它决定下拉里有哪些音色与识别实现
  loadVoiceCatalog().then(loadPets);
  loadAi();
}
`;
}
