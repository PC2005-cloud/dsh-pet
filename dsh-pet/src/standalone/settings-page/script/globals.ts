/**
 * 「桌宠配置」面板的全局部分：开关、语音、外观、物理、移动端、对话模型、独立模式端口与落盘位置。
 *
 * 全部读写 state.globals（main 条目的全局字段），由 ./pets 的保存一并提交。
 * 卡片按 builder 数组返回，渲染时机由 ./pets 决定——这里不自己找容器。
 * @module dsh-pet/src/standalone/settings-page/script/globals
 */

/** 生成全局卡片片段。 */
export function globalsScript(): string {
  return `
const FONT_LABELS = {
  candy: '软糖体（内置）',
  yahei: '微软雅黑 / 苹方',
  youyuan: '幼圆',
  kaiti: '楷体',
  simsun: '宋体',
  comic: '漫画体',
  system: '系统默认',
};

function globalCards() {
  return [globalFlagsCard, voiceCard, fontCard, modelCard, memoryCard, balanceCard, physicsCard, motionCard, environmentCard, menuCard, portCard, advancedCard];
}

function setGlobal(key, value) {
  state.globals[key] = value;
}

function copyGlobalFields(source, keys) {
  for (const key of keys) state.globals[key] = source[key];
}

function resetGlobalFlagsDefaults(source) {
  copyGlobalFields(source, [
    'notificationsEnabled',
    'notifyWhenFocused',
    'automationSilent',
    'nameTooltipEnabled',
    'confineToScreen',
    'alwaysOnTop',
    'showInTaskbar',
    'trayEnabled',
  ]);
}

function resetVoiceDefaults(source) {
  copyGlobalFields(source, [
    'voiceEnabled',
    'clickSoundEnabled',
    'clickSoundVolume',
    'clickSoundName',
    'voiceName',
    'voiceVolume',
    'voiceWhisperEnabled',
    'voiceTodoEnabled',
    'voiceNotifyEnabled',
    'speechProvider',
  ]);
}

function resetFontDefaults(source) {
  state.globals.font = cloneJson(source.font);
}

function resetModelDefaults(source) {
  copyGlobalFields(source, [
    'chatMemoryRounds',
    'chatImageLimit',
    'whisperImageEnabled',
    'whisperScreenshotEnabled',
    'chatImageEnabled',
    'chatAnimationEnabled',
  ]);
}

function resetMemoryDefaults(source) {
  state.globals.memory = cloneJson(source.memory);
}

function resetPhysicsDefaults(source) {
  const keys = [
    'gravity',
    'restitution',
    'groundFriction',
    'throwPower',
    'ceilingBounce',
    'petCollision',
    'dragSpring',
    'impactAnimEnabled',
    'flightTilt',
  ];
  const next = {};
  for (const key of keys) next[key] = source.physics[key];
  state.globals.physics = Object.assign({}, state.globals.physics, next);
}

function resetMotionDefaults(source) {
  state.globals.animationWeights = cloneJson(source.animationWeights);
}

function resetEnvironmentDefaults(source) {
  state.globals.environmentCity = source.environmentCity;
}

function resetPortDefaults(source) {
  state.globals.port = source.port;
}

function resetButton(apply) {
  const node = button('恢复默认', () => {
    void resetCard(apply);
  });
  node.disabled = !state.defaults;
  return node;
}

async function resetCard(apply) {
  const defaults = state.defaults;
  if (!defaults) return;
  const saveBtn = byId('pet-save');
  if (saveBtn && saveBtn.disabled) return;
  const confirmed = await confirmDialog({
    title: '恢复默认',
    text: '恢复默认？这张卡的字段会改回内置默认值并立即保存，你在这张卡上的改动会丢失。',
    confirmLabel: '恢复默认',
  });
  if (!confirmed) return;
  apply(defaults);
  markDirty(true);
  renderPetsPanel();
  await savePets();
}

function globalFlagsCard() {
  const g = state.globals;
  return card('全局开关', '这些开关作用于所有宠物；修改后点「保存」。', [
    make('div', { class: 'dsh-pet-cfg__globalGroups' }, [
      cfgGroup('通知与静默', [
        make('div', { class: 'dsh-pet-cfg__globalItems' }, [
          toggleRow('g-notify', '系统通知', '对话完成、出错或需要确认时弹出系统通知；默认仅失焦时提醒。', g.notificationsEnabled, (value) => setGlobal('notificationsEnabled', value)),
          toggleRow('g-notify-focused', '前台聚焦时也提醒', '窗口在前台时也弹出通知并播报状态语音。', g.notifyWhenFocused, (value) => setGlobal('notifyWhenFocused', value)),
          toggleRow('g-auto-silent', '自动化任务静默', '定时任务触发时保持静默，不影响手动消息。', g.automationSilent, (value) => setGlobal('automationSilent', value)),
        ]),
      ]),
      cfgGroup('交互与显示', [
        make('div', { class: 'dsh-pet-cfg__globalItems' }, [
          toggleRow('g-name-tip', '悬浮显示名字', '鼠标悬停在宠物上时显示名字。', g.nameTooltipEnabled, (value) => setGlobal('nameTooltipEnabled', value)),
        ]),
      ]),
      cfgGroup('桌面窗口', [
        make('div', { class: 'dsh-pet-cfg__globalItems' }, [
          toggleRow('g-confine', '锁定在当前屏幕', '宠物抛掷与漫游只限当前屏幕。', g.confineToScreen, (value) => setGlobal('confineToScreen', value)),
          toggleRow('g-always-on-top', '窗口置顶', '开启时位于其他窗口上方；关闭后可被正常遮挡。', g.alwaysOnTop, (value) => setGlobal('alwaysOnTop', value)),
          toggleRow('g-show-in-taskbar', '显示任务栏', '在任务栏显示桌宠窗口。Windows 10 的直播/录屏软件需要任务栏按钮才能捕获桌宠；没有这类需求时无需开启。', g.showInTaskbar, (value) => setGlobal('showInTaskbar', value)),
          toggleRow('g-tray', '系统托盘', '桌面模式常驻托盘；关掉后只能从任务栏找回。', g.trayEnabled, (value) => setGlobal('trayEnabled', value)),
        ]),
      ]),
    ]),
  ], resetButton(resetGlobalFlagsDefaults));
}

function environmentCard() {
  const g = state.globals;
  const feedback = make('p', { class: 'dsh-pet-cfg__msg', hidden: true });
  const show = (text, error) => {
    feedback.textContent = text;
    feedback.className = 'dsh-pet-cfg__msg' + (error ? ' is-err' : '');
    feedback.hidden = false;
  };
  const input = make('input', {
    type: 'text',
    id: 'g-env-city',
    value: g.environmentCity || '',
    class: 'dsh-pet-cfg__inp',
    placeholder: '留空 = 自动定位',
  });
  input.addEventListener('input', () => {
    setGlobal('environmentCity', input.value);
    markDirty(true);
    feedback.hidden = true;
  });
  // 检测走宿主已有的环境查询（不带 pet = 纯查询，不点亮气泡），把 IP 定位结果回填。
  // 必带 fresh=1：不带就会读到 10 分钟内的缓存定位，用户点了检测却拿到旧城市。
  // 必带 ip=1：不带就会把配置里已填的城市原样回显，检测按钮等于没作用。
  // 回填后不自动保存——用户可能还要改，统一走页面底部的保存。
  const detect = button('检测', () => {
    detect.textContent = '检测中…';
    detect.disabled = true;
    callApi('POST', '/environment?fresh=1&ip=1')
      .then((facts) => {
        if (!facts || typeof facts.city !== 'string' || !facts.city) {
          show('宿主没有返回城市（IP 定位失败），请手动填写。', true);
          return;
        }
        input.value = facts.city;
        setGlobal('environmentCity', facts.city);
        markDirty(true);
        show('已填入：' + facts.city + '（点保存生效）');
      })
      .catch((error) => show('检测失败：' + (error && error.message ? error.message : String(error)), true))
      .finally(() => {
        detect.textContent = '检测';
        detect.disabled = false;
      });
  });
  return card('环境与定位', '天气查询使用的城市。', [
    fieldRow('g-env-city', '城市', make('div', { class: 'dsh-pet-cfg__row' }, [input, detect]), '填写城市名，如「扬州」。'),
    feedback,
  ], resetButton(resetEnvironmentDefaults));
}

function portCard() {
  const input = make('input', {
    type: 'number',
    id: 'g-port',
    value: String(state.globals.port ?? ''),
    class: 'dsh-pet-cfg__inp',
    min: String(PORT_MIN),
    max: String(PORT_MAX),
    step: '1',
  });
  const feedback = make('p', { class: 'dsh-pet-cfg__msg', hidden: true });
  input.addEventListener('input', () => {
    const value = Number(input.value);
    const valid = input.value.trim() !== '' && isValidPort(value);
    state.globals.port = valid ? value : null;
    feedback.textContent = valid ? '' : '端口必须是 ' + PORT_MIN + '–' + PORT_MAX + ' 的整数。';
    feedback.className = 'dsh-pet-cfg__msg' + (valid ? '' : ' is-err');
    feedback.hidden = valid;
    markDirty(true);
  });
  return card('独立模式', '本机 HTTP 服务设置；修改保存后需重启独立模式生效。', [
    fieldRow('g-port', '监听端口', input, '独立模式本机 HTTP 服务端口；被占用时启动会自动向后顺延。'),
    feedback,
  ], resetButton(resetPortDefaults));
}

function voiceCard() {
  const g = state.globals;
  // 运行时目录优先：宿主注册了 Edge / DeepSeek 就都列出来；拉不到回落构建期的内置清单
  const voices = state.voiceOptions && state.voiceOptions.length > 0
    ? state.voiceOptions
    : VOICES.map((voice) => ({ id: voice.id, name: voice.name, tag: voice.tag, provider: voice.provider }));
  const speechProviders = state.speechProviders || [];
  const soundFiles = (state.soundFiles || []).slice();
  if (soundFiles.indexOf(g.clickSoundName) < 0) soundFiles.push(g.clickSoundName);
  const clickSoundOptions = soundFiles.map((name) => {
    const dot = name.lastIndexOf('.');
    return { value: name, label: dot > 0 ? name.slice(0, dot) : name };
  });
  const soundDir = state.meta && state.meta.sounds ? '（目录：' + state.meta.sounds + '）' : '';
  return card('音效与语音', '点击音效、语音播报与语音识别；点击音效音量与播报音量互相独立。', [
    cfgGroup('点击', [
      make('div', { class: 'dsh-pet-cfg__globalItems' }, [
        toggleRow('g-click', '点击音效', '点击宠物时播放音效。', g.clickSoundEnabled, (value) => setGlobal('clickSoundEnabled', value)),
      ]),
      make('div', { class: 'dsh-pet-cfg__grid2' }, [
        selectField('g-click-name', '音效', g.clickSoundName, clickSoundOptions, (value) => setGlobal('clickSoundName', value), '把 .wav / .mp3 / .ogg / .m4a 放进点击音效目录，刷新本页后即可选择。' + soundDir),
        numberField('g-click-volume', '点击音效音量', g.clickSoundVolume, (value) => setGlobal('clickSoundVolume', clampNumber(value, 0, 1, 0.5)), { min: 0, max: 1, step: 0.05, hint: '点击音效音量：0 为静音，0.5 为默认，1 为最大。不影响语音播报。' }),
      ]),
    ]),
    cfgGroup('播报', [
      make('div', { class: 'dsh-pet-cfg__grid4' }, [
        toggleRow('g-voice', '手动播报', '朗读手动触发的碎碎念与对话回复。', g.voiceEnabled, (value) => setGlobal('voiceEnabled', value)),
        toggleRow('g-voice-whisper', '碎碎念播报', '朗读定时生成的碎碎念。', g.voiceWhisperEnabled, (value) => setGlobal('voiceWhisperEnabled', value)),
        toggleRow('g-voice-todo', '待办播报', '朗读到点的待办提醒。', g.voiceTodoEnabled, (value) => setGlobal('voiceTodoEnabled', value)),
        toggleRow('g-voice-notify', '通知播报', '任务完成、出错或等待确认时朗读状态文案。', g.voiceNotifyEnabled, (value) => setGlobal('voiceNotifyEnabled', value)),
      ]),
      make('div', { class: 'dsh-pet-cfg__grid2' }, [
        selectField('g-voice-name', '音色', g.voiceName, voices.map((voice) => ({ value: voice.id, label: voice.name + (voice.tag ? '（' + voice.tag + '）' : ''), group: voice.provider })), (value) => setGlobal('voiceName', value), '选择播报音色。'),
        numberField('g-voice-volume', '音量', g.voiceVolume, (value) => setGlobal('voiceVolume', clampNumber(value, 0, 1, 1)), { min: 0, max: 1, step: 0.05, hint: '播报音量：0 为静音，1 为最大。' }),
      ]),
    ]),
    make('div', { class: 'dsh-pet-cfg__grid2' }, [
      selectField('g-speech-provider', '语音识别', g.speechProvider, speechProviders.map((item) => ({ value: item.id, label: item.name })), (value) => setGlobal('speechProvider', value), '语音输入使用的识别实现。'),
    ]),
  ], resetButton(resetVoiceDefaults));
}

function balanceCard() {
  const g = state.globals;
  const providers = state.balanceProviders || [];
  // 「跟随」是空值选项：它就是默认，所以这张卡没有单独的「恢复默认」
  const options = [{ value: '', label: '跟随当前对话服务商' }].concat(
    providers.map((item) => ({ value: item.id, label: item.name })),
  );
  return card('余额', '查询余额使用的服务商。', [
    selectField('g-balance-provider', '余额服务商', g.balanceProvider, options, (value) => setGlobal('balanceProvider', value), '查询余额使用的服务商；默认跟随当前对话。'),
  ]);
}

function fontCard() {
  const g = state.globals;
  return card('外观与字体', '气泡、提示、对话窗与得分弹窗的字体；字号仅影响气泡与提示。', [
    make('div', { class: 'dsh-pet-cfg__grid2' }, [
      selectField('g-font-family', '字体', g.font.family, FONT_IDS.map((id) => ({ value: id, label: FONT_LABELS[id] || id })), (value) => { g.font = Object.assign({}, g.font, { family: value }); }, '非内置字体使用系统字体，缺失时自动回退。'),
      numberField('g-font-size', '字号（px）', g.font.size, (value) => { g.font = Object.assign({}, g.font, { size: clampNumber(value, 4, 200, 21) }); }, { min: 4, max: 200, step: 1, hint: '气泡正文字号（4~200），提示文字按比例缩放。' }),
    ]),
    make('div', { class: 'dsh-pet-cfg__grid2' }, [
      toggleRow('g-font-follow', '字号随宠物大小缩放', '字号是否随宠物大小缩放。', g.font.followPet, (value) => { g.font = Object.assign({}, g.font, { followPet: value }); }),
    ]),
    // 笔记面板大小：三档预设，只改面板的宽与高（一屏多读几行），不改文字大小——
    // 文字仍由上面的「字号」决定。宽度锚在气泡字号上，所以紧凑档也不会窄于待办面板。
    make('div', { class: 'dsh-pet-cfg__grid2' }, [
      selectField('g-note-scale', '笔记面板大小', String(state.globals.notePanelScale), [
        { value: '0.85', label: '紧凑' },
        { value: '1', label: '标准' },
        { value: '1.25', label: '宽松' },
      ], (value) => setGlobal('notePanelScale', Number(value)), '只调整笔记面板大小，不改变文字字号。'),
    ]),
  ], resetButton(resetFontDefaults));
}

function physicsCard() {
  const g = state.globals;
  return card('物理（拖拽抛掷手感）', '拖拽与抛掷手感，对所有宠物生效。', [
    make('div', { class: 'dsh-pet-cfg__grid4' }, [
      numberField('g-gravity', '重力', g.physics.gravity, (value) => { g.physics = Object.assign({}, g.physics, { gravity: clampNumber(value, 0, 10000, 1400) }); }, { min: 0, max: 10000, step: 50, hint: '越大下落越快；0 为无重力。' }),
      numberField('g-restitution', '弹性', g.physics.restitution, (value) => { g.physics = Object.assign({}, g.physics, { restitution: clampNumber(value, 0, 1, 0.78) }); }, { min: 0, max: 1, step: 0.01, hint: '反弹力度：0 不反弹，1 完全弹性。' }),
      numberField('g-friction', '接触摩擦', g.physics.groundFriction, (value) => { g.physics = Object.assign({}, g.physics, { groundFriction: clampNumber(value, 0, 30, 2.5) }); }, { min: 0, max: 30, step: 0.1, hint: '接触面的减速强度；0 像冰面。' }),
      numberField('g-power', '总力度', g.physics.throwPower, (value) => { g.physics = Object.assign({}, g.physics, { throwPower: clampNumber(value, 0.1, 5, 1) }); }, { min: 0.05, max: 5, step: 0.05, hint: '拖拽跟手与抛掷力度的倍率，1 为默认。' }),
    ]),
    make('div', { class: 'dsh-pet-cfg__grid3' }, [
      toggleRow('g-ceiling', '顶部反弹', '关闭后宠物可从屏幕顶部飞出。', g.physics.ceilingBounce !== false, (value) => { g.physics = Object.assign({}, g.physics, { ceilingBounce: value }); }),
      toggleRow('g-collide', '宠物互撞', '飞行中撞到其他宠物时互相弹开。', g.physics.petCollision !== false, (value) => { g.physics = Object.assign({}, g.physics, { petCollision: value }); }),
      toggleRow('g-spring', '弹簧跟手', '开启时拖拽略有延迟，关闭后紧跟鼠标。', g.physics.dragSpring !== false, (value) => { g.physics = Object.assign({}, g.physics, { dragSpring: value }); }),
      toggleRow('g-impact', '撞击动画', '撞到边界或其他宠物时播放碰撞动画。', g.physics.impactAnimEnabled !== false, (value) => { g.physics = Object.assign({}, g.physics, { impactAnimEnabled: value }); }),
      toggleRow('g-tilt', '飞行倾斜', '开启后飞行时随速度方向倾斜。', g.physics.flightTilt !== false, (value) => { g.physics = Object.assign({}, g.physics, { flightTilt: value }); }),
    ]),
  ], resetButton(resetPhysicsDefaults));
}

function motionCard() {
  const g = state.globals;
  const weights = g.animationWeights;
  const actionId = 'g-motion-action';
  const actionValue = () => String(Math.max(0, 100 - weights.idle - weights.turn - weights.move));
  const syncAction = () => {
    const node = byId(actionId);
    if (node) node.value = actionValue();
  };
  const weightField = (key, label) =>
    numberField('g-motion-' + key, label, weights[key], (value) => {
      const others = weights.idle + weights.turn + weights.move - weights[key];
      const max = Math.max(0, 100 - others);
      weights[key] = Math.round(Math.min(Math.max(value, 0), max));
      syncAction();
    }, { min: 0, max: 100, step: 1 });
  return card('动作频率', '待机、转向、移动可调，随机动作占剩余比例。', [
    make('div', { class: 'dsh-pet-cfg__grid4' }, [
      weightField('idle', '待机'),
      weightField('turn', '转向'),
      weightField('move', '移动'),
      numberField(actionId, '随机动作', actionValue(), () => {}, { min: 0, max: 100, step: 1, readOnly: true }),
    ]),
  ], resetButton(resetMotionDefaults));
}

function modelCard() {
  const g = state.globals;
  return card('对话与上下文', '模型与接入方式在下方「模型连接」里设置；这里管对话保留多少上下文和对话开关。', [
    make('div', { class: 'dsh-pet-cfg__grid4' }, [
      numberField('g-memory', '对话历史条数', g.chatMemoryRounds, (value) => setGlobal('chatMemoryRounds', Math.round(clampNumber(value, 0, 100, 0))), { min: 0, max: 100, step: 1, hint: '每次对话携带的历史轮数；0 为不带历史。' }),
      numberField('g-image-limit', '对话配图张数上限', g.chatImageLimit, (value) => setGlobal('chatImageLimit', Math.round(clampNumber(value, 0, 50, 0))), { min: 0, max: 50, step: 1, hint: '对话及带截图的碎碎念最多提供给模型的表情包数量；0 为不限制。' }),
    ]),
    make('div', { class: 'dsh-pet-cfg__grid4' }, [
      toggleRow('g-whisper-image', '碎碎念配图', '碎碎念配图：和屏幕截图同开且本次有截图时由模型按画面挑选，否则随机附一张。', g.whisperImageEnabled, (value) => setGlobal('whisperImageEnabled', value)),
      toggleRow('g-whisper-screenshot', '碎碎念屏幕截图', '碎碎念时附带当前屏幕截图作为参考。默认关闭。', g.whisperScreenshotEnabled, (value) => setGlobal('whisperScreenshotEnabled', value)),
      toggleRow('g-chat-image', '对话配图', '对话时由 AI 按语境选择一张表情包。', g.chatImageEnabled, (value) => setGlobal('chatImageEnabled', value)),
      toggleRow('g-chat-anim', '对话动作联动', '对话时由 AI 选择动作并当场播放。', g.chatAnimationEnabled, (value) => setGlobal('chatAnimationEnabled', value)),
    ]),
  ], resetButton(resetModelDefaults));
}

function memoryCard() {
  const g = state.globals;
  const memoryProviders = state.memoryProviders || [];
  const isPowerContext = g.memory.provider === POWERCONTEXT_ID;
  // PowerContext 的参数只属于它：选中别家时整块隐藏。用 hidden 切换而不是整卡重渲染——
  // 重渲染会把正在输入的光标位置丢掉。
  const details = make('div', { class: 'dsh-pet-cfg__grid2', hidden: !isPowerContext }, [
    textField('g-pc-endpoint', 'PowerContext 地址', g.memory.powercontext.endpoint, (value) => {
      g.memory.powercontext = Object.assign({}, g.memory.powercontext, { endpoint: value });
    }, { hint: 'PowerContext 服务地址。' }),
    textField('g-pc-token', '访问令牌', g.memory.powercontext.token, (value) => {
      g.memory.powercontext = Object.assign({}, g.memory.powercontext, { token: value });
    }, { secret: true, hint: '访问令牌；无需认证时留空，只保存在本机。' }),
  ]);
  const optimize = make('div', { class: 'dsh-pet-cfg__grid2', hidden: !isPowerContext }, [
    toggleRow('g-pc-optimize', '查询优化', '用模型改写检索查询，提高记忆召回效果。', g.memory.powercontext.optimizeQuery, (value) => {
      g.memory.powercontext = Object.assign({}, g.memory.powercontext, { optimizeQuery: value });
    }),
  ]);
  return card('长期记忆', '选择对话使用的长期记忆实现。', [
    selectField('g-memory-provider', '长期记忆', g.memory.provider, memoryProviders.map((item) => ({ value: item.id, label: item.name })), (value) => {
      g.memory.provider = value;
      const show = value === POWERCONTEXT_ID;
      details.hidden = !show;
      optimize.hidden = !show;
    }, '选择对话使用的长期记忆实现。'),
    details,
    optimize,
  ], resetButton(resetMemoryDefaults));
}

function pathRows() {
  const meta = state.meta || {};
  const rows = [];
  const pairs = [['用户配置', meta.user], ['内置默认', meta.default], ['动画配置', meta.animations], ['表情包', meta.memes], ['点击音效目录', meta.sounds], ['待办数据', meta.todos], ['日志', meta.logs]];
  for (const pair of pairs) {
    if (!pair[1]) continue;
    rows.push(make('div', { class: 'pathRow' }, [
      make('span', { class: 'pathKey', text: pair[0] }),
      make('span', { class: 'pathValue', text: String(pair[1]), title: String(pair[1]) }),
    ]));
  }
  if (Array.isArray(meta.storage)) {
    for (const item of meta.storage) {
      if (!item || !item.path) continue;
      rows.push(make('div', { class: 'pathRow' }, [
        make('span', { class: 'pathKey', text: item.exists === false ? '未生成' : '已存在' }),
        make('span', { class: 'pathValue', text: String(item.path), title: String(item.path) }),
      ]));
    }
  }
  return rows.length ? rows : [make('p', { class: 'empty', text: '读不到落盘位置信息。' })];
}

function advancedCard() {
  return card('高级', '手改配置文件时可以从这里找到位置；「同步」会用内置默认覆盖用户配置。', [
    make('div', {}, pathRows()),
    make('div', { class: 'testRow' }, [button('用内置默认覆盖用户配置', syncFromDefault)]),
  ]);
}

async function syncFromDefault() {
  const confirmed = await confirmDialog({
    title: '用内置默认覆盖用户配置',
    text: '现有的用户配置会被整份替换，这个操作不能撤销。',
    confirmLabel: '覆盖',
    danger: true,
  });
  if (!confirmed) return;
  const status = byId('pet-status');
  setStatus(status, '正在同步…');
  try {
    const merged = await callApi('POST', '/config');
    initDrafts(merged);
    markDirty(false);
    renderPetsPanel();
    setStatus(status, '已用内置默认覆盖用户配置。', 'ok');
  } catch (error) {
    setStatus(status, error && error.message ? error.message : String(error), 'error');
  }
}
`;
}
