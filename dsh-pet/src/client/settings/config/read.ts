/**
 * 成品配置的读取：把宿主 `GET /config` 的聚合响应解析成「表单补丁」与「条目实例列表」。
 * 只认成品里合法性说得清的字段：缺字段或类型不对就跳过，让表单保留自己手里的值，不拿坏数据覆盖。
 * 与写方向（`http.ts`）分开：这里纯解析，不发请求、不碰状态。
 * @module dsh-pet/src/client/settings/config/read
 */
import { DEFAULT_FONT } from '../../../shared/fonts.ts';
import type { MemoryConfig, PowerContextConfig } from '../../../shared/memory.ts';
import { DEFAULT_PHYSICS } from '../../../shared/physics.ts';
import type { FontConfig, ModelSelection, Pet, PhysicsParams, Weights } from '../../../shared/types.ts';
import { parseWeights } from '../../../shared/weights.ts';

/** 宿主返回的成品聚合：`main` 是大配置条目，其余键是文件定义的其他宠物条目。 */
export type MergedConfig = Record<string, Record<string, unknown>>;

/** 表单要吃的补丁；字段缺省表示「这次响应里没有可信值」。 */
export interface MainConfigPatch {
  /** main 条目的宠物列表（已深拷贝位置，可直接进编辑列表）。 */
  pets?: Pet[];
  /** 条目级人设正文，作为实例人设「留空时跟随什么」的预览。 */
  entryPrompt?: string;
  notificationsEnabled?: boolean;
  /** 前台聚焦时也提醒；缺省表示这次响应里没有可信值。 */
  notifyWhenFocused?: boolean;
  clickSoundEnabled?: boolean;
  /** 点击音效音量（0–1）；缺省表示这次响应里没有可信值。 */
  clickSoundVolume?: number;
  /** 点击音效文件名；缺省表示这次响应里没有可信值。 */
  clickSoundName?: string;
  /** 悬浮显示名字；缺省表示这次响应里没有可信值。 */
  nameTooltipEnabled?: boolean;
  /** 自动化任务静默；缺省表示这次响应里没有可信值。 */
  automationSilent?: boolean;
  /** 一级右键菜单的选显与顺序；缺省或空数组表示默认。 */
  menu?: readonly string[];
  whisperImageEnabled?: boolean;
  /** 碎碎念屏幕截图开关；缺省表示这次响应里没有可信值。 */
  whisperScreenshotEnabled?: boolean;
  chatImageEnabled?: boolean;
  /** 对话动作联动开关；缺省表示这次响应里没有可信值。 */
  chatAnimationEnabled?: boolean;
  confineToScreen?: boolean;
  /** 桌面宠物窗口置顶开关；缺省表示这次响应里没有可信值。 */
  alwaysOnTop?: boolean;
  /** 在任务栏显示桌宠窗口；缺省表示这次响应里没有可信值。 */
  showInTaskbar?: boolean;
  /** 笔记面板的整体缩放倍率（1 = 标准）；缺省表示这次响应里没有可信值。 */
  notePanelScale?: number;
  trayEnabled?: boolean;
  /** 手动播报开关：手动触发的碎碎念与对话回复；缺省表示这次响应里没有可信值。 */
  voiceEnabled?: boolean;
  /** 语音音色（`provider/音色` 限定 id；宿主只验形态，客户端原样展示）。 */
  voiceName?: string;
  /** 播放音量系数（0–1）；缺省表示这次响应里没有可信值。 */
  voiceVolume?: number;
  /** 周期碎碎念的语音开关；缺省表示这次响应里没有可信值。 */
  voiceWhisperEnabled?: boolean;
  /** 待办提醒的语音开关；缺省表示这次响应里没有可信值。 */
  voiceTodoEnabled?: boolean;
  /** 工作状态播报开关；缺省表示这次响应里没有可信值。 */
  voiceNotifyEnabled?: boolean;
  /** 语音识别实现 id；缺省表示这次响应里没有可信值。 */
  speechProvider?: string;
  /** 余额服务商 id；空串 = 跟随当前对话服务商，是有效值。缺省表示这次响应里没有可信值。 */
  balanceProvider?: string;
  /** 长期记忆段（实现 id + PowerContext 参数）；缺省表示这次响应里没有可信值。 */
  memory?: MemoryConfig;
  /** 天气城市覆盖；空串 = 跟随 IP 自动定位（与缺省不同，空串是可信值）。 */
  environmentCity?: string;
  /** 物理参数：成品已按「内置默认 ← 用户层」填满，缺子键再用内置默认兜底一次。 */
  physics?: PhysicsParams;
  /** 字体：同物理参数。 */
  font?: FontConfig;
  /** 动作频率权重（main 条目）：缺省表示这次响应里没有可信值。 */
  animationWeights?: Weights;
  whisperModel?: ModelSelection;
  chatModel?: ModelSelection;
  chatMemoryRounds?: number;
  chatImageLimit?: number;
}

