/**
 * 右键菜单、对话弹窗与悬浮提示的入口：三样都是贴在宠物上的浮层，共享同一套关闭与定位时机。
 * 不负责动作本身：菜单叶子交给 menu-actions 派发，对话内容由 shared/chat 与宿主 /chat 处理。
 * 浮层句柄只在本模块持有，卸载时统一关闭；提示位置直接写 style，不走 React 状态。
 * @module dsh-pet/src/client/pet/card/entry
 */
import {
  CHAT_HOTKEY_HINT,
  createHearHold,
  isGlanceHotkey,
  mountChatDialog,
  type ChatDialogMount,
  type EncodedImage,
} from '../../../shared/chat/index.ts';
import {
  GLANCE_FRAME_MAX_SIDE,
  GLANCE_FRAME_QUALITIES,
  captureDisplayFrame,
} from '../../../shared/chat/capture.ts';
import { displayOfHotkey } from '../../../shared/display-hotkey.ts';
import { SLEEP_HOTKEY_HINT, isSleepHotkey } from '../../../shared/sleep-hotkey.ts';
import { TODO_HOTKEY_HINT, isTodoHotkey } from '../../../shared/todo/hotkey.ts';
import { NOTE_HOTKEY_HINT, isNoteHotkey } from '../../../shared/note/hotkey.ts';
import { PICK_POSITION_HOTKEY_HINT, isPickPositionHotkey } from '../../../shared/pick-position-hotkey.ts';
import type { PetDisplay } from '../../../shared/types.ts';
import { bindOpenChat } from './open-chat.ts';
import { registerPetChatHandle } from './registry.ts';
import {
  applyMenuConfig,
  balanceProvidersBranch,
  buildMemeBranch,
  buildMenuTree,
  buildMoreBranch,
  displayMenuBranch,
  MENU_LABELS,
  memeThumbUrl,
  mountContextMenu,
  type MenuNode,
} from '../../../shared/menu.ts';
import { ROUTE_PATH } from '../../../shared/constants.ts';
import { fetchBalanceProviders } from '../../../shared/state.ts';
import { TOOLTIP_GAP_RATIO, tooltipPlacement } from '../../../shared/tooltip.ts';
import type { MenuMoreItem } from '../../../shared/menu.ts';
import type { CardLive } from './live.ts';
import type { CardMotion } from './motion.ts';
import type { CardStateApi } from './state.ts';
import type { Drag } from '../motion/drag.ts';
import type { MenuActions } from '../menu-actions.ts';
import type { RuntimePet } from '../types.ts';
import { mountPositionPicker, type PositionPicker } from './position-picker.ts';
import type * as ReactNS from 'react';

/** 注入的 react 能力。 */
export interface CardEntryRuntime {
  /** 副作用；卸载时关闭浮层。 */
  useEffect: (effect: ReactNS.EffectCallback, deps?: ReactNS.DependencyList) => void;
  /** 引用；浮层句柄与提示节点。 */
  useRef: <T>(initial: T) => ReactNS.MutableRefObject<T>;
}

/** 浮层入口的输入。 */
export interface CardEntryInput {
  /** 卡状态：提示显隐与写入口。 */
  card: CardStateApi;
  /** 成品配置的最新值。 */
  cfgRef: ReactNS.MutableRefObject<RuntimePet>;
  /** 装配根迟绑槽。 */
  live: ReactNS.MutableRefObject<CardLive>;
  /** 运动面：开菜单前要停飞与停走。 */
  motion: CardMotion;
  /** 拖拽驱动：拖拽中或刚拖完不弹菜单。 */
  drag: Drag;
  /** 第三方菜单项快照；只在右键那一刻读。 */
  menuItemsRef: ReactNS.MutableRefObject<MenuMoreItem[]>;
  /** 菜单动作派发。 */
  runMenuAction: MenuActions['run'];
  /** 打开待办面板：面板占气泡槽，显隐归气泡单槽管。 */
  showTodo: () => void;
  /** 开关待办面板：D 键用，已开则收起。 */
  toggleTodo: () => void;
  /** 打开笔记面板：同样占气泡槽，显隐归气泡单槽管。 */
  showNote: () => void;
  /** 开关笔记面板：N 键用，已开则收起。 */
  toggleNote: () => void;
  /** 悬浮提示节点：位置由本模块直接写 style。 */
  tipRef: ReactNS.MutableRefObject<HTMLDivElement | null>;
  /** 舞台节点：对话弹窗贴命中区右上角。 */
  stage: () => HTMLDivElement | null;
  /** 报告选点态切换：选点期间随机链不得再发起自主走位。 */
  onPositionPickChange?: (picking: boolean) => void;
}

