/**
 * 右键菜单：打开/关闭、叶子动作派发，以及菜单里用到的自绘节点渲染。
 *
 * PetSprite 由 sprite.js 定义，本文件只往原型上挂方法，必须在其后加载。
 * 菜单结构与文案来自 shared-core（两端同一份）；这里只决定点下去之后做什么。
 * @module dsh-pet/runtime/electron-helper/sprite-menu
 */
'use strict';

// 菜单首项文案随宿主形态变：桌面应用唤起主窗口，独立模式打开本机 AI 设置页，web 宿主打开站点。
const OPEN_LABEL = { desktop: '打开软件', standalone: '打开 AI 设置', web: '打开网站' };

/** 睡觉拒绝台词的气泡时长（ms）：比默认 10s 略短，它只是「被打扰了」的一句回绝。 */
const SLEEP_REFUSE_BUBBLE_MS = 8000;

Object.assign(PetSprite.prototype, {
  onContextMenu(e) {
    const d = this.dragState;
    if (d.active || d.dragging || this.justDragged || this.menuOpen || this.menuPending) return;
    e.preventDefault();
    // 打开菜单要等余额服务商目录：坐标必须在事件对象还有效时取出，连按右键也不叠开第二个。
    this.menuPending = true;
    void this.openContextMenu(e.clientX, e.clientY)
      .catch((err) => {
        console.warn('[dsh-pet] 打开右键菜单异常', err);
      })
      .finally(() => {
        this.menuPending = false;
      });
  },

  /** 打开右键菜单：先取余额服务商目录（「查询列表」子菜单用），再按默认结构挂载。 */
  async openContextMenu(clientX, clientY) {
    this.stopThrow(); // 菜单弹出前停住飞行中的宠物
    this.stopMove(); // 菜单悬停期间宠物不漫游
    // 桌面专属工具根项 + 共享菜单树（动作 → 分类 → 具体动画）。碎碎念/对话无条件显示：手动触发
    // 不受 whisperEnabled 限制（该字段只影响自动轮询）。首项文案与去向随宿主形态变，见 OPEN_LABEL。
    // 顺序：打开软件 / 余额 / 查询列表 / 待办 / 碎碎念 / 对话 / 配图 / 睡觉 → 动作树 → 显示位置 / 重载配置 / 回到初始位置。
    const providers = await S.fetchBalanceProviders(BASE + '/balance/providers');
    if (this.menuOpen) return; // 等目录期间已被打开（理论上进不来，防一手）
    const balanceList = providers ? S.balanceProvidersBranch(providers) : null;
    const tools = [
      {
        label: OPEN_LABEL[OPEN_TARGET],
        action: 'open-site',
        hint: OPEN_SHORTCUT_HINT,
      },
      // 「查看余额」无条件显示：关了 balanceEnabled 的宠物也能点，手动请求不受开关限制，点了一定给答复。
      { label: S.MENU_LABELS['show-balance'], action: 'show-balance' },
      // 「查询列表」：两端的服务商目录同源；拿不到目录时整项不出现，不弹空子菜单。
      ...(balanceList ? [balanceList] : []),
      // 「查询天气」与余额同一类：宿主强制刷新并写 sections.env，气泡由 /state 驱动。
      { label: S.MENU_LABELS['show-environment'], action: 'show-environment' },
      // 「待办事项」是待办面板的唯一入口（单击宠物不再弹面板），排在余额之后。
      { label: S.MENU_LABELS.todo, action: 'todo', hint: S.TODO_HOTKEY_HINT },
      // 「笔记」紧跟待办：两者是同一件事的两面（什么时候做什么 / 这件事怎么做的）。
      { label: S.MENU_LABELS.note, action: 'note', hint: S.NOTE_HOTKEY_HINT },
      { label: S.MENU_LABELS.whisper, action: 'whisper' },
      // 「看屏幕」：主人主动让她看一眼当前屏幕并说一句（桌面专属；宿主 /glance manual）。
      { label: S.MENU_LABELS.glance, action: 'glance', hint: S.GLANCE_HOTKEY_HINT },
      { label: S.MENU_LABELS.chat, action: 'chat', hint: S.CHAT_HOTKEY_HINT },
    ];
    // 「配图」：与浏览器端同一份分支（纳入对话的配图 / 其他），点一张就用它说一句；没有可用图时
    // 返回 null，整项不出现。数据来自拍平层吹入的条目级字段（this.pet.memes / chatImageEnabled /
    // chatImageLimit），与网页端同一个 flattenConfigPets；缩略图走 BASE 的 /pic/memes 绝对地址
    // （桌面窗口是 file://，相对路径取不到图）。
    const memeBranch = S.buildMemeBranch(this.pet, (name) => S.memeThumbUrl(BASE, this.pet.assetRoot, name));
    if (memeBranch) tools.push(memeBranch);
    // 睡觉/起来：睡着时这一项是「起来」（点它等于叫醒），醒着时是「睡觉」。两种文案共用一个位置，
    // 排在「配图」之后、动作树之前（与浏览器端的菜单同一排法）。
    // 该条目没配 animations.sleep 就整项不出现——与配置注释「不写 = 没有睡觉功能」一致。
    if (Array.isArray(this.animations.sleep) && this.animations.sleep.length > 0) {
      if (this.sleeping) tools.push({ label: '起来', action: 'wake', hint: S.SLEEP_HOTKEY_HINT });
      else tools.push({ label: '睡觉', action: 'sleep', hint: S.SLEEP_HOTKEY_HINT });
    }
    // 动作树之后是维护类：显示位置 → 重载配置 → 指定位置 → 回到初始位置。
    const tail = [
      // 显示位置（仅网页/仅桌面/两者/都不）：改这只宠物的 display 配置，由宿主重载生效。
      // 与浏览器端注入同一份子菜单，两端文案与取值不会漂移。不就地开关窗：窗口是进程启动时按
      // DSH_PET_PETS 一次性建的，就地增删既改不了磁盘配置也改不了窗口数量。
      S.displayMenuBranch(),
      // 重载配置：请宿主重启桌面 Helper，全部窗口按最新配置重建。维护动作，排在回到初始位置之前。
      { label: S.MENU_LABELS.reload, action: 'reload' },
      { label: S.MENU_LABELS['pick-position'], action: 'pick-position', hint: S.PICK_POSITION_HOTKEY_HINT },
      { label: S.MENU_LABELS.home, action: 'home' },
    ];
    // 第三方菜单项统一收在「更多」下：label 唯一的直接平铺，label 重名的按 owner 分子菜单。
    // 放在最后——「更多」不插在工具项与动作之间。
    const more = S.buildMoreBranch(this.menuItems);
    // 条目级 menu 决定一级显示哪些项、什么顺序；没配（或空数组）时原样返回，默认菜单不变。
    const tree = S.applyMenuConfig(
      tools.concat(S.buildMenuTree(this.animations), tail, more ? [more] : []),
      this.pet.menu,
    );
    if (!tree.length) return;
    this.menuOpen = true;
    this.setInteractive(true); // 菜单是窗口内 DOM：悬停期间整窗保持可交互，关闭后恢复命中区穿透
    this.syncInputBusy();
    window.__dshPetDebug.menuOpen = true;
    const m = S.mountContextMenu({
      tree,
      x: clientX,
      y: clientY,
      // 只允许在「窗口 ∩ 工作区」内显示：宠物贴边时外扩余量伸出屏幕，菜单走进那里会被 OS 裁掉
      clamp: this.visibleClampRect(),
      onAction: (leaf) => this.onMenuAction(leaf),
      // 菜单被点外/Esc 关闭（非菜单项路径）：同样复位可交互标记，恢复命中区判定
      onClose: () => {
        this.menuOpen = false;
        window.__dshPetDebug.menuOpen = false;
        this.syncInputBusy();
        if (!this.inputBusy()) this.setInteractive(false);
      },
    });
    this.menuClose = m.close;
    this.syncInputRegions(); // mountContextMenu 完成布局后才能读取菜单矩形
  },

  /** keepFacing = 调用方已显式指定朝向：跳过下面「文字类动画点播前强制朝左」的镜像修正，显式值优先。 */
  onMenuAction(leaf, keepFacing, fromHost) {
    this.closeMenu();
    if (!leaf || typeof leaf !== 'object') return;
    // 睡觉：打扰类动作在点击这一刻就拒绝——弹一句台词，什么都不执行。持锁时让路（锁=控制权交给第三方）。
    // 对话弹窗、待办面板、点播动画都是渲染端行为，宿主闸门拦不到；两端用同一份放行判定。
    if (this.sleeping && !this.frozen && !fromHost && !S.isSleepAllowedAction(leaf.action)) {
      const pool = Array.isArray(this.pet.sleepRefuseTexts) ? this.pet.sleepRefuseTexts : [];
      const text = pool[Math.floor(Math.random() * pool.length)];
      if (text !== undefined) this.showWhisper(text, undefined, undefined, SLEEP_REFUSE_BUBBLE_MS, false);
      return;
    }
    if (leaf.action === 'third-party') {
      // 第三方菜单项：只把 (owner, label) 交给宿主，具体做什么由注册方自己查 /menu/events。
      // 带上宠物 id——同一条菜单项在不同宠物上被点，注册方要能分辨是哪只。
      if (leaf.owner) {
        S.postAction(BASE + '/menu/click', { owner: leaf.owner, label: leaf.label, pet: this.pet.id }).catch(() => {
          /* 上报失败不影响本地：注册方下次轮询自然拿不到这次触发 */
        });
      }
      return;
    }
    if (leaf.action === 'open-site') {
      // 桌面形态叫回宿主主窗口（经协议，协议名来自配置）；其余形态交给系统默认浏览器打开已鉴权地址。
      if (S.chooseOpenAction(OPEN_TARGET) === 'reveal') {
        if (window.petBridge) window.petBridge.focusDshHost(config.revealScheme);
      } else if (window.petBridge) window.petBridge.openDshSite(ORIGIN);
      return;
    }
    if (leaf.action === 'show-balance') {
      this.showBalanceFromMenu(); // 立即拉余额并展示（无需等 1s 触发轮询，展示路径与周期触发一致）
      return;
    }
    if (leaf.action === 'show-balance-provider') {
      // 「查询列表」点的那一家：只覆盖本次刷新用的服务商，不写配置；未注册时余额叶子回 unsupported。
      this.showBalanceFromMenu(leaf.provider);
      return;
    }
    if (leaf.action === 'show-environment') {
      this.showEnvironmentFromMenu(); // 强制刷新并展示（绕过宿主缓存，理由见该方法注释）
      return;
    }
    if (leaf.action === 'sleep' || leaf.action === 'wake') {
      // 只发请求，画面等 sleep 叶子回来才动：三段名与时机都由宿主/渲染端状态机决定（见 setSleep）
      this.postSleepAction(leaf.action);
      return;
    }
    if (leaf.action === 'whisper') {
      // leaf.image 只在「配图」菜单的子项上出现：指定这一句用哪张图，其余入口不带（仍随机抽图）。
      this.showWhisperFromMenu(leaf.image); // 立即让 host 强制新生成一句并展示（绕过节流；展示路径与周期触发一致）
      return;
    }
    if (leaf.action === 'glance') {
      // 主人主动「看屏幕」：截当前屏 → 压小 → POST /glance（manual）。回复走同一套 say 气泡。
      void this.glanceFromMenu();
      return;
    }
    if (leaf.action === 'chat') {
      this.showChatFromMenu(); // 打开对话弹窗（记忆经 host /chat 读写，浏览器/桌面同一实例共享）
      return;
    }
    if (leaf.action === 'todo') {
      this.toggleTodo(); // 打开待办面板（右键菜单入口）
      return;
    }
    if (leaf.action === 'note') {
      this.toggleNote(); // 打开笔记面板（右键菜单入口）
      return;
    }
    if (leaf.action === 'pick-position') {
      this.beginPickPosition();
      return;
    }
    if (leaf.action === 'home') {
      this.goHome(); // 停漫游/移动，清会话位置，回配置角落
      return;
    }
    if (leaf.action === 'set-display') {
      this.setPetDisplay(leaf.display); // 改这只宠物的显示位置：写 display 配置，由宿主重载生效
      return;
    }
    if (leaf.action === 'reload') {
      this.reloadDesktop(); // 请宿主重启桌面 Helper：全部桌面宠物窗口按最新配置重建
      return;
    }
    if (!leaf.anim) return;
    // 回执归属：这一段若来自第三方点播，编号跟着换源走（自播动画传 null）
    const playbackId = typeof leaf.playbackId === 'string' && leaf.playbackId ? leaf.playbackId : null;
    // 文字类（noMirror）朝右是镜像的：点播前强制朝左，避免文字镜像。keepFacing 时跳过（显式值优先）。
    if (!keepFacing && S.isNoMirrorAnimation(this.animations.categories, leaf.anim) && this.facing === 'right') {
      this.facing = 'left';
    }
    // 点播移动动画：走真实移动（与随机游走同一套），只有「选哪个动画」由菜单决定；挪不动则退化纯播放。
    if (this.animations.moves.actions.some((a) => a.name === leaf.anim)) {
      const moved = this.tryMove(leaf.anim, playbackId);
      if (moved === false) this.playOnce(leaf.anim, playbackId);
      // moved === true = 已有移动/抛掷在进行中（没换源）：本段不会真的播起来 → 如实回 failed/busy
      else if (moved === true && playbackId) this.reportPlayback(playbackId, 'failed', 'busy');
      return;
    }
    this.playOnce(leaf.anim, playbackId);
  },

  /** 进入「指定位置」选点：由主进程打开临时透明选点窗，选点期间禁止随机链自己走位。 */
  beginPickPosition() {
    if (this.positionPickPending) return;
    if (!window.petBridge || typeof window.petBridge.startPickPosition !== 'function') return;
    this.stopMove();
    this.positionPickPending = true;
    window.petBridge.startPickPosition();
  },

  /** 主进程回传选点结果；取消为 null。有坐标时复用 /position，让宿主统一选随机移动动画并写叶子。 */
  finishPickPosition(point) {
    if (!this.positionPickPending) return;
    this.positionPickPending = false;
    if (!point) return;
    S.postAction(BASE + '/position?pet=' + encodeURIComponent(this.pet.id) + '&surface=desktop', {
      x: point.x,
      y: point.y,
      mode: 'line',
      anim: 'random',
    })
      .then((ok) => {
        if (!ok) console.warn('[dsh-pet] 指定位置：位置指令未成功 pet=' + this.pet.id);
      })
      .catch((error) => console.warn('[dsh-pet] 指定位置异常', error));
  },

  closeMenu() {
    if (this.menuClose) {
      this.menuClose();
      this.menuClose = null;
    }
    this.menuOpen = false;
    window.__dshPetDebug.menuOpen = false;
    this.syncInputBusy(); // 菜单关：若没有别的占用（拖拽/弹窗）则交还常规判定
    if (!this.inputBusy()) this.setInteractive(false);
  },

  // 「查看余额」菜单：POST 动作让宿主刷新余额。结果这里什么都不用做——写叶子会让版本号变，
  // 挂着的长轮询那一拍立刻返回并展示（同一展示路径）。数据只有一个出口（S），菜单只负责让它刷新。
  // 不做 balanceEnabled 门控：手动请求不受开关限制，关了余额的宠物被点一次也该看到数据。
  // 带 pet：这次只让被点的那只弹（宿主写进叶子的归属）；surface=desktop = 本窗口就是桌面端。
  // provider 给了就用那一家查（「查询列表」的子项），只覆盖本次刷新；缺省按配置 → 跟随当前对话服务商。
  showBalanceFromMenu(provider) {
    const pick = provider ? '&provider=' + encodeURIComponent(provider) : '';
    S.postAction(BALANCE_URL + '?pet=' + encodeURIComponent(this.pet.id) + '&surface=desktop' + pick)
      .then((ok) => {
        if (!ok) console.warn('[dsh-pet] 菜单查看余额：刷新动作未成功' + (provider ? ' provider=' + provider : ''));
      })
      .catch((e) => {
        console.error('[dsh-pet] 菜单查看余额异常', e);
      });
  },

  // 「查询天气」菜单：与余额同一条路——POST 动作让宿主强制刷新并写 sections.env，
  // 本端什么都不用做，叶子变了由轮询分发到 showEnvNow。fresh=1 是用户点这个按钮的唯一意义：
  // 平时对话走缓存（天气 1 小时），手动查必须拿现在的。
  showEnvironmentFromMenu() {
    S.postAction(ENVIRONMENT_URL + '?pet=' + encodeURIComponent(this.pet.id) + '&surface=desktop&fresh=1')
      .then((ok) => {
        if (!ok) console.warn('[dsh-pet] 菜单查询天气：刷新动作未成功 pet=' + this.pet.id);
      })
      .catch((e) => {
        console.error('[dsh-pet] 菜单查询天气异常', e);
      });
  },

  // 「碎碎念」菜单：POST 动作让宿主立即新生成一句（写进 S）。动作不回文本，文本随版本号变化由
  // 挂着的长轮询送达。手动触发不受 whisperEnabled 限制（该字段只关自动周期）。
  // image 给了就只用这张（「配图」菜单点的是具体某张）：不在池内宿主回 unknown-image，本端只记日志。
  showWhisperFromMenu(image) {
    // surface 必填：本窗口就是桌面端
    // 桌面窗口是 file://，语音接口得走 bridge 绝对地址；念不念由 say.voiceTo 决定，
    // 本端身份在启动时已经 S.setSurface('desktop') 登记过。
    S.setVoiceBase(BASE);
    // 图名是配置里的中文键，必须编码（可能含空格与全角字符）
    const pic = image ? '&image=' + encodeURIComponent(image) : '';
    S.postAction(WHISPER_URL + '?pet=' + encodeURIComponent(this.pet.id) + '&surface=desktop' + pic)
      .then((ok) => {
        if (!ok)
          console.warn('[dsh-pet] 菜单碎碎念：生成动作未成功 pet=' + this.pet.id + (image ? ' image=' + image : ''));
      })
      .catch((e) => {
        console.warn('[dsh-pet] 菜单碎碎念异常', e);
      });
  },

  // 「对话」菜单：最简输入框（shared 组件）——回车发送后弹窗消失，回复用碎碎念同款显示（说话动画 +
  // 气泡 10s），只多一步用户输入。记忆经宿主 /chat 读写，同一实例的浏览器与桌面共享。
  // 弹窗跟随身体命中区 this.hit（桌宠在视频中间，视频框右上角 ≠ 宠物右上角），超出视口自动夹回；
  // 弹窗是窗口内 DOM，期间整窗保持可交互，关闭后恢复命中区穿透。
  /** 悬停时粘贴一张图：弹窗没开就带着图打开，开着就塞进去；纯文字交给系统自己处理。 */
  onPasteImage(e) {
    if (!this.hoverBody) return;
    // 焦点在输入框里是正常粘贴，抢了会把文字粘丢——那种情况弹窗自己会接
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
    const file = S.firstImageFromClipboard(e.clipboardData);
    if (!file) return;
    e.preventDefault();
    if (this.chatMount) {
      void this.chatMount.setImageFile(file);
      return;
    }
    this.showChatFromMenu(file);
  },

  /** 截一帧（主进程取宠物所在屏）；形状与浏览器侧 EncodedImage 一致，拿不到就抛给调用方决定。 */
  async captureEncoded() {
    if (!window.petBridge || typeof window.petBridge.captureScreen !== 'function') {
      throw new Error('当前环境不支持截屏');
    }
    const shot = await window.petBridge.captureScreen();
    if (!shot) throw new Error('没有取到屏幕画面');
    return {
      base64: shot.data,
      mediaType: shot.mediaType,
      bytes: shot.bytes,
      width: shot.width,
      height: shot.height,
      resized: true,
      previewUrl: 'data:' + shot.mediaType + ';base64,' + shot.data,
    };
  },

  /**
   * 「看屏幕」菜单 / 悬停 S 键（主人主动）：截宠物所在屏 → 缩到长边 1280 的 JPEG → POST /glance?trigger=manual。
   * 成功时回复由宿主写进 say，经 /state 长轮询回来弹气泡（与碎碎念同一展示链路）；
   * 失败给一句短提示，不静默。截图本身不落本地文件，只经宿主附件服务交给模型。
   */
  async glanceFromMenu() {
    if (this.glanceBusy) return;
    this.glanceBusy = true;
    // 先给一句等待提示；真正的回复到达后会顶掉这条气泡。睡觉时这条可能被状态机压住，不影响后续。
    this.showWhisper('让我看看…', undefined, undefined, 20000, false);
    try {
      const shot = await this.shrinkShotForGlance(await this.captureEncoded(), 1280, 0.68);
      const url = BASE + '/glance?pet=' + encodeURIComponent(this.pet.id) + '&surface=desktop&trigger=manual';
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ attachment: { mediaType: shot.mediaType, data: shot.base64 } }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || result.ok === false) {
        const reason = result && (result.message || result.reason) ? result.message || result.reason : 'HTTP ' + response.status;
        throw new Error(String(reason));
      }
      console.info('[dsh-pet] 看屏幕已生成 pet=' + this.pet.id + ' ' + String(result.text || '').length + ' 字');
    } catch (error) {
      const reason = error && error.message ? error.message : String(error);
      console.warn('[dsh-pet] 看屏幕失败 pet=' + this.pet.id + '：' + reason);
      this.showWhisper('看屏幕失败了：' + reason.slice(0, 60), undefined, undefined, 10000, false);
    } finally {
      this.glanceBusy = false;
    }
  },

  /** 把截屏（完整 JPEG base64）缩到长边 maxSide 的 JPEG；本身不超限就原样用。 */
  async shrinkShotForGlance(encoded, maxSide, quality) {
    const longest = Math.max(encoded.width || 0, encoded.height || 0);
    if (longest > 0 && longest <= maxSide) return { base64: encoded.base64, mediaType: encoded.mediaType };
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('截图解不开'));
      img.src = encoded.previewUrl;
    });
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    const scale = Math.min(1, maxSide / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) throw new Error('没有画布');
    ctx2d.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), mediaType: 'image/jpeg' };
  },

  showChatFromMenu(image, encoded) {
    if (this.chatMount) {
      this.chatMount.close();
      this.chatMount = null;
      return; // 已开着：先关旧的
    }
    // 语音接口同样走 bridge 地址；念不念由 say.voiceTo 决定（本端身份启动时已 setSurface('desktop')）
    S.setVoiceBase(BASE);
    const m = S.mountChatDialog({
      petId: this.pet.id,
      baseUrl: BASE + '/chat',
      surface: 'desktop',
      getAnchor: () => {
        const hit = this.hit.getBoundingClientRect();
        return { x: Math.max(4, hit.right + 6), y: Math.max(4, hit.top + 6) };
      },
      // 拖拽落到宠物身上时直接带着图开弹窗
      ...(image ? { initialImage: image } : {}),
      // 截图快捷键：截到的帧是 base64，没有 File
      ...(encoded ? { initialEncoded: encoded } : {}),
      // 截屏：主进程取宠物所在屏的一帧（JPEG base64），形状与浏览器侧一致
      capture: () => this.captureEncoded(),
      // 弹窗同菜单：只允许在「窗口 ∩ 工作区」内显示，贴边时不被屏幕裁掉
      clamp: () => this.visibleClampRect(),
      onPlace: () => this.syncInputRegions(),
      onSent: () => {
        // 发送成功：回复已写进 S → 版本号变 → 挂着的长轮询立刻返回并弹气泡
        console.info('[dsh-pet] 对话已发送 pet=' + this.pet.id);
      },
      onClose: () => {
        this.chatMount = null;
        this.chatOpen = false;
        window.__dshPetDebug.chatOpen = false;
        this.syncInputBusy(); // 弹窗关：交还常规判定（菜单还开着的话仍保持忙）
        if (!this.menuOpen) this.setInteractive(false); // 无菜单时恢复命中区穿透
      },
    });
    this.chatMount = m;
    this.chatOpen = true; // 穿透守卫：弹窗期间整窗保持可交互
    window.__dshPetDebug.chatOpen = true;
    this.syncInputBusy();
    this.setInteractive(true);
  },

  // 快捷键「按住 M 说话」的两端：按下时若没有弹窗就先开一个，再让它开录；松开只收尾、不关窗，
  // 识别结果落进输入框等用户确认（不自动发送）。
  startHearChat() {
    if (!this.chatMount) this.showChatFromMenu();
    if (this.chatMount) this.chatMount.startHear();
  },

  stopHearChat() {
    if (this.chatMount) this.chatMount.stopHear();
  },

  // 待办面板开关：面板占气泡槽（优先级最高），期间整窗保持可交互，关闭后交还命中区穿透。
  // 与浏览器半侧共用 shared/todo/panel，只有接口基址不同（桌面是 file:// 页面，必须绝对地址）。
  toggleTodo() {
    if (this.todoPanel) {
      this.closeTodo();
      return;
    }
    const panel = S.createTodoPanel({
      baseUrl: BASE + '/todos',
      onClose: () => this.closeTodo(),
      // 点宠物本体不收起：拖它走是常见需求，收起就没法一边看清单一边挪位置。
      keepOpenOn: (target) => typeof target?.closest === 'function' && target.closest('.pet-hit') !== null,
      // 行内「📝 N」：切到笔记面板，并翻到这条待办名下的第一篇。
      onOpenNotesForTodo: (todoId) => this.openNotesForTodo(todoId),
      // 头部「打开笔记」：切到笔记面板的列表屏（不带定位，落回全部笔记）。
      onOpenNotes: () => this.openNotePanel(null),
    });
    // replaceChildren 而不是 appendChild：气泡里还留着上一次渲染的行（碎碎念/余额），
    // 而 renderBubble 在面板开着时会提前返回、走不到清空那一步，不清就会叠在面板上方。
    this.bubble.replaceChildren(panel.el);
    this.todoPanel = panel;
    this.todoOpen = true;
    window.__dshPetDebug.todoOpen = true;
    this.renderBubble();
    this.syncInputBusy();
    this.setInteractive(true);
  },

  // 收起待办面板：摘掉面板节点、撤掉气泡变体类，再把槽位交回正常判定。
  closeTodo() {
    const panel = this.todoPanel;
    if (!panel) return;
    panel.dispose();
    this.todoPanel = null;
    this.todoOpen = false;
    window.__dshPetDebug.todoOpen = false;
    this.renderBubble();
    if (!this.menuOpen && !this.chatOpen && !this.noteOpen) this.setInteractive(false);
  },

  // 笔记面板开关：与待办同款（占气泡槽、整窗可交互、关闭后交还穿透）。
  // 与浏览器半侧共用 shared/note/panel；桌面是 file:// 页面，接口必须给绝对地址。
  toggleNote() {
    if (this.notePanel) {
      this.closeNote();
      return;
    }
    this.openNotePanel(null);
  },

  // 从待办的「📝 N」进来：只给待办 id，具体是哪篇由笔记面板自己挑。
  openNotesForTodo(todoId) {
    this.openNotePanel(todoId);
  },

  // 从笔记跳回它关联的待办：关笔记、开待办。
  openTodoFromNote() {
    this.closeNote();
    if (!this.todoPanel) this.toggleTodo();
  },

  // 建笔记面板并放进气泡槽。todoId 非空表示要直接翻到那条待办名下的第一篇。
  openNotePanel(todoId) {
    // 两个面板互斥：已开着待办就先关掉，否则两个面板的节点会叠在同一个气泡里。
    if (this.todoPanel) this.closeTodo();
    const panel = S.createNotePanel({
      baseUrl: BASE + '/notes',
      // 待办清单只用来显示「关联『交周报』」与关联菜单，取不到也不影响笔记本身。
      todosUrl: BASE + '/todos',
      onClose: () => this.closeNote(),
      keepOpenOn: (target) => typeof target?.closest === 'function' && target.closest('.pet-hit') !== null,
      onOpenTodo: () => this.openTodoFromNote(),
      // 面板缩放由配置决定（外观与字体卡里的三档），与算窗口上边距用的是同一个值。
      scale: this.pet.notePanelScale,
    });
    this.bubble.replaceChildren(panel.el);
    this.notePanel = panel;
    this.noteOpen = true;
    window.__dshPetDebug.noteOpen = true;
    // 面板要先挂上再翻页：清单是异步拉的，showNotesForTodo 自己会在拉到后重试一次。
    if (todoId) panel.showNotesForTodo(todoId);
    this.renderBubble();
    this.syncInputBusy();
    this.setInteractive(true);
  },

  // 收起笔记面板：与 closeTodo 同款，只在没有别的浮层时交还穿透。
  closeNote() {
    const panel = this.notePanel;
    if (!panel) return;
    panel.dispose();
    this.notePanel = null;
    this.noteOpen = false;
    window.__dshPetDebug.noteOpen = false;
    this.renderBubble();
    if (!this.menuOpen && !this.chatOpen && !this.todoOpen) this.setInteractive(false);
  },

  // 「回到初始位置」菜单：停掉漫游/移动，清掉会话位置，回到配置角落
  goHome() {
    this.stopThrow();
    this.stopMove();
    this.customPos = null;
    this.position();
  },

  // 「重载配置」菜单：请宿主重启桌面 Helper，与设置页「保存」同一条重启路径（宿主 POST /reload →
  // syncDesktop）。不在渲染端就地重拉：窗口数量/display/size 由宿主按 DSH_PET_PETS 建，且全局轮询是
  // 一次性启动的（loopsStarted），就地重建会漏启新循环或留下旧定时器。
  // 本请求由即将被重启的进程发出，响应可能永远不回（宿主杀进程时回调地址已失效），故不 await、
  // 不重试，失败只记日志——重载本身就是把本进程换掉。
  reloadDesktop() {
    fetch(BASE + '/reload', { method: 'POST' }).catch((e) => {
      console.warn('[dsh-pet] 重载配置请求失败（宿主不可达？）', e);
    });
  },

  // 「显示位置」菜单：改这一只宠物的 display，写它自己的配置，再由宿主重载生效。取值直接来自菜单项，
  // 渲染端不做推导（当前状态以配置为准）。不就地开关窗：窗口是进程启动时按 DSH_PET_PETS 一次性建的。
  // 与 reloadDesktop 同一处境：选「仅网页/都不」时本进程会在重载中被换掉，故不 await、不重试。
  setPetDisplay(display) {
    if (!display) return;
    fetch(BASE + '/pet-display', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: this.pet.id, display }),
    }).catch((e) => {
      console.warn('[dsh-pet] 显示位置请求失败（宿主不可达？）', e);
    });
  },

  /**
   * 自定义节点树 → DOM（custom 形态的渲染器）。
   *
   * tag 与样式白名单在 shared 的解析层已裁过，这里只做映射：不用 innerHTML，文本走 createTextNode，
   * 第三方内容因而没有注入面。样式键是 camelCase，直接赋给 el.style 即可。
   */
  renderTree(node) {
    const el = document.createElement(node.tag);
    if (node.style) {
      for (const [key, value] of Object.entries(node.style)) el.style[key] = value;
    }
    if (node.tag === 'img') {
      el.src = node.src || '';
      el.alt = '';
      return el;
    }
    // 文本与子节点可同时存在：先文本、后子节点（与 textContent + appendChild 的顺序一致）
    if (node.text) el.appendChild(document.createTextNode(node.text));
    for (const child of node.children || []) el.appendChild(this.renderTree(child));
    return el;
  },
});
