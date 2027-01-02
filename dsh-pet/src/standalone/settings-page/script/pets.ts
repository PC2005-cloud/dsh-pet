/**
 * 「桌宠配置」面板的草稿与保存：条目切换、实例列表的读入、面板装配与两个写接口。
 *
 * 编辑的是一份草稿（state.pets），点保存写盘；卡片恢复默认会确认后立即保存（见 ./globals）。
 * main 条目连同全局字段走 PUT /config，其余条目走 POST /pet-config。
 * 单只宠物的字段与增删见 ./pet-card，条目级全局字段见 ./globals。
 * @module dsh-pet/src/standalone/settings-page/script/pets
 */

/** 生成宠物面板片段。 */
export function petsScript(): string {
  return `
function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 原配置里的 physics 段，用来判断哪些可选键「本来就有」。 */
let physicsSource = null;

/** 动作频率权重：缺字段或非法项回落到内置默认，三项各自独立判定。 */
function pickWeights(raw) {
  const base = Object.assign({}, FALLBACK_WEIGHTS);
  if (!raw || typeof raw !== 'object') return base;
  for (const key of ['idle', 'turn', 'move']) {
    const value = Number(raw[key]);
    if (Number.isFinite(value) && value >= 0) base[key] = value;
  }
  return base;
}

/** 长期记忆段：provider 与 powercontext 都齐全才认，否则给空 provider（= 不提交，保留旧值）。 */
function pickMemory(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const conf = source.powercontext && typeof source.powercontext === 'object' ? source.powercontext : {};
  return {
    provider: typeof source.provider === 'string' ? source.provider : '',
    powercontext: {
      endpoint: typeof conf.endpoint === 'string' ? conf.endpoint : '',
      token: typeof conf.token === 'string' ? conf.token : '',
      optimizeQuery: conf.optimizeQuery === true,
    },
  };
}

function pickGlobals(main, trackPhysicsSource) {
  const source = main || {};
  const physics = source.physics && typeof source.physics === 'object' ? source.physics : null;
  if (trackPhysicsSource !== false) physicsSource = physics;
  return {
    notificationsEnabled: source.notificationsEnabled !== false,
    // 与 voiceNotifyEnabled 同理：本项默认关，字段缺失时不能显示成已勾选，
    // 否则设置页显示「开」而消费端拿到 undefined 当成「关」，两边打架。
    notifyWhenFocused: source.notifyWhenFocused === true,
    clickSoundEnabled: source.clickSoundEnabled !== false,
    clickSoundVolume: typeof source.clickSoundVolume === 'number' ? source.clickSoundVolume : 0.5,
    clickSoundName:
      typeof source.clickSoundName === 'string' && source.clickSoundName ? source.clickSoundName : DEFAULT_CLICK_SOUND_NAME,
    nameTooltipEnabled: source.nameTooltipEnabled !== false,
    automationSilent: source.automationSilent === true,
    menu: Array.isArray(source.menu) ? source.menu.filter((item) => typeof item === 'string') : [],
    whisperImageEnabled: source.whisperImageEnabled === true,
    whisperScreenshotEnabled: source.whisperScreenshotEnabled === true,
    chatImageEnabled: source.chatImageEnabled === true,
    chatAnimationEnabled: source.chatAnimationEnabled === true,
    confineToScreen: source.confineToScreen === true,
    alwaysOnTop: source.alwaysOnTop !== false,
    showInTaskbar: source.showInTaskbar === true,
    trayEnabled: source.trayEnabled !== false,
    port: isValidPort(source.port) ? source.port : null,
    voiceEnabled: source.voiceEnabled === true,
    voiceName: typeof source.voiceName === 'string' && source.voiceName ? source.voiceName : DEFAULT_VOICE_ID,
    // 识别实现：独立模式只有内置几家，缺值时留空——空值不提交，服务端保留原值
    speechProvider: typeof source.speechProvider === 'string' ? source.speechProvider : '',
    // 余额服务商：空串是有效值（= 跟随当前对话服务商），与上面 speechProvider 的空值语义不同，照常提交
    balanceProvider: typeof source.balanceProvider === 'string' ? source.balanceProvider : '',
    // 长期记忆：整段读，缺段或空实现都表示「还没配」
    memory: pickMemory(source.memory),
    // 天气城市覆盖：空串是有效值（= 跟随 IP 自动定位），与上面 speechProvider 的空值语义不同，照常提交
    environmentCity: typeof source.environmentCity === 'string' ? source.environmentCity : '',
    voiceVolume: typeof source.voiceVolume === 'number' ? source.voiceVolume : 1,
    voiceWhisperEnabled: source.voiceWhisperEnabled !== false,
    voiceTodoEnabled: source.voiceTodoEnabled !== false,
    // 与 voiceTodo/voiceWhisper 的 !== false 写法不同：本项默认关，字段缺失时不能显示成已勾选，
    // 否则设置页显示「开」而播放端拿到 undefined 当成「关」，两边打架。
    voiceNotifyEnabled: source.voiceNotifyEnabled === true,
    physics: Object.assign({}, FALLBACK_PHYSICS, source.physics || {}, {
      impactAnimEnabled: !source.physics || source.physics.impactAnimEnabled !== false,
    }),
    font: Object.assign({}, FALLBACK_FONT, source.font || {}),
    chatMemoryRounds: Number.isFinite(Number(source.chatMemoryRounds)) ? Number(source.chatMemoryRounds) : 0,
    chatImageLimit: Number.isFinite(Number(source.chatImageLimit)) ? Number(source.chatImageLimit) : 0,
    // 笔记面板缩放：0/缺失都不可用（会被夹到下限），所以只认正数，其余回落到 1。
    notePanelScale:
      Number.isFinite(Number(source.notePanelScale)) && Number(source.notePanelScale) > 0
        ? Number(source.notePanelScale)
        : 1,
    animationWeights: pickWeights(source.animationWeights),
  };
}

function initDrafts(config) {
  state.config = config;
  state.globals = pickGlobals(config.main);
  state.pets = {};
  state.prompts = {};
  for (const key of Object.keys(config)) {
    const conf = config[key];
    if (!conf || !Array.isArray(conf.pets)) continue;
    state.pets[key] = cloneJson(conf.pets);
    if (typeof conf.whisperPrompt === 'string') state.prompts[key] = conf.whisperPrompt;
  }
  if (!state.pets.main) state.pets.main = [];
  if (!state.pets[state.entry]) state.entry = 'main';
}

function currentPets() {
  return state.pets[state.entry] || [];
}

function currentPet() {
  return currentPets()[state.petIndex];
}

function kindTabs() {
  const keys = Object.keys(state.pets);
  return make('div', { class: 'dsh-pet-cfg__kinds' }, [
    make('span', { class: 'dsh-pet-cfg__tabsLabel', text: '种类' }),
    ...keys.map((key) => {
      const tab = make('button', {
        type: 'button',
        class: 'dsh-pet-cfg__tab' + (key === state.entry ? ' is-active' : ''),
        text: (key === 'main' ? '内置' : key) + ' (' + state.pets[key].length + ')',
      });
      tab.addEventListener('click', () => {
        state.entry = key;
        state.petIndex = 0;
        renderPetsPanel();
      });
      return tab;
    }),
  ]);
}

function petTabs() {
  const list = currentPets();
  const tabs = list.map((pet, index) => {
    const percent =
      pet.sizePercent === undefined || pet.sizePercent >= 100 ? '' : ' / ' + pet.sizePercent + '%';
    const tab = make('button', {
      type: 'button',
      class: 'dsh-pet-cfg__tab' + (index === state.petIndex ? ' is-active' : ''),
      text: (pet.name || pet.id) + ' (' + pet.size + 'px' + percent + ')',
    });
    tab.addEventListener('click', () => {
      state.petIndex = index;
      renderPetsPanel();
    });
    return tab;
  });
  const add = make('button', {
    type: 'button',
    class: 'dsh-pet-cfg__tab is-ghost',
    text: '+ 添加宠物',
  });
  add.addEventListener('click', addPet);
  return make('div', { class: 'dsh-pet-cfg__tabs' }, [
    make('span', { class: 'dsh-pet-cfg__tabsLabel', text: '宠物列表' }),
    ...tabs,
    add,
  ]);
}

function packNote() {
  return card('条目说明', null, [
    make('p', { class: 'dsh-pet-cfg__note', text: '这个条目来自文件宠物，只保存它自己的实例；全局开关与语音外观在「内置」里改。' }),
  ]);
}

function renderPetsPanel() {
  const host = byId('pet-cards');
  if (!host) return;
  if (typeof closeMenu === 'function') closeMenu();
  if (typeof closeMenuCard === 'function') closeMenuCard();
  host.textContent = '';
  host.append(kindTabs());
  host.append(petTabs());
  host.append(petCard());
  if (state.entry === 'main') {
    for (const builder of globalCards()) host.append(builder());
  } else {
    host.append(packNote());
  }
}

/** 提交用的 physics 段：原配置没写过的可选键不带出去，避免保存时凭空补键。 */
function physicsBody() {
  const out = Object.assign({}, state.globals.physics);
  for (const key of ['tiltGravity', 'shakeThrow', 'hapticEnabled']) {
    if (!physicsSource || !(key in physicsSource)) delete out[key];
  }
  return out;
}

function petsBody() {
  return Object.assign({ pets: state.pets.main }, {
    port: state.globals.port,
    notificationsEnabled: state.globals.notificationsEnabled,
    notifyWhenFocused: state.globals.notifyWhenFocused,
    clickSoundEnabled: state.globals.clickSoundEnabled,
    clickSoundVolume: state.globals.clickSoundVolume,
    clickSoundName: state.globals.clickSoundName,
    nameTooltipEnabled: state.globals.nameTooltipEnabled,
    automationSilent: state.globals.automationSilent,
    menu: state.globals.menu,
    whisperImageEnabled: state.globals.whisperImageEnabled,
    whisperScreenshotEnabled: state.globals.whisperScreenshotEnabled,
    chatImageEnabled: state.globals.chatImageEnabled,
    chatAnimationEnabled: state.globals.chatAnimationEnabled,
    confineToScreen: state.globals.confineToScreen,
    alwaysOnTop: state.globals.alwaysOnTop,
    showInTaskbar: state.globals.showInTaskbar,
    trayEnabled: state.globals.trayEnabled,
    voiceEnabled: state.globals.voiceEnabled,
    voiceName: state.globals.voiceName,
    voiceVolume: state.globals.voiceVolume,
    voiceWhisperEnabled: state.globals.voiceWhisperEnabled,
    voiceTodoEnabled: state.globals.voiceTodoEnabled,
    voiceNotifyEnabled: state.globals.voiceNotifyEnabled,
    // 空串 = 还没读到成品值：不提交，免得用一个本地猜的实现覆盖配置
    ...(state.globals.speechProvider ? { speechProvider: state.globals.speechProvider } : {}),
    // 余额服务商与语音识别不同：空串是有效值（= 跟随当前对话服务商），必须照常提交
    balanceProvider: state.globals.balanceProvider || '',
    // 记忆段整段提交；provider 或地址为空 = 还没读到成品值，不提交，免得覆盖配置
    ...(state.globals.memory.provider && state.globals.memory.powercontext.endpoint ? { memory: state.globals.memory } : {}),
    // 城市覆盖与上面不同：空串是有效值（= 恢复自动定位），必须照常提交
    environmentCity: state.globals.environmentCity || '',
    physics: physicsBody(),
    font: state.globals.font,
    chatMemoryRounds: state.globals.chatMemoryRounds,
    chatImageLimit: state.globals.chatImageLimit,
    notePanelScale: state.globals.notePanelScale,
    animationWeights: state.globals.animationWeights,
  });
}

async function savePets() {
  const status = byId('pet-status');
  const saveBtn = byId('pet-save');
  if (state.entry === 'main' && !isValidPort(state.globals.port)) {
    setStatus(status, '监听端口必须是 ' + PORT_MIN + '–' + PORT_MAX + ' 的整数。', 'error');
    return;
  }
  if (state.entry === 'main' && currentPets().length === 0) {
    setStatus(status, '默认条目至少要保留一只宠物，否则宿主会拒绝保存。', 'error');
    return;
  }
  saveBtn.disabled = true;
  setStatus(status, '正在保存…');
  try {
    let merged;
    if (state.entry === 'main') {
      merged = await callApi('PUT', '/config', petsBody());
      if (merged && merged.ok === false && merged.reason === 'user-config-unparsable') {
        const file = merged.userFile ? String(merged.userFile) : '用户配置';
        const confirmed = await confirmDialog({
          title: '配置文件无法解析',
          text: file + '\\n继续保存会按白名单重建这个文件，里面其它内容会丢失。',
          confirmLabel: '覆盖保存',
          danger: true,
        });
        if (!confirmed) {
          setStatus(status, '已取消保存。', 'error');
          return;
        }
        merged = await callApi('PUT', '/config?force=1', petsBody());
      }
    } else {
      merged = await callApi('POST', '/pet-config', { entry: state.entry, pets: currentPets() });
    }
    if (!merged || merged.ok === false) {
      setStatus(status, (merged && (merged.message || merged.reason)) || '宿主拒绝了这次保存。', 'error');
      return;
    }
    initDrafts(merged);
    markDirty(false);
    renderPetsPanel();
    setStatus(status, '已保存到本机。', 'ok');
  } catch (error) {
    setStatus(status, error && error.message ? error.message : String(error), 'error');
  } finally {
    saveBtn.disabled = false;
  }
}
`;
}