/** 浮层入口对外的读写面。 */
export interface CardEntry {
  /** 把提示框摆到光标右下，放不下时翻边并夹回视口。 */
  placeTip: (clientX: number, clientY: number) => void;
  /** 打开右键菜单。 */
  handleContextMenu: (e: ReactNS.MouseEvent<HTMLDivElement>) => void;
  /** 打开对话弹窗：菜单里「对话」那一项走这里；带图时直接进入待发送状态（拖拽用）。 */
  openChat: (image?: File) => void;
  /** 打开待办面板（右键菜单入口）。 */
  openTodo: () => void;
  /** 打开笔记面板（右键菜单入口）。 */
  openNote: () => void;
  /** 进入 Web 端「指定位置」选点态。 */
  startPickPosition: () => void;
  /** 指针进入：先摆位再显示。 */
  onPointerEnter: (e: ReactNS.PointerEvent<HTMLDivElement>) => void;
  /** 指针离开：收起提示。 */
  onPointerLeave: () => void;
}

/**
 * 造浮层入口的 hook。
 *
 * @param rt - 注入的 react 能力。
 * @returns 接收装配输入的 hook，返回菜单、对话与提示的入口。
 */
export function createCardEntry(rt: CardEntryRuntime) {
  const { useEffect, useRef } = rt;

  return function useCardEntry(input: CardEntryInput): CardEntry {
    const {
      card,
      cfgRef,
      drag,
      live,
      menuItemsRef,
      motion,
      onPositionPickChange,
      runMenuAction,
      showNote,
      showTodo,
      stage,
      tipRef,
      toggleNote,
      toggleTodo,
    } = input;
    // 右键菜单与对话弹窗当前的句柄，卸载或重开前清理。对话弹窗还要按住说话遥控开录/收尾。
    const menuRef = useRef<{ close: () => void } | null>(null);
    const chatRef = useRef<ChatDialogMount | null>(null);
    const pickRef = useRef<PositionPicker | null>(null);
    // 打开菜单前要拉一次余额服务商目录：这期间再按右键不叠开第二个菜单。
    let menuOpening = false;

    /** 把提示框摆到光标右下，放不下时翻边并夹回视口。
     *  直接写 DOM style：每次鼠标移动都走 React 状态会让整个 PetCard 重渲染。
     */
    const placeTip = (clientX: number, clientY: number): void => {
      const tipEl = tipRef.current;
      if (!tipEl) return;
      const viewport = document.documentElement;
      const p = tooltipPlacement(
        { x: clientX, y: clientY },
        { w: tipEl.offsetWidth, h: tipEl.offsetHeight },
        { x: 0, y: 0, w: viewport.clientWidth, h: viewport.clientHeight },
        motion.metrics().size * TOOLTIP_GAP_RATIO,
      );
      tipEl.style.left = p.x + 'px';
      tipEl.style.top = p.y + 'px';
    };

    // 卸载时关闭可能开着的右键菜单与对话弹窗。
    useEffect(
      () => () => {
        if (menuRef.current) {
          menuRef.current.close();
          menuRef.current = null;
        }
        if (chatRef.current) {
          chatRef.current.close();
          chatRef.current = null;
        }
        if (pickRef.current) {
          pickRef.current.close();
          pickRef.current = null;
        }
      },
      [],
    );

    /** 挂载对话弹窗：弹窗贴在身体命中区右上角，视频框右上角不等于宠物右上角；超出视口夹回。 */
    const mountChat = (seed: { image?: File; encoded?: EncodedImage }): void => {
      if (chatRef.current) chatRef.current.close();
      const hitRect = stage()?.querySelector('.dsh-pet-hit')?.getBoundingClientRect();
      chatRef.current = mountChatDialog({
        petId: cfgRef.current.id,
        baseUrl: ROUTE_PATH + '/chat',
        surface: 'web',
        x: hitRect ? hitRect.right + 6 : window.innerWidth - 256,
        y: hitRect ? hitRect.top + 6 : 8,
        ...(seed.image ? { initialImage: seed.image } : {}),
        ...(seed.encoded ? { initialEncoded: seed.encoded } : {}),
        // 浏览器侧截屏：getDisplayMedia 抓一帧，系统选择器由用户确认
        capture: captureDisplayFrame,
        onSent: () => {
          // 发送成功：回复已写进 /state，长轮询会立刻返回并弹气泡。
          console.info('[dsh-pet] 对话已发送 pet=' + cfgRef.current.id);
        },
        onClose: () => {
          chatRef.current = null;
        },
      });
    };

    /** 打开对话（菜单、悬停 L、拖拽都走这条）；带图时直接进入待发送状态。 */
    const openChat = (image?: File): void => mountChat(image ? { image } : {});

    /** 把一张图送进对话：已开着就塞进去（不丢写了一半的字），没开就带图打开。 */
    const openChatWithImage = (file: File): void => {
      const existing = chatRef.current;
      if (existing !== null) {
        void existing.setImageFile(file);
        return;
      }
      openChat(file);
    };

    /** 打开待办面板：面板占气泡槽，重复点击是幂等的。 */
    const openTodo = (): void => showTodo();

    /** 打开笔记面板：同样占槽，幂等。 */
    const openNote = (): void => showNote();

    /** 进入「指定位置」选点态；再次号召点时先收掉上一张层，卸载由上面的清理统一关闭。 */
    const startPickPosition = (): void => {
      if (pickRef.current) pickRef.current.close();
      onPositionPickChange?.(true);
      let picker: PositionPicker | null = null;
      picker = mountPositionPicker({
        petId: cfgRef.current.id,
        onClose: () => {
          if (pickRef.current === picker) pickRef.current = null;
          onPositionPickChange?.(false);
        },
        onError: (message) => console.warn('[dsh-pet] 指定位置失败 ' + message),
      });
      pickRef.current = picker;
    };

    /** 「按住说话」按下：弹窗没开就先开一个，再让它开录；已开着就直接在它上面开录。 */
    const startChatHear = (): void => {
      if (!chatRef.current) openChat();
      chatRef.current?.startHear();
    };
    /** 「按住说话」松开：只收尾，不关弹窗——识别结果要落进输入框让人看一眼。 */
    const stopChatHear = (): void => {
      chatRef.current?.stopHear();
    };
    /** 打开对话：已经开着就只把焦点交回输入框，重开会把打了一半的字丢掉。 */
    const openChatOrFocus = (): void => {
      const existing = chatRef.current;
      if (existing === null) {
        openChat();
        return;
      }
      existing.el.querySelector<HTMLTextAreaElement>('.dsh-pet-chat-input')?.focus();
    };

    /** 截一帧塞进对话；截不到时照样开弹窗，把原因写在弹窗里——静默失败会被当成快捷键坏了。 */
    const captureInto = async (): Promise<void> => {
      let encoded: EncodedImage;
      try {
        encoded = await captureDisplayFrame();
      } catch (error) {
        const reason = '截屏失败：' + (error instanceof Error ? error.message : String(error));
        const opened = chatRef.current;
        if (opened !== null) {
          opened.flash(reason);
          return;
        }
        mountChat({});
        chatRef.current?.flash(reason);
        return;
      }
      const existing = chatRef.current;
      if (existing !== null) {
        existing.setEncoded(encoded);
        return;
      }
      mountChat({ encoded });
    };

    /** 截图动作的对外形状；异步收在里面，调用方不关心。 */
    const screenshot = (): void => {
      void captureInto();
    };

    /** 看屏幕是否正在进行：浏览器抓屏要弹系统选择器，连按 S 不能叠出多个。 */
    const glanceBusyRef = useRef(false);
    /**
     * 看屏幕（悬停 S 键）：抓一帧桌面压到 1280 → POST /glance（manual）→ 评论经 /state 回来弹气泡。
     * 抓屏被取消或接口失败只记日志，不弹对话弹窗。
     */
    const glance = (): void => {
      if (glanceBusyRef.current) return;
      glanceBusyRef.current = true;
      void (async () => {
        const petId = cfgRef.current.id;
        try {
          const encoded = await captureDisplayFrame({
            maxSide: GLANCE_FRAME_MAX_SIDE,
            qualities: GLANCE_FRAME_QUALITIES,
          });
          const url =
            ROUTE_PATH + '/glance?pet=' + encodeURIComponent(petId) + '&surface=web&trigger=manual';
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ attachment: { mediaType: encoded.mediaType, data: encoded.base64 } }),
          });
          const result = (await response.json().catch(() => null)) as Record<string, unknown> | null;
          if (!response.ok || !result || result.ok === false) {
            const fallback = result && (result.message || result.reason) ? result.message || result.reason : 'HTTP ' + response.status;
            throw new Error(String(fallback));
          }
          console.info('[dsh-pet] 看屏幕已生成 pet=' + petId + ' ' + String(result.text || '').length + ' 字');
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          console.warn('[dsh-pet] 看屏幕失败 pet=' + petId + '：' + reason);
        } finally {
          glanceBusyRef.current = false;
        }
      })();
    };

    // 悬停标记：快捷键与拖拽都只在"鼠标停在这只宠物上"时生效，避免和页面其它交互抢事件。
    const hoverRef = useRef(false);
    const startPickPositionRef = useRef<() => void>(() => {});
    startPickPositionRef.current = startPickPosition;
    // 挂载时注册一次监听，但始终调用最新的 openChat 闭包（它读 ref，不能捕获旧值）。
    const openChatRef = useRef<(image?: File) => void>(openChat);
    openChatRef.current = openChat;
    // stage 是 getter（首次渲染时节点还不存在），effect 里再取一次，并用 ref 避开依赖告警。
    const stageGetterRef = useRef(stage);
    stageGetterRef.current = stage;
    // 待办开关同样只在悬停时生效；存 ref 是因为它每次渲染都新建，闭包会捕获旧的那份。
    const toggleTodoRef = useRef(toggleTodo);
    toggleTodoRef.current = toggleTodo;
    // 笔记同理：N 键只在悬停时生效，闭包里要拿最新的那份。
    const toggleNoteRef = useRef(toggleNote);
    toggleNoteRef.current = toggleNote;
    // 睡觉同样是切换语义：按下的那一刻现读状态，决定发 /sleep 还是 /wake（与菜单那一项同一件事）。
    const toggleSleepRef = useRef<() => void>(() => {});
    toggleSleepRef.current = () => {
      const asleep = live.current.flow?.sleeping() ?? false;
      runMenuAction(asleep ? { label: '起来', action: 'wake' } : { label: '睡觉', action: 'sleep' });
    };
    // 数字键切显示位置：与右键「显示位置」子菜单同一条动作派发（写 display 配置，宿主重启生效）。
    const switchDisplayRef = useRef<(display: PetDisplay) => void>(() => {});
    switchDisplayRef.current = (display) => {
      runMenuAction({ label: '显示位置', action: 'set-display', display });
    };
    // 按住说话的按下/松开同样每次渲染都新建闭包；状态机只建一次，只能经 ref 取最新的那两个。
    const startChatHearRef = useRef<() => void>(startChatHear);
    startChatHearRef.current = startChatHear;
    const stopChatHearRef = useRef<() => void>(stopChatHear);
    stopChatHearRef.current = stopChatHear;
    const openChatOrFocusRef = useRef<() => void>(openChatOrFocus);
    openChatOrFocusRef.current = openChatOrFocus;
    const openChatWithImageRef = useRef<(file: File) => void>(openChatWithImage);
    openChatWithImageRef.current = openChatWithImage;
    const screenshotRef = useRef<() => void>(screenshot);
    screenshotRef.current = screenshot;
    const glanceRef = useRef<() => void>(glance);
    glanceRef.current = glance;
    // 全局快捷键要能遥控这一只：登记开关窗、开关录音、截图与指定位置，卸载时摘掉。
    // 句柄里全走 ref，卡片重渲染不会让登记表拿到过期闭包；cfgRef 本身也是稳定引用，列进依赖只为满足规则。
    useEffect(
      () =>
        registerPetChatHandle(cfgRef.current.id, {
          open: () => openChatOrFocusRef.current(),
          // close 走弹窗自己的 onClose，句柄随之置空，isOpen 立刻转假。
          close: () => chatRef.current?.close(),
          isOpen: () => chatRef.current !== null,
          startHear: () => startChatHearRef.current(),
          stopHear: () => stopChatHearRef.current(),
          isHearing: () => chatRef.current?.isHearing() ?? false,
          screenshot: () => screenshotRef.current(),
          pickPosition: () => startPickPositionRef.current(),
        }),
      [cfgRef],
    );
    // 悬停键共用一次挂载：L 开对话、按住 M 说话、S 看屏幕、Z 切换睡/醒、D 开关待办、N 笔记、G 指定位置、1-4 切显示位置。
    // 全部只在鼠标停在这只宠物上时生效；按住说话另有一条——焦点在宠物自己的弹窗里也算，
    // 但在弹窗输入框里打字时不算（否则拼音里的 m 会被当成开录，见 createHearHold）。
    useEffect(() => {
      // 挂载时注册一次监听，但始终调用最新的闭包（它们读 ref，不能捕获旧值）。
      const offChat = bindOpenChat({
        stage: stageGetterRef.current(),
        isHovered: () => hoverRef.current,
        openChat: (image) => (image === undefined ? openChatRef.current() : openChatWithImageRef.current(image)),
      });
      // 按住 M：按下开录、松手收尾。状态机自己管自动重复与松开，这里只管把事件送进去。
      const hearHold = createHearHold({
        isArmed: () => {
          if (hoverRef.current) return true;
          const chat = chatRef.current;
          const active = document.activeElement;
          return !!chat && !!active && chat.el.contains(active);
        },
        onPress: () => startChatHearRef.current(),
        onRelease: () => stopChatHearRef.current(),
      });
      const onKeyDown = (e: KeyboardEvent): void => {
        if (hearHold.onKeyDown(e)) {
          e.preventDefault();
          return;
        }
        if (!hoverRef.current) return;
        const display = displayOfHotkey(e);
        if (display !== undefined) {
          e.preventDefault();
          switchDisplayRef.current(display);
          return;
        }
        if (isGlanceHotkey(e)) {
          e.preventDefault();
          glanceRef.current();
          return;
        }
        if (isSleepHotkey(e)) {
          e.preventDefault();
          toggleSleepRef.current();
          return;
        }
        if (isTodoHotkey(e)) {
          e.preventDefault();
          toggleTodoRef.current();
          return;
        }
        if (isPickPositionHotkey(e)) {
          e.preventDefault();
          startPickPositionRef.current();
          return;
        }
        if (!isNoteHotkey(e)) return;
        e.preventDefault();
        toggleNoteRef.current();
      };
      const onKeyUp = (e: KeyboardEvent): void => hearHold.onKeyUp(e);
      document.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('keyup', onKeyUp, true);
      return () => {
        offChat();
        document.removeEventListener('keydown', onKeyDown, true);
        document.removeEventListener('keyup', onKeyUp, true);
      };
    }, []);
    // 菜单的动作面里含「对话」一条，回调注册一次即可：弹窗句柄在闭包里。
    live.current.placeTip = placeTip;
    live.current.tipOn = () => card.state.tipOn;

    /** 打开右键菜单：先取余额服务商目录（「查询列表」子菜单需要它），再按默认结构挂载。 */
    const openMenu = async (clientX: number, clientY: number): Promise<void> => {
      if (menuOpening) return;
      menuOpening = true;
      try {
        // 工具项与动作树；「查看余额」无条件显示，手动请求不受开关限制。
        // 第三方菜单项统一收在「更多」下：label 唯一的平铺，重名的按 owner 分子菜单（见 buildMoreBranch）。
        const more = buildMoreBranch(menuItemsRef.current);
        // 「配图」：按配置里的清单分成「纳入对话的配图 / 其他」，点一张就用它说一句。
        // 没有可用图时返回 null，整项不出现（不占一个点开是空的菜单）。
        // 缩略图靠 /pic/memes/<素材根>/<名称>.png：素材根就是拍平时写入的条目 key。
        const pic = cfgRef.current;
        const memes = buildMemeBranch(pic, (name) => memeThumbUrl(ROUTE_PATH, pic.assetRoot, name));
        // 「查询列表」：列出全部已注册的余额服务，点一项就用那一家查一次；目录拿不到时整项不出现。
        const providers = await fetchBalanceProviders(ROUTE_PATH + '/balance/providers');
        const balanceList = providers ? balanceProvidersBranch(providers) : null;
        // 睡觉/起来是同一个入口的两种文案：睡着时点它等于叫醒（与「点击宠物」同义）。
        // 该条目没配 animations.sleep 就整项不出现——与配置注释「不写 = 没有睡觉功能」一致。
        const asleep = live.current.flow?.sleeping() ?? false;
        const canSleep = (cfgRef.current.animations.sleep ?? []).length > 0;
        const sleepItem: MenuNode = asleep
          ? { label: '起来', action: 'wake', hint: SLEEP_HOTKEY_HINT }
          : { label: '睡觉', action: 'sleep', hint: SLEEP_HOTKEY_HINT };
        // 顺序与桌面端同一排法：余额 / 查询列表 / 待办 / 笔记 / 碎碎念 / 对话 / 配图 / 睡觉 → 动作树 → 显示位置 / 回到初始位置。
        // 桌面专属的两项（打开软件、重载配置）在网页端没有对应动作，不出现。
        const tools: MenuNode[] = [
          { label: MENU_LABELS['show-balance'], action: 'show-balance' },
          ...(balanceList ? [balanceList] : []),
          { label: MENU_LABELS['show-environment'], action: 'show-environment' },
          { label: MENU_LABELS.todo, action: 'todo', hint: TODO_HOTKEY_HINT },
          { label: MENU_LABELS.note, action: 'note', hint: NOTE_HOTKEY_HINT },
          { label: MENU_LABELS.whisper, action: 'whisper' },
          { label: MENU_LABELS.chat, action: 'chat', hint: CHAT_HOTKEY_HINT },
          ...(memes ? [memes] : []),
          ...(canSleep ? [sleepItem] : []),
        ];
        const tail: MenuNode[] = [
          // 显示位置子菜单与桌面端同一份；改成不含 web 的值后本宠物会从页面消失。
          displayMenuBranch(),
          { label: MENU_LABELS['pick-position'], action: 'pick-position', hint: PICK_POSITION_HOTKEY_HINT },
          { label: MENU_LABELS.home, action: 'home' },
        ];
        // 条目级 menu 决定一级显示哪些项、什么顺序；没配（或空数组）时原样返回，默认菜单不变。
        const tree = applyMenuConfig(
          [...tools, ...buildMenuTree(cfgRef.current.animations), ...tail, ...(more ? [more] : [])],
          cfgRef.current.menu,
        );
        if (!tree.length) return;
        motion.flight.stop(); // 菜单弹出前停住飞行中的宠物。
        motion.stopMove(); // 菜单悬停期间宠物不漫游。
        if (menuRef.current) menuRef.current.close();
        menuRef.current = mountContextMenu({
          tree,
          x: clientX,
          y: clientY,
          onAction: runMenuAction,
          // 菜单被点外或 Esc 关闭时置空句柄，避免残留引用。
          onClose: () => {
            if (menuRef.current) menuRef.current = null;
          },
        });
      } finally {
        menuOpening = false;
      }
    };

    /** 右键入口：同步拦住浏览器菜单，再异步打开（打开前要拉一次余额服务商目录）。 */
    const handleContextMenu = (e: ReactNS.MouseEvent<HTMLDivElement>): void => {
      e.preventDefault();
      e.stopPropagation(); // 不触碰 DSH 页面的菜单与右键处理。
      if (drag.isActive() || drag.justDragged()) return;
      void openMenu(e.clientX, e.clientY).catch((error: unknown) => {
        console.warn('[dsh-pet] 打开右键菜单异常', error);
      });
    };

    return {
      handleContextMenu,
      onPointerEnter: (e) => {
        hoverRef.current = true;
        placeTip(e.clientX, e.clientY); // 先摆位再显示，否则会先在兜底坐标闪一帧。
        card.actions.setTipOn(true);
      },
      onPointerLeave: () => {
        hoverRef.current = false;
        card.actions.setTipOn(false);
      },
      openChat,
      openNote,
      openTodo,
      startPickPosition,
      placeTip,
    };
  };
}
