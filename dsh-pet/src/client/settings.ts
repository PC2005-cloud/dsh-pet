/**
 * 「桌宠配置」设置页（`settings.section` 插槽，id 为 pet-config）：编辑 main 条目的宠物列表与全局默认值。
 * 本文件是装配根：持有表单状态、串起加载与写盘、把卡片拼成一页；卡片、字典、样式与 HTTP 都在 `settings/` 里。
 * 只读成品配置里可编辑的 main 条目，不自行拼条目级字段；文件宠物永不回写。
 * 保存与同步都全量写用户层，再把宿主返回的成品交给容器重渲染——两条路都无需刷新页面。
 * @module dsh-pet/src/client/settings
 */
import { ROUTE_PATH } from '../shared/constants.ts';
import { avatarUrl } from '../shared/avatar.ts';
import { DEFAULT_FONT } from '../shared/fonts.ts';
import type { MemoryConfig } from '../shared/memory.ts';
import { DEFAULT_PHYSICS } from '../shared/physics.ts';
import type { FontConfig, ModelSelection, PhysicsParams, Weights } from '../shared/types.ts';
import type { FunctionComponent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { requestNotificationPermission } from './notify.ts';
import { injectSettingsCss } from './settings/css.ts';
import { type Feedback, makeActions } from './settings/actions.ts';
import { petBridge } from './settings/bridge.ts';
import { type MergedConfig, readConfigEntries, readMainConfig, type SaveFields } from './settings/config/index.ts';
import { type DialogState, makeDialog } from './settings/dialog.ts';
import { makeEnvironmentCard } from './settings/environment-card.ts';
import { makeFontCard } from './settings/font-card.ts';
import { makeGlobalCard, type GlobalFlagKey, type GlobalFlags } from './settings/global-card.ts';
import { makeMenuCard } from './settings/menu-card.ts';
import { makeLoadStatus } from './settings/load-status.ts';
import { makeMemoryCard } from './settings/memory-card.ts';
import { makeBalanceCard } from './settings/balance-card.ts';
import {
  makeModelCard,
  type ChatFlagKey,
  type ChatFlagValues,
  type ModelCardDefaults,
  type ModelFieldKey,
} from './settings/model-card.ts';
import { makeMobileCard } from './settings/mobile-card.ts';
import { makeMotionCard } from './settings/motion-card.ts';
import { makeModelPicker } from './settings/picker/index.ts';
import { makeVoicePicker } from './settings/picker/voice-picker.ts';
import { runNotificationTest } from './settings/notify-test.ts';
import { makeKindTabs } from './settings/kind-tabs.ts';
import { makePathsCards } from './settings/paths-cards.ts';
import { makePetCard } from './settings/pet-card.ts';
import { uploadPetAvatar } from './settings/avatar-upload.ts';
import { makePetTabs } from './settings/pet-tabs.ts';
import { createWriteFlow } from './settings/config/index.ts';
import { createDefaults } from './settings/defaults.ts';
import { makePhysicsCard } from './settings/physics-card.ts';
import { scrollSectionToTop } from './settings/section-scroll.ts';
import { makeShortcutsCard } from './settings/shortcuts-card.ts';
import { attachTipLayer } from './settings/tip-layer.ts';
import type { ShortcutHost } from './app-shortcut.ts';
import type { SettingsRuntime } from './settings/runtime.ts';
import { useConfigLoad } from './settings/config/index.ts';
import { usePetList } from './settings/use-pet-list.ts';
import { useRemoteData } from './settings/use-remote-data.ts';
import { makeUiKit } from './settings/ui.ts';
import { makeVoiceCard, type VoiceCardDefaults, type VoiceOption } from './settings/voice-card.ts';
import { DEFAULT_WEIGHTS } from '../shared/weights.ts';

// 字典与桥的真源都在 settings/ 里：宿主的 locale 注册、容器与测试夹具都经这里取，不各自深路径引用。
export { dicts, NS } from './settings/locales/index.ts';
export type { Key } from './settings/locales/index.ts';
export { petBridge };

/** 单个图标的 SVG 元素描述：tag 是元素名，attrs 原样交给 React。 */
interface NavGlyphNode {
  tag: 'path' | 'circle' | 'rect' | 'ellipse';
  attrs: Record<string, string | number>;
}

/**
 * 六个设置板块的线性图标：16×16、stroke 1.2、无填充，描边色由外层 svg 的 currentColor 给出。
 * 与独立模式 `settings-page/chrome.ts` 的 `SECTION_GLYPHS` 是同一套 path 数据，两边必须逐字一致；
 * 独立模式的 `settings.test.ts` 会读本文件核对 path，避免两套图标悄悄分叉。
 */
const NAV_GLYPHS: Record<string, ReadonlyArray<NavGlyphNode>> = {
  // 宠物：四趾 + 掌垫。
  pet: [
    {
      tag: 'path',
      attrs: {
        d: 'M8 8.9c-1.8 0-3.3 1.2-3.3 2.4 0 .8.9 1.3 2 1.3.6 0 1.1-.2 1.3-.3.2.1.7.3 1.3.3 1.1 0 2-.5 2-1.3 0-1.2-1.5-2.4-3.3-2.4Z',
      },
    },
    { tag: 'circle', attrs: { cx: 4.9, cy: 5.7, r: 1 } },
    { tag: 'circle', attrs: { cx: 6.95, cy: 4.25, r: 1 } },
    { tag: 'circle', attrs: { cx: 9.05, cy: 4.25, r: 1 } },
    { tag: 'circle', attrs: { cx: 11.1, cy: 5.7, r: 1 } },
  ],
  // 外观与场景：相框里一轮太阳与山脊。
  look: [
    { tag: 'rect', attrs: { x: 2.2, y: 2.8, width: 11.6, height: 10.4, rx: 1.8 } },
    { tag: 'circle', attrs: { cx: 5.8, cy: 6.2, r: 1.1 } },
    { tag: 'path', attrs: { d: 'M3.4 11.6l2.9-3 2.1 2.1 1.6-1.5 2.6 2.4' } },
  ],
  // 动作与手感：向右滚动的球与三道速度线。
  motion: [
    { tag: 'circle', attrs: { cx: 9.9, cy: 8.1, r: 3.1 } },
    { tag: 'path', attrs: { d: 'M2 5.7h2.6M1.7 8.1h2.9M2.4 10.5h2.2' } },
  ],
  // 语音与对话：麦克风。
  talk: [
    { tag: 'rect', attrs: { x: 6.2, y: 2.6, width: 3.6, height: 6, rx: 1.8 } },
    { tag: 'path', attrs: { d: 'M4.6 8.2v.5a3.4 3.4 0 0 0 6.8 0v-.5M8 12.1v1.7M6.3 13.8h3.4' } },
  ],
  // 系统与交互：齿轮（外圈 + 轮毂 + 八齿）。
  system: [
    { tag: 'circle', attrs: { cx: 8, cy: 8, r: 3.3 } },
    { tag: 'circle', attrs: { cx: 8, cy: 8, r: 1.35 } },
    {
      tag: 'path',
      attrs: {
        d: 'M11.3 8h1.6M8 11.3v1.6M4.7 8H3.1M8 4.7V3.1M10.33 10.33l1.14 1.14M5.67 10.33 4.53 11.47M5.67 5.67 4.53 4.53M10.33 5.67l1.14-1.14',
      },
    },
  ],
  // 高级与数据：数据库圆柱。
  advanced: [
    { tag: 'ellipse', attrs: { cx: 8, cy: 4.4, rx: 4.4, ry: 1.7 } },
    {
      tag: 'path',
      attrs: { d: 'M3.6 4.4v7.2a4.4 1.7 0 0 0 8.8 0V4.4M3.6 8.1a4.4 1.7 0 0 0 8.8 0' },
    },
  ],
};

/**
 * 制造「桌宠配置」设置页组件。
 * 浏览器半侧是 `__ModuleLoader__` 单文件形态，react 能力只能由宿主在运行时注入，
 * 因此以工厂接收依赖，造出组件后再注册进设置页插槽。
 * @param rt - 运行时注入的依赖：`h`、hooks 与翻译函数 `t`。
 * @param ctx - 客户端上下文：只用于读用户改绑后的快捷键键位。
 * @returns 设置页组件；`close` 由设置页外壳提供，本页未使用。
 */
export function makePetConfigSection(
  rt: SettingsRuntime,
  ctx: ShortcutHost,
): FunctionComponent<{ close?: () => void }> {
  const { h, useState, useEffect, useRef, useCallback, t } = rt;

  // 样式注入幂等，重复渲染不会重复插入。
  injectSettingsCss();

  const { q } = makeUiKit({ h, t });

  // 卡片在 settings/ 里各自成文件，这里只造一次实例：组件类型必须跨渲染稳定，
  // 否则选择器的浮层状态（打开 / 搜索词 / 高亮）每次渲染都会丢。
  const ModelPicker = makeModelPicker({ h, useState, useEffect, useRef, t });
  const VoicePicker = makeVoicePicker({ h, useState, useEffect, useRef });
  const PetTabs = makePetTabs({ h, t });
  const KindTabs = makeKindTabs({ h, t });
  const PetCard = makePetCard(rt);
  const GlobalCard = makeGlobalCard(rt);
  const MenuCard = makeMenuCard(rt);
  const EnvironmentCard = makeEnvironmentCard(rt);
  const MemoryCard = makeMemoryCard(rt);
  const BalanceCard = makeBalanceCard(rt);
  const VoiceCard = makeVoiceCard(rt, VoicePicker);
  const FontCard = makeFontCard(rt);
  const ModelCard = makeModelCard(rt, ModelPicker);
  const PhysicsCard = makePhysicsCard(rt);
  const MotionCard = makeMotionCard(rt);
  const ShortcutsCard = makeShortcutsCard(rt, ctx);
  const MobileCard = makeMobileCard(rt);
  const Actions = makeActions(rt);
  const { ConfigMetaCard, StorageCard } = makePathsCards(rt);
  const SettingsDialog = makeDialog(rt);
  const LoadStatus = makeLoadStatus({ h, t });
  // 「恢复默认」用的内置默认值：编译期没有第二份，装配时向宿主取一次。
  const useDefaults = createDefaults({ useState, useEffect });

  return function PetConfigSection() {
    const [saving, setBusy] = useState(false);
    const [msg, setMsg] = useState<Feedback>({ kind: '', text: '' });
    // 权限申请的反馈，就地显示在按钮旁，与保存反馈分离。
    const [permMsg, setPermMsg] = useState<Feedback>({ kind: '', text: '' });
    // 当前设置板块：导航与面板都由它驱动，切换时只换 hidden，不卸载卡片（下拉与展开态才不会丢）。
    const [tab, setTab] = useState<string>('pet');
    // 有卡片改过、还没成功写盘：保存按钮加主色点，操作条出现提示；保存成功后清掉。
    const [dirty, setDirty] = useState(false);
    const markDirty = useCallback(() => setDirty(true), []);
    // 保存成功的反馈一出现就清掉未保存标记；校验失败 / 写盘失败保留，用户还得接着存。
    const reportMsg = useCallback((feedback: Feedback) => {
      setMsg(feedback);
      if (feedback.kind === 'ok') setDirty(false);
    }, []);
    // 切换板块顺手清掉上一个板块的保存 / 失败反馈：常驻操作条不会跟着换内容，
    // 留着「已保存」会让用户在 B 板块改动后误以为也存过了。
    const switchTab = useCallback((id: string) => {
      setTab(id);
      setMsg({ kind: '', text: '' });
    }, []);
    // 任何改配置的动作都先置「未保存」，再交给原来的处理器；卡片各自的状态逻辑不变。
    const dirtying = <A extends unknown[]>(fn: (...args: A) => void): ((...args: A) => void) => {
      return (...args: A) => {
        markDirty();
        fn(...args);
      };
    };
    // 设置页根节点：Ctrl+S 只在它可见时接管（DSH 若在别的设置页保持本组件挂载，不能把别人的快捷键抢走）
    const rootRef = useRef<HTMLElement | null>(null);
    // 切板块把整页收回顶部：只滚最近的真正可滚动祖先，让它带着导航栏一起露出来。
    // 不滚内容列——单列布局下导航栏就在内容列上方，把内容列滚到顶等于把 rail 顶出视口。
    const prevTab = useRef<string | null>(null);
    useEffect(() => {
      if (prevTab.current === null) {
        prevTab.current = tab;
        return;
      }
      if (prevTab.current === tab) return;
      prevTab.current = tab;
      scrollSectionToTop(rootRef.current);
    }, [tab]);
    // 确认 / 提示弹窗：remove 删除宠物、lastOne 只剩一只删不了、sync 同步覆盖、corrupt 用户配置已损坏。
    const [dialog, setDialog] = useState<DialogState>(null);
    // 宠物列表的增删改与选中项都在 settings/use-pet-list.ts：列表覆盖全部条目（main + 文件宠物）。
    const {
      pets,
      mainPets,
      kinds,
      kind,
      visiblePets,
      selId,
      entryPrompt,
      select,
      selectKind,
      update,
      add,
      requestRemove,
      remove,
      replace,
      packWrites,
    } = usePetList(rt, setDialog);
    // 一次性拉取的宿主数据：落盘位置（两张路径卡）与候选模型清单（下拉框）。
    const { paths, catalog, catalogFailed } = useRemoteData(rt);
    // 内置默认值：读不到就是 null，卡片据此禁用「恢复默认」。
    const defaults = useDefaults();

    // 说明气泡：挂 body 摆位（伪元素会被窗口边缘与滚动容器裁掉），随页面卸载一起拆。
    useEffect(() => attachTipLayer(), []);

    // 音色列表：与配置无关的一次性拉取，失败留空即可（下拉会只显示当前值）。
    // 宿主按 provider 分组返回；这里拍平成一维并带上组名，由下拉渲染成 optgroup 式的分隔标题。
    useEffect(() => {
      let alive = true;
      void fetch(ROUTE_PATH + '/voice/voices')
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { providers?: { name?: string; voices?: VoiceOption[] }[] } | null) => {
          if (!alive || !body || !Array.isArray(body.providers)) return;
          setVoiceOptions(
            body.providers.flatMap((group) =>
              (Array.isArray(group.voices) ? group.voices : []).map((voice) => ({
                ...voice,
                ...(group.name === undefined ? {} : { providerName: group.name }),
              })),
            ),
          );
        })
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }, []);

    // 识别实现列表：与音色列表同构的一次性拉取，失败留空即可。
    useEffect(() => {
      let alive = true;
      void fetch(ROUTE_PATH + '/voice/hear-providers')
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { providers?: { id: string; name: string }[] } | null) => {
          if (!alive || !body || !Array.isArray(body.providers)) return;
          setSpeechProviders(body.providers);
        })
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }, []);

    // 记忆实现列表：同样一次性拉取，选项来自宿主注册表，不在前端硬编码 id。
    useEffect(() => {
      let alive = true;
      void fetch(ROUTE_PATH + '/memory/providers')
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { providers?: { id: string; name: string }[] } | null) => {
          if (!alive || !body || !Array.isArray(body.providers)) return;
          setMemoryProviders(body.providers);
        })
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }, []);

    // 余额服务商列表：与记忆实现同构的一次性拉取，选项来自宿主注册表，不在前端硬编码 id。
    useEffect(() => {
      let alive = true;
      void fetch(ROUTE_PATH + '/balance/providers')
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { providers?: { id: string; name: string }[] } | null) => {
          if (!alive || !body || !Array.isArray(body.providers)) return;
          setBalanceProviders(body.providers);
        })
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }, []);

    // 系统通知总开关：与其余全局开关同构，切换只改本地状态、随「保存」整包写入。
    // 不做即时写入：PUT /config 会重启桌面 Helper，全部桌面宠物窗口重建（拖拽落点清空、宠物跳回角落）。
    // 引擎重读放在保存成功后（persist 里调 reloadNotifications），保存后即时生效、无需刷新。
    const [notifyEnabled, setNotifyEnabled] = useState(true);
    // 前台聚焦时也提醒：默认关（维持「不打扰」），与通知开关相邻，随「保存」整包写入。
    const [notifyWhenFocused, setNotifyWhenFocused] = useState(false);
    // 点击音效开关：同通知开关，随「保存」整包写入；初值 true 是内置默认，加载效应会用成品值覆盖。
    const [clickSound, setClickSound] = useState(true);
    // 悬浮显示名字（全局）：缺键按显示处理，随「保存」整包写入；初值 true 是内置默认。
    const [nameTooltip, setNameTooltip] = useState(true);
    // 自动化任务静默（全局）：定时任务投递开启的轮次不写状态、不弹通知；手动轮不受影响。
    const [automationSilent, setAutomationSilent] = useState(false);
    // 一级右键菜单的选显与顺序（条目级）：空数组 = 默认，随「保存」整包写入。
    const [menu, setMenu] = useState<readonly string[]>([]);
    // 表情包配图开关（全局）：切换只改本地状态，随「保存」一起提交。
    const [whisperImage, setWhisperImage] = useState(false);
    const [chatImage, setChatImage] = useState(false);
    // 对话动作联动开关（全局）：同上，随「保存」一起提交；初值仅占位，加载成功后由成品值覆盖。
    const [chatAnimation, setChatAnimation] = useState(true);
    // 抛掷锁定开关（全局）：切换只改本地状态，随「保存」一起提交。
    const [confineScreen, setConfineScreen] = useState(false);
    // 系统托盘开关（全局）：随「保存」一起提交；宿主半侧据此决定建不建托盘、没桌面宠物时还值不值得常驻 Helper。
    const [trayEnabled, setTrayEnabled] = useState(true);
    // 语音播报开关与音色（全局默认）：随「保存」整包写入；音色初值留空，加载后由成品值覆盖。
    const [voiceEnabled, setVoiceEnabled] = useState(false);
    // 不在前端写默认音色：空串表示「还没拿到成品值」，保存时这一项不提交，免得用本地猜的 id 覆盖配置
    const [voiceName, setVoiceName] = useState('');
    // 播放音量（全局系数 0–1）：初值 1 是内置默认（最大音量），加载后由成品值覆盖。
    const [voiceVolume, setVoiceVolume] = useState(1);
    // 另外三类语音开关（周期碎碎念 / 待办提醒 / 工作状态播报）：与语音播报平级，初值 false 是内置默认。
    const [voiceWhisperEnabled, setVoiceWhisperEnabled] = useState(false);
    const [voiceTodoEnabled, setVoiceTodoEnabled] = useState(false);
    const [voiceNotifyEnabled, setVoiceNotifyEnabled] = useState(false);
    // 可选音色：来自宿主 /voice/voices，拉不到就留空——下拉只显示当前值，绝不硬编码音色 id。
    const [voiceOptions, setVoiceOptions] = useState<VoiceOption[]>([]);
    // 语音识别实现：请求没带 provider 时用它；空串表示「还没拿到成品值」，保存时该项不提交。
    const [speechProvider, setSpeechProvider] = useState('');
    // 可选识别实现：来自宿主 /voice/hear-providers，拉不到就留空（下拉只显示当前值）。
    const [speechProviders, setSpeechProviders] = useState<{ id: string; name: string }[]>([]);
    // 长期记忆段（全局默认）：provider 为空 = 还没拿到成品值，保存时整段不提交。
    const [memory, setMemory] = useState<MemoryConfig>({
      provider: '',
      powercontext: { endpoint: '', token: '', optimizeQuery: false },
    });
    // 可选记忆实现：来自宿主 /memory/providers，拉不到就留空。
    const [memoryProviders, setMemoryProviders] = useState<{ id: string; name: string }[]>([]);
    // 余额服务商（全局，只读 main）：空串 = 跟随当前对话服务商，是有效值，所以总是提交。
    const [balanceProvider, setBalanceProvider] = useState('');
    // 可选余额服务商：来自宿主 /balance/providers，拉不到就只剩「跟随」一项。
    const [balanceProviders, setBalanceProviders] = useState<{ id: string; name: string }[]>([]);
    // 天气城市覆盖（全局，只读 main）：空串是有效值 = 跟随 IP 自动定位，所以初值就是空串。
    const [environmentCity, setEnvironmentCity] = useState('');
    // 物理参数（全局）：只改本地状态，随「保存」整包写入；初值仅占位，成品加载成功后才允许编辑与保存。
    const [physics, setPhysics] = useState<PhysicsParams>({ ...DEFAULT_PHYSICS });
    // 字体（全局默认）：与 physics 同一套语义；初值仅占位，成品加载成功后才允许编辑与保存。
    const [font, setFont] = useState<FontConfig>({ ...DEFAULT_FONT });
    // 动作频率权重（main 条目）：三项合计 ≤ 100，随机动作是余量；随「保存」整包写入。
    const [weights, setWeights] = useState<Weights>({ ...DEFAULT_WEIGHTS });
    // AI 模型（条目级）：碎碎念 / 对话各自的服务商与模型，两者都留空 = 跟随当前对话；随「保存」整包写入。
    const [whisperModel, setWhisperModel] = useState<ModelSelection>({ provider: '', model: '' });
    const [chatModel, setChatModel] = useState<ModelSelection>({ provider: '', model: '' });
    // 对话历史条数（全局默认）：初值 10 是内置默认，加载效应会用成品 main.chatMemoryRounds 覆盖。
    const [chatMemory, setChatMemory] = useState(10);
    // 对话配图张数上限（全局默认）：初值 20 是内置默认，加载后由成品值覆盖。
    const [chatImageLimit, setChatImageLimit] = useState(20);
    // 笔记面板缩放倍率（全局默认）：1 = 标准；初值是内置默认，加载后由成品值覆盖。
    const [notePanelScale, setNotePanelScale] = useState(1);
    // 头像预览的破缓存版本号：上传成功后换一个，预览才会重新取图（同一 URL 会被浏览器记住）。
    const [avatarVersion, setAvatarVersion] = useState(Date.now());
    // 头像上传中：按钮禁用并换文案，与「保存」的 busy 分开——上传不写配置。
    const [avatarBusy, setAvatarBusy] = useState(false);

    // 首次读取与恢复默认必须更新同一组控件，避免下一次保存回写过期值。
    const applyConfig = useCallback(
      (merged: MergedConfig) => {
        // 条目列表与全局字段各取一份：前者给标签条与保存时的写回计划，后者给全局卡片。
        const entries = readConfigEntries(merged);
        const patch = readMainConfig(merged);
        if (entries === null || patch === null) throw new Error('Invalid config response');
        replace(entries);
        if (patch.notificationsEnabled !== undefined) setNotifyEnabled(patch.notificationsEnabled);
        if (patch.notifyWhenFocused !== undefined) setNotifyWhenFocused(patch.notifyWhenFocused);
        if (patch.clickSoundEnabled !== undefined) setClickSound(patch.clickSoundEnabled);
        if (patch.nameTooltipEnabled !== undefined) setNameTooltip(patch.nameTooltipEnabled);
        if (patch.automationSilent !== undefined) setAutomationSilent(patch.automationSilent);
        if (patch.menu !== undefined) setMenu(patch.menu);
        if (patch.whisperImageEnabled !== undefined) setWhisperImage(patch.whisperImageEnabled);
        if (patch.chatImageEnabled !== undefined) setChatImage(patch.chatImageEnabled);
        if (patch.chatAnimationEnabled !== undefined) setChatAnimation(patch.chatAnimationEnabled);
        if (patch.confineToScreen !== undefined) setConfineScreen(patch.confineToScreen);
        if (patch.trayEnabled !== undefined) setTrayEnabled(patch.trayEnabled);
        if (patch.voiceEnabled !== undefined) setVoiceEnabled(patch.voiceEnabled);
        if (patch.voiceName !== undefined) setVoiceName(patch.voiceName);
        if (patch.voiceVolume !== undefined) setVoiceVolume(patch.voiceVolume);
        if (patch.voiceWhisperEnabled !== undefined) setVoiceWhisperEnabled(patch.voiceWhisperEnabled);
        if (patch.voiceTodoEnabled !== undefined) setVoiceTodoEnabled(patch.voiceTodoEnabled);
        if (patch.voiceNotifyEnabled !== undefined) setVoiceNotifyEnabled(patch.voiceNotifyEnabled);
        if (patch.speechProvider !== undefined) setSpeechProvider(patch.speechProvider);
        if (patch.balanceProvider !== undefined) setBalanceProvider(patch.balanceProvider);
        if (patch.memory !== undefined) setMemory(patch.memory);
        if (patch.environmentCity !== undefined) setEnvironmentCity(patch.environmentCity);
        if (patch.physics !== undefined) setPhysics(patch.physics);
        if (patch.font !== undefined) setFont(patch.font);
        if (patch.animationWeights !== undefined) setWeights(patch.animationWeights);
        if (patch.whisperModel !== undefined) setWhisperModel(patch.whisperModel);
        if (patch.chatModel !== undefined) setChatModel(patch.chatModel);
        if (patch.chatMemoryRounds !== undefined) setChatMemory(patch.chatMemoryRounds);
        if (patch.chatImageLimit !== undefined) setChatImageLimit(patch.chatImageLimit);
        if (patch.notePanelScale !== undefined) setNotePanelScale(patch.notePanelScale);
      },
      [replace],
    );

    // 配置没就绪（加载中 / 失败）时整页只读，避免在占位值上编辑再保存回去。
    const { loadState, retry } = useConfigLoad(rt, applyConfig);
    const busy = saving || loadState !== 'ready';

    // 切换系统通知：只改本地状态（开启时顺带借这次用户手势申请权限），配置在点「保存」时整包写入。
    const toggleNotify = async (v: boolean) => {
      setNotifyEnabled(v);
      // 开启时借用户手势申请系统通知权限（无手势的自动申请可能被浏览器静默压制）。
      if (v) await requestNotificationPermission();
    };

    // 「测试弹窗」：先拿权限再发一条测试通知，理由与引导就地显示。
    const testNotification = () => void runNotificationTest({ t, report: setPermMsg });

    // 当前选中的宠物对象（表单数据源）；selId 由 add/remove/sync 同步维护，列表非空时恒有效
    const cur = pets.find((p) => p.id === selId) ?? null;
    // 头像只能属于 pet pack：main（含没有 assetRoot 的实例）用插件默认 logo，不给上传入口。
    const avatarEditable = cur !== null && cur.assetRoot !== undefined && cur.assetRoot !== 'main';

    /** 上传当前宠物的头像：直接落盘、不经过「保存」——头像不是配置字段，改完不必再点保存。
     *  归属看素材根（文件宠物是目录前缀，同一素材根的多只实例共用一张）。 */
    const uploadAvatar = (file: File): void => {
      if (cur === null) return;
      const assetRoot = cur.assetRoot ?? '';
      setAvatarBusy(true);
      void (async () => {
        try {
          const result = await uploadPetAvatar(assetRoot, file);
          if (!result.ok) {
            setMsg({ kind: 'err', text: result.message });
            return;
          }
          // 换版本号让预览立刻重取，否则浏览器还拿缓存里的旧图。
          setAvatarVersion(Date.now());
          setMsg({ kind: 'ok', text: t('avatarUploaded') });
        } catch (error) {
          setMsg({ kind: 'err', text: error instanceof Error ? error.message : String(error) });
        } finally {
          setAvatarBusy(false);
        }
      })();
    };

    // 文件宠物条目数：只用于标题提示「另 n 只来自 pet/ 目录」。
    const packCount = kinds.filter((item) => item.kind === 'pack').length;

    // 全局开关的当前值：卡片各认自己那几项，键名与成品配置字段同名。
    const globalFlags: GlobalFlags = {
      notificationsEnabled: notifyEnabled,
      notifyWhenFocused,
      clickSoundEnabled: clickSound,
      nameTooltipEnabled: nameTooltip,
      automationSilent,
      confineToScreen: confineScreen,
      trayEnabled,
    };
    const chatFlags: ChatFlagValues = {
      whisperImageEnabled: whisperImage,
      chatImageEnabled: chatImage,
      chatAnimationEnabled: chatAnimation,
    };

    // 通知开关要借用户手势申请权限，其余七个是纯 setState；统一成「键名 → setter」的查表，避免长 switch。
    // 两束开关共用这张表：键名到 setter 的映射只写一遍，卡片只管回传键名。
    const flagSetters: Record<GlobalFlagKey | ChatFlagKey, (value: boolean) => void> = {
      notificationsEnabled: (value) => void toggleNotify(value),
      notifyWhenFocused: setNotifyWhenFocused,
      clickSoundEnabled: setClickSound,
      nameTooltipEnabled: setNameTooltip,
      automationSilent: setAutomationSilent,
      confineToScreen: setConfineScreen,
      trayEnabled: setTrayEnabled,
      whisperImageEnabled: setWhisperImage,
      chatImageEnabled: setChatImage,
      chatAnimationEnabled: setChatAnimation,
    };
    const setGlobalFlag = (key: GlobalFlagKey, value: boolean): void => flagSetters[key](value);
    const setChatFlag = (key: ChatFlagKey, value: boolean): void => flagSetters[key](value);

    /** 局部补丁写入：字体与物理参数都是「整段对象 + 改几个字段」。 */
    const patchFont = (patch: Partial<FontConfig>): void => setFont((current) => ({ ...current, ...patch }));
    const patchPhysics = (patch: Partial<PhysicsParams>): void => setPhysics((current) => ({ ...current, ...patch }));

    /** 记忆段的两个子对象（实现选择 + PowerContext 参数）共用一份状态，按字段打补丁。 */
    const patchMemory = (patch: Partial<MemoryConfig>): void => setMemory((current) => ({ ...current, ...patch }));
    /** PowerContext 的子键补丁：只换 powercontext 那一层，provider 不动。 */
    const patchPowerContext = (patch: Partial<MemoryConfig['powercontext']>): void =>
      setMemory((current) => ({ ...current, powercontext: { ...current.powercontext, ...patch } }));

    /** 两个模型字段各有一份状态，卡片只回传键名。 */
    const setModel = (key: ModelFieldKey, value: ModelSelection): void => {
      if (key === 'whisperModel') setWhisperModel(value);
      else setChatModel(value);
    };

    // 写路径在 settings/write-flow.ts：保存、请求同步与「确认」派发都走同一条校验与落盘。
    // 传的是回调而不是值——save 每次渲染重建，捕获状态会拿旧值存盘。
    const write = createWriteFlow({
      fields: () => ({
        // PUT /config 只写用户主配置：只能提交 main 层实例，pack 实例走 POST /pet-config。
        pets: mainPets,
        notificationsEnabled: notifyEnabled,
        notifyWhenFocused,
        clickSoundEnabled: clickSound,
        nameTooltipEnabled: nameTooltip,
        automationSilent,
        menu,
        whisperImageEnabled: whisperImage,
        chatImageEnabled: chatImage,
        chatAnimationEnabled: chatAnimation,
        confineToScreen: confineScreen,
        trayEnabled,
        voiceEnabled,
        // 空串 = 还没加载到成品值：不提交，免得用一个本地猜的音色覆盖配置
        ...(voiceName === '' ? {} : { voiceName }),
        voiceVolume,
        voiceWhisperEnabled,
        voiceTodoEnabled,
        voiceNotifyEnabled,
        // 空串 = 还没加载到成品值：不提交，免得用一个本地猜的识别实现覆盖配置
        ...(speechProvider === '' ? {} : { speechProvider }),
        // 余额服务商与上面两项不同：空串是有效值（= 跟随当前对话服务商），必须照常提交
        balanceProvider,
        // 记忆实现与参数整段提交；provider 或地址为空 = 还没加载到成品值，不提交，免得覆盖配置
        ...(memory.provider === '' || memory.powercontext.endpoint === '' ? {} : { memory }),
        // 城市覆盖与上面两项不同：空串是有效值（= 恢复自动定位），必须照常提交
        environmentCity,
        physics,
        whisperModel,
        chatModel,
        chatMemoryRounds: chatMemory,
        chatImageLimit,
        notePanelScale,
        font,
        animationWeights: weights,
      }),
      busy: () => busy,
      setBusy,
      setMsg: reportMsg,
      setDialog,
      dialog: () => dialog,
      applyConfig,
      packWrites,
      userFile: () => paths?.user ?? '',
      t,
      onRemove: () => {
        // 确认删除只改本地列表，还要再点保存才写盘。
        markDirty();
        remove();
      },
    });

    // 每张卡的「恢复默认」共用一条路径：卡片只发默认值，先弹确认，确认后才填表并立即保存一次。
    // 补丁暂存在这里，弹窗只负责问与答。
    const pendingReset = useRef<(() => void) | null>(null);

    const resetCard = (apply: () => void, override: Partial<SaveFields>): void => {
      pendingReset.current = () => {
        apply();
        // 恢复默认会立刻保存；先置未保存，写盘失败时提示与状态才不会自相矛盾。
        markDirty();
        // setState 还没生效，新值只能靠 override 带进保存，否则写回磁盘的是旧值
        void write.save({ override });
      };
      setDialog({ kind: 'reset' });
    };

    // 弹窗确认的派发：恢复默认在本页执行（它知道改哪几个字段）；其余场景交给写流程。
    const confirmDialog = (): void => {
      if (dialog?.kind !== 'reset') {
        write.confirmDialog();
        return;
      }
      const apply = pendingReset.current;
      pendingReset.current = null;
      setDialog(null);
      apply?.();
    };

    // 全局开关卡：七个开关与配置字段同名。
    const resetGlobal = (next: GlobalFlags): void => {
      resetCard(() => {
        setNotifyEnabled(next.notificationsEnabled);
        setNotifyWhenFocused(next.notifyWhenFocused);
        setClickSound(next.clickSoundEnabled);
        setNameTooltip(next.nameTooltipEnabled);
        setAutomationSilent(next.automationSilent);
        setConfineScreen(next.confineToScreen);
        setTrayEnabled(next.trayEnabled);
      }, next);
    };

    // 语音播报卡：卡里的字段名与配置字段不同名，逐项摊开。
    const resetVoice = (next: VoiceCardDefaults): void => {
      resetCard(
        () => {
          setVoiceEnabled(next.enabled);
          setVoiceName(next.voiceName);
          setVoiceVolume(next.volume);
          setVoiceWhisperEnabled(next.whisperEnabled);
          setVoiceTodoEnabled(next.todoEnabled);
          setVoiceNotifyEnabled(next.notifyEnabled);
          setSpeechProvider(next.speechProvider);
        },
        {
          voiceEnabled: next.enabled,
          voiceName: next.voiceName,
          voiceVolume: next.volume,
          voiceWhisperEnabled: next.whisperEnabled,
          voiceTodoEnabled: next.todoEnabled,
          voiceNotifyEnabled: next.notifyEnabled,
          speechProvider: next.speechProvider,
        },
      );
    };

    // 外观与字体卡
    const resetFont = (next: FontConfig): void => resetCard(() => setFont(next), { font: next });

    // 对话与模型卡：两个模型、两个上限与三个对话开关
    const resetModel = (next: ModelCardDefaults): void => {
      resetCard(
        () => {
          setWhisperModel(next.whisperModel);
          setChatModel(next.chatModel);
          setChatMemory(next.chatMemory);
          setChatImageLimit(next.chatImageLimit);
          for (const key of Object.keys(next.flags) as ChatFlagKey[]) flagSetters[key](next.flags[key]);
        },
        {
          whisperModel: next.whisperModel,
          chatModel: next.chatModel,
          chatMemoryRounds: next.chatMemory,
          chatImageLimit: next.chatImageLimit,
          ...next.flags,
        },
      );
    };

    // 长期记忆卡
    const resetMemory = (next: MemoryConfig): void => resetCard(() => setMemory(next), { memory: next });

    // 物理卡与移动端效果卡共用 physics 段：各自只带自己那几个键，合进当前值再保存。
    const resetPhysics = (patch: Partial<PhysicsParams>): void => {
      const next = { ...physics, ...patch };
      resetCard(() => setPhysics(next), { physics: next });
    };

    // 动作频率卡
    const resetWeights = (next: Weights): void => resetCard(() => setWeights(next), { animationWeights: next });

    // 环境与定位卡：空串 = 跟随 IP 自动定位
    const resetEnvironment = (next: string): void =>
      resetCard(() => setEnvironmentCity(next), { environmentCity: next });

    // 快捷键必须用最新的 save：save 每次渲染都重建（闭包捕获 pets / physics 等状态），
    // 直接塞进 useEffect([]) 会拿旧状态存盘；这里每次渲染转发一次。
    const saveRef = useRef<() => void>(() => {});
    useEffect(() => {
      saveRef.current = () => void write.save();
    });

    // Ctrl+S / Cmd+S 保存：页面很长，改完不必滚到底部找按钮。
    // 只在本设置页可见时接管，且只在真要保存时 preventDefault，否则会拦掉浏览器的「保存网页」。
    useEffect(() => {
      const onKey = (e: KeyboardEvent): void => {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
        if (e.key.toLowerCase() !== 's') return;
        const root = rootRef.current;
        if (!root || !root.isConnected || root.getClientRects().length === 0) return;
        e.preventDefault();
        saveRef.current();
      };
      document.addEventListener('keydown', onKey);
      return () => document.removeEventListener('keydown', onKey);
    }, []);

    // 各卡的默认值切片：整份默认值没取到时为 null（按钮禁用）；某个字段缺了就回落到当前值，
    // 免得因为内置配置少写一个键就把整张卡的恢复按钮废掉。
    const defaultsGlobal: GlobalFlags | null =
      defaults === null
        ? null
        : {
            notificationsEnabled: defaults.notificationsEnabled ?? globalFlags.notificationsEnabled,
            notifyWhenFocused: defaults.notifyWhenFocused ?? globalFlags.notifyWhenFocused,
            clickSoundEnabled: defaults.clickSoundEnabled ?? globalFlags.clickSoundEnabled,
            nameTooltipEnabled: defaults.nameTooltipEnabled ?? globalFlags.nameTooltipEnabled,
            automationSilent: defaults.automationSilent ?? globalFlags.automationSilent,
            confineToScreen: defaults.confineToScreen ?? globalFlags.confineToScreen,
            trayEnabled: defaults.trayEnabled ?? globalFlags.trayEnabled,
          };
    const defaultsVoice: VoiceCardDefaults | null =
      defaults === null
        ? null
        : {
            enabled: defaults.voiceEnabled ?? voiceEnabled,
            voiceName: defaults.voiceName ?? voiceName,
            volume: defaults.voiceVolume ?? voiceVolume,
            whisperEnabled: defaults.voiceWhisperEnabled ?? voiceWhisperEnabled,
            todoEnabled: defaults.voiceTodoEnabled ?? voiceTodoEnabled,
            notifyEnabled: defaults.voiceNotifyEnabled ?? voiceNotifyEnabled,
            speechProvider: defaults.speechProvider ?? speechProvider,
          };
    const defaultsModel: ModelCardDefaults | null =
      defaults === null
        ? null
        : {
            whisperModel: defaults.whisperModel ?? whisperModel,
            chatModel: defaults.chatModel ?? chatModel,
            chatMemory: defaults.chatMemoryRounds ?? chatMemory,
            chatImageLimit: defaults.chatImageLimit ?? chatImageLimit,
            flags: {
              whisperImageEnabled: defaults.whisperImageEnabled ?? chatFlags.whisperImageEnabled,
              chatImageEnabled: defaults.chatImageEnabled ?? chatFlags.chatImageEnabled,
              chatAnimationEnabled: defaults.chatAnimationEnabled ?? chatFlags.chatAnimationEnabled,
            },
          };

    // 六个设置板块：id / 名称 / 顺序是两套设置页共用的信息架构，导航、面板与独立模式 chrome 都照这份表。
    // 面板全部挂载、hidden 切换：切换时卸载会丢下拉浮层与折叠态，也会让未访问的卡片重复拉数据。
    const sections = [
      {
        id: 'pet',
        title: t('section.pet'),
        children: [
          h(KindTabs, { key: 'kinds', kinds, kind, busy, onSelect: selectKind }),
          h(PetTabs, {
            key: 'pets',
            pets: visiblePets,
            selId,
            busy,
            onSelect: select,
            onAdd: () => {
              markDirty();
              add();
            },
          }),
          h(PetCard, {
            key: 'pet',
            pet: cur,
            busy,
            msg,
            entryPrompt,
            // 预览与聊天面板同一个地址：内置回默认 logo，所以无需区分「有没有头像」。
            avatarSrc: avatarUrl(cur?.assetRoot ?? '', avatarVersion),
            avatarBusy,
            // 内置条目没有这个能力：不传 onAvatar，卡片就只渲染预览。
            ...(avatarEditable ? { onAvatar: uploadAvatar } : {}),
            onChange: dirtying(update),
            onSave: () => void write.save(),
            onRemove: requestRemove,
          }),
        ],
      },
      {
        id: 'look',
        title: t('section.look'),
        children: [
          h(FontCard, {
            key: 'font',
            busy,
            font,
            onChange: dirtying(patchFont),
            defaults: defaults?.font ?? null,
            onReset: resetFont,
            // 笔记面板缩放与字体同属「外观与字号」：数值本身不落 font 段，单独走顶层的 notePanelScale。
            notePanelScale,
            onNotePanelScaleChange: dirtying(setNotePanelScale),
          }),
          h(EnvironmentCard, {
            key: 'environment',
            busy,
            city: environmentCity,
            onChange: dirtying(setEnvironmentCity),
            defaults: defaults?.environmentCity ?? null,
            onReset: resetEnvironment,
          }),
        ],
      },
      {
        id: 'motion',
        title: t('section.motion'),
        children: [
          h(PhysicsCard, {
            key: 'physics',
            busy,
            physics,
            defaults: defaults?.physics ?? null,
            onReset: resetPhysics,
            onChange: dirtying(patchPhysics),
          }),
          h(MotionCard, {
            key: 'motion',
            busy,
            weights,
            onChange: dirtying(setWeights),
            defaults: defaults?.animationWeights ?? null,
            onReset: resetWeights,
          }),
          h(MobileCard, {
            key: 'mobile',
            busy,
            physics,
            onChange: dirtying(patchPhysics),
            defaults: defaults?.physics ?? null,
            onReset: resetPhysics,
          }),
        ],
      },
      {
        id: 'talk',
        title: t('section.talk'),
        children: [
          h(VoiceCard, {
            key: 'voice',
            busy,
            enabled: voiceEnabled,
            voiceName,
            volume: voiceVolume,
            voices: voiceOptions,
            whisperEnabled: voiceWhisperEnabled,
            todoEnabled: voiceTodoEnabled,
            notifyEnabled: voiceNotifyEnabled,
            speechProvider,
            speechProviders,
            onSpeechProviderChange: dirtying(setSpeechProvider),
            onToggle: dirtying(setVoiceEnabled),
            onVoiceChange: dirtying(setVoiceName),
            onVolumeChange: dirtying(setVoiceVolume),
            onWhisperToggle: dirtying(setVoiceWhisperEnabled),
            onTodoToggle: dirtying(setVoiceTodoEnabled),
            onNotifyToggle: dirtying(setVoiceNotifyEnabled),
            defaults: defaultsVoice,
            onReset: resetVoice,
          }),
          h(ModelCard, {
            key: 'model',
            busy,
            catalog,
            failed: catalogFailed,
            whisperModel,
            chatModel,
            onModelChange: dirtying(setModel),
            chatMemory,
            chatImageLimit,
            onChatMemoryChange: dirtying(setChatMemory),
            onChatImageLimitChange: dirtying(setChatImageLimit),
            values: chatFlags,
            onFlagChange: dirtying(setChatFlag),
            defaults: defaultsModel,
            onReset: resetModel,
          }),
          h(MemoryCard, {
            key: 'memory',
            busy,
            provider: memory.provider,
            providers: memoryProviders,
            onProviderChange: dirtying((provider: string) => patchMemory({ provider })),
            powercontext: memory.powercontext,
            onPowerContextChange: dirtying(patchPowerContext),
            defaults: defaults?.memory ?? null,
            onReset: resetMemory,
          }),
          h(BalanceCard, {
            key: 'balance',
            busy,
            provider: balanceProvider,
            providers: balanceProviders,
            onProviderChange: dirtying(setBalanceProvider),
          }),
        ],
      },
      {
        id: 'system',
        title: t('section.system'),
        children: [
          h(GlobalCard, {
            key: 'global',
            busy,
            values: globalFlags,
            onChange: dirtying(setGlobalFlag),
            defaults: defaultsGlobal,
            onReset: resetGlobal,
          }),
          h(MenuCard, { key: 'menu', busy, value: menu, onChange: dirtying(setMenu) }),
          // 快捷键是只读参考卡：改不改都不用点保存。
          h(ShortcutsCard, { key: 'shortcuts' }),
        ],
      },
      {
        id: 'advanced',
        title: t('section.advanced'),
        // 落盘位置两张卡都靠 meta，读不到就整块不出现。
        children: [
          paths ? h(ConfigMetaCard, { key: 'meta', paths }) : null,
          paths ? h(StorageCard, { key: 'storage', paths }) : null,
        ],
      },
    ];

    // 键盘导航：↑↓←→ 循环、Home / End 到首末，移动焦点同时切换板块（Enter / Space 由按钮原生点击再兜一次）。
    // tabIndex 只留在选中项上，Tab 键进出导航栏各只停一次；切换后焦点仍在 tab 上，不落进面板。
    const onSectionKey = (event: ReactKeyboardEvent<HTMLButtonElement>, id: string): void => {
      const index = sections.findIndex((section) => section.id === id);
      if (index < 0) return;
      const last = sections.length - 1;
      let next = -1;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
      else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = last;
      if (next < 0) return;
      event.preventDefault();
      const target = sections[next];
      switchTab(target.id);
      // 焦点跟着走；滚动交给上面的复位统一负责，不让 focus 自己再滚一次。
      document.getElementById('dsh-pet-tab-' + target.id)?.focus({ preventScroll: true });
    };

    // 导航图标：描边属性挂在 svg 根上、由子元素继承；路径全部经 h() 造节点，
    // 不用 dangerouslySetInnerHTML / innerHTML，React 仍按正常方式 diff。
    const sectionGlyph = (id: string) =>
      h('svg', {
        key: 'icon',
        className: 'dsh-pet-cfg__navIcon',
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
        children: NAV_GLYPHS[id].map((node, index) => h(node.tag, { key: index, ...node.attrs })),
      });

    return h('section', {
      ref: rootRef,
      className: 'dsh-pet-cfg',
      style: { maxWidth: '880px' },
      children: [
        h('div', {
          key: 'layout',
          className: 'dsh-pet-cfg__layout',
          children: [
            // 左栏：拟态玻璃圆角导航。不画整条分隔线，靠 20px 空隙、栏的 1px 亮边与外侧柔和投影分组。
            h('aside', {
              key: 'rail',
              className: 'dsh-pet-cfg__rail',
              children: [
                h('nav', {
                  key: 'nav',
                  'aria-label': t('sectionAria'),
                  children: [
                    h('div', {
                      key: 'list',
                      className: 'dsh-pet-cfg__nav',
                      role: 'tablist',
                      'aria-orientation': 'vertical',
                      children: sections.map((section) =>
                        h('button', {
                          key: section.id,
                          type: 'button',
                          role: 'tab',
                          id: 'dsh-pet-tab-' + section.id,
                          className: 'dsh-pet-cfg__navItem',
                          'aria-selected': section.id === tab,
                          'aria-controls': 'dsh-pet-panel-' + section.id,
                          tabIndex: section.id === tab ? 0 : -1,
                          // 长标题会在 176px 栏里截断，title 兜底给完整名称。
                          title: section.title,
                          onClick: () => switchTab(section.id),
                          onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => onSectionKey(event, section.id),
                          children: [
                            // 图标与独立模式同一套 16×16 线性路径；尺寸由 .dsh-pet-cfg__navIcon 固定，间距不变。
                            sectionGlyph(section.id),
                            h('span', { key: 'label', className: 'dsh-pet-cfg__navLabel', children: section.title }),
                          ],
                        }),
                      ),
                    }),
                  ],
                }),
              ],
            }),
            h('div', {
              key: 'main',
              className: 'dsh-pet-cfg__main',
              children: [
                // 标题：intro 与「额外宠物」说明都收进问号。
                h('h2', {
                  key: 'title',
                  className: 'dsh-pet-cfg__title',
                  children: [
                    t('nav'),
                    q(
                      packCount > 0
                        ? t('intro') + '\n' + t('extraPetsHint').replace('{n}', String(packCount))
                        : t('intro'),
                    ),
                  ],
                }),
                h(LoadStatus, { key: 'status', loadState, onRetry: retry }),
                sections.map((section) =>
                  h('div', {
                    key: section.id,
                    className: 'dsh-pet-cfg__panel',
                    role: 'tabpanel',
                    id: 'dsh-pet-panel-' + section.id,
                    'aria-labelledby': 'dsh-pet-tab-' + section.id,
                    hidden: section.id !== tab,
                    children: section.children,
                  }),
                ),
                // 常驻底部操作条：保存 / 同步 / 测试通知。宿主滚动容器不成立时 sticky 自然退化为流内一条。
                h('div', {
                  key: 'actions',
                  className: 'dsh-pet-cfg__actionBar',
                  children: [
                    h(Actions, {
                      key: 'actions',
                      busy,
                      msg,
                      permMsg,
                      dirty,
                      onSave: () => void write.save(),
                      onSync: write.requestSync,
                      onTestNotification: testNotification,
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
        // 弹窗留在 section 末尾：放进面板会被面板的 hidden 一起带走。
        dialog
          ? h(SettingsDialog, {
              key: 'dialog',
              dialog,
              selId,
              onDismiss: () => setDialog(null),
              onConfirm: confirmDialog,
            })
          : null,
      ],
    });
  };
}