/** 非负有限数才算合法；其余（`NaN`、负数、字符串）一律当作没写。 */
const nonNegative = (value: unknown): number | undefined => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

/** 一对模型选择：两项都是字符串才算写全，只写一半视为没写（宿主会按非法拒绝）。 */
const readModel = (value: unknown): ModelSelection | undefined => {
  const model = value as Partial<ModelSelection> | undefined;
  if (!model || typeof model.provider !== 'string' || typeof model.model !== 'string') return undefined;
  return { provider: model.provider, model: model.model };
};

/** 长期记忆段：provider 非空、powercontext 三项齐全才带出，否则视为没写（宿主会按非法拒绝）。 */
const readMemory = (value: unknown): MemoryConfig | undefined => {
  const memory = value as { provider?: unknown; powercontext?: unknown } | undefined;
  if (!memory || typeof memory.provider !== 'string' || memory.provider.trim() === '') return undefined;
  const conf = memory.powercontext as Partial<PowerContextConfig> | undefined;
  if (!conf || typeof conf.endpoint !== 'string' || typeof conf.token !== 'string') return undefined;
  if (conf.endpoint.trim() === '') return undefined;
  return {
    provider: memory.provider,
    powercontext: {
      endpoint: conf.endpoint,
      token: conf.token,
      optimizeQuery: conf.optimizeQuery === true,
    },
  };
};

/**
 * 从成品聚合里读出 main 条目的表单补丁。
 *
 * @param merged - `GET /config` 的响应体。
 * @returns 表单补丁；`main.pets` 缺失或不是数组时返回 `null`（响应本身坏了，调用方应报错）。
 */
export function readMainConfig(merged: MergedConfig): MainConfigPatch | null {
  const main = merged.main;
  if (!main || !Array.isArray(main.pets)) return null;
  const pets = main.pets as Pet[];
  const patch: MainConfigPatch = {
    // 位置深拷贝：编辑列表与容器手里的成品列表必须是两份数据。
    pets: pets.map((pet) => ({ ...pet, position: { ...pet.position } })),
  };
  if (typeof main.whisperPrompt === 'string') patch.entryPrompt = main.whisperPrompt;
  if (typeof main.notificationsEnabled === 'boolean') patch.notificationsEnabled = main.notificationsEnabled;
  if (typeof main.notifyWhenFocused === 'boolean') patch.notifyWhenFocused = main.notifyWhenFocused;
  if (typeof main.clickSoundEnabled === 'boolean') patch.clickSoundEnabled = main.clickSoundEnabled;
  if (typeof main.clickSoundName === 'string') patch.clickSoundName = main.clickSoundName;
  if (typeof main.clickSoundVolume === 'number') {
    const clickVolume = nonNegative(main.clickSoundVolume);
    if (clickVolume !== undefined && clickVolume <= 1) patch.clickSoundVolume = clickVolume;
  }
  if (typeof main.nameTooltipEnabled === 'boolean') patch.nameTooltipEnabled = main.nameTooltipEnabled;
  if (typeof main.automationSilent === 'boolean') patch.automationSilent = main.automationSilent;
  // 菜单只收字符串元素：写坏的项在设置页显示不出来，也就没法编辑，直接丢。
  if (Array.isArray(main.menu)) {
    patch.menu = main.menu.filter((item): item is string => typeof item === 'string');
  }
  if (typeof main.whisperImageEnabled === 'boolean') patch.whisperImageEnabled = main.whisperImageEnabled;
  if (typeof main.whisperScreenshotEnabled === 'boolean') {
    patch.whisperScreenshotEnabled = main.whisperScreenshotEnabled;
  }
  if (typeof main.chatImageEnabled === 'boolean') patch.chatImageEnabled = main.chatImageEnabled;
  if (typeof main.chatAnimationEnabled === 'boolean') patch.chatAnimationEnabled = main.chatAnimationEnabled;
  if (typeof main.confineToScreen === 'boolean') patch.confineToScreen = main.confineToScreen;
  if (typeof main.alwaysOnTop === 'boolean') patch.alwaysOnTop = main.alwaysOnTop;
  if (typeof main.showInTaskbar === 'boolean') patch.showInTaskbar = main.showInTaskbar;
  if (typeof main.trayEnabled === 'boolean') patch.trayEnabled = main.trayEnabled;
  if (typeof main.voiceEnabled === 'boolean') patch.voiceEnabled = main.voiceEnabled;
  if (typeof main.voiceName === 'string') patch.voiceName = main.voiceName;
  if (typeof main.voiceWhisperEnabled === 'boolean') patch.voiceWhisperEnabled = main.voiceWhisperEnabled;
  if (typeof main.voiceTodoEnabled === 'boolean') patch.voiceTodoEnabled = main.voiceTodoEnabled;
  if (typeof main.voiceNotifyEnabled === 'boolean') patch.voiceNotifyEnabled = main.voiceNotifyEnabled;
  if (typeof main.speechProvider === 'string') patch.speechProvider = main.speechProvider;
  if (typeof main.balanceProvider === 'string') patch.balanceProvider = main.balanceProvider;
  const memory = readMemory(main.memory);
  if (memory) patch.memory = memory;
  if (typeof main.environmentCity === 'string') patch.environmentCity = main.environmentCity;
  if (main.physics && typeof main.physics === 'object') {
    patch.physics = { ...DEFAULT_PHYSICS, ...(main.physics as PhysicsParams) };
  }
  if (main.font && typeof main.font === 'object') {
    patch.font = { ...DEFAULT_FONT, ...(main.font as FontConfig) };
  }
  const weights = parseWeights(main.animationWeights);
  if (weights) patch.animationWeights = weights;
  const whisperModel = readModel(main.whisperModel);
  if (whisperModel) patch.whisperModel = whisperModel;
  const chatModel = readModel(main.chatModel);
  if (chatModel) patch.chatModel = chatModel;
  const rounds = nonNegative(main.chatMemoryRounds);
  if (rounds !== undefined) patch.chatMemoryRounds = rounds;
  const limit = nonNegative(main.chatImageLimit);
  if (limit !== undefined) patch.chatImageLimit = limit;
  // 0 不是合法倍率（会被消费者夹到下限），所以这里要求正数；异常值只影响显示，不阻断加载。
  const scale = nonNegative(main.notePanelScale);
  if (scale !== undefined && scale > 0) patch.notePanelScale = scale;
  // 上界在宿主侧已经把关，这里补一次跨进程读回的判定：脏值只影响显示，不让它流到播放端
  const volume = nonNegative(main.voiceVolume);
  if (volume !== undefined && volume <= 1) patch.voiceVolume = volume;
  return patch;
}

/** 一个条目（种类）与它的全部实例；`key` 即素材根。 */
export interface ConfigEntry {
  /** 条目名：`main`，或 `pet/<前缀>-config.json(c)` 的前缀。 */
  readonly key: string;
  /** `main` 由设置页连同全局字段整包写；`pack` 单独写回自己的配置文件。 */
  readonly kind: 'main' | 'pack';
  /** 条目级人设正文：实例人设留空时跟随的就是它（pack 各自一份，不共用 main 的）。 */
  readonly entryPrompt?: string;
  /** 该条目的实例；位置已深拷贝，`assetRoot` 即条目名。 */
  readonly pets: Pet[];
}

/**
 * 从成品聚合里读出全部条目及其实例（`main` 在前，其余按文件名顺序）。
 *
 * 只带实例字段：条目级的动画池、人设等大对象不挂到每只宠物上——设置页的提交体会被整包
 * 序列化，挂上去等于把动画池复制 N 份。
 *
 * @param merged - `GET /config` 的响应体。
 * @returns 条目列表；`main.pets` 缺失或不是数组时返回 `null`（响应本身坏了，调用方应报错）。
 */
export function readConfigEntries(merged: MergedConfig): ConfigEntry[] | null {
  const main = merged.main;
  if (!main || !Array.isArray(main.pets)) return null;
  const out: ConfigEntry[] = [];
  for (const [key, conf] of Object.entries(merged)) {
    const pets = Array.isArray(conf?.pets) ? (conf.pets as Pet[]) : [];
    out.push({
      key,
      kind: key === 'main' ? 'main' : 'pack',
      ...(typeof conf?.whisperPrompt === 'string' ? { entryPrompt: conf.whisperPrompt } : {}),
      pets: pets.map((pet) => ({ ...pet, position: { ...pet.position }, assetRoot: key })),
    });
  }
  return out;
}
