/**
 * 设置页与宿主的 HTTP 契约：读配置、读元信息、读候选模型、写用户层（PUT）、同步（POST）与写种类层。
 * 每个函数都是「总函数」——失败不抛给调用方，而是返回约定好的空值或判别联合，调用方只管分支与文案。
 * 写配置强制显式 `force` 布尔：严格 `=== true` 才拼 `?force=1`，绝不能让事件对象冒充真值绕过损坏预检。
 * @module dsh-pet/src/client/settings/config/http
 */
import { ROUTE_PATH } from '../../../shared/constants.ts';
import type { MemoryConfig } from '../../../shared/memory.ts';
import type { FontConfig, ModelSelection, Pet, PhysicsParams, Weights } from '../../../shared/types.ts';
import type { ModelCatalogGroup } from '../picker/index.ts';
import type { MergedConfig } from './read.ts';

/** 配置文件路径与存储位置清单；宿主按平台推导，反推不出 `profile` 时为空串。 */
export interface ConfigMeta {
  user: string;
  default: string;
  animations: string;
  /** 用户表情包目录（加图不必改包）。 */
  memes?: string;
  /** 用户点击音效目录（把自己复制的音频放这里）。 */
  sounds?: string;
  /** 待办数据文件（一份用户级数据，不分宠物）。 */
  todos?: string;
  /** 笔记数据文件（同样是用户级数据，与待办各存一个文件）。 */
  notes?: string;
  /** 统一日志文件；桌面版没控制台，排障只看它。 */
  logs?: string;
  /** 插件落盘的全部位置（路径与是否已存在）。 */
  storage?: Array<{ key: string; path: string; exists?: boolean }>;
  /** 当前 profile 名（拼卸载命令用）。 */
  profile?: string;
}

/** 保存要提交的全部字段；键名即宿主 `PUT /config` 的字段名。 */
export interface SaveFields {
  pets: readonly Pet[];
  notificationsEnabled: boolean;
  /** 前台聚焦时也提醒：默认 false，只在 main 顶层生效。 */
  notifyWhenFocused: boolean;
  clickSoundEnabled: boolean;
  /** 点击音效音量：0–1，默认 0.5；与语音音量独立。 */
  clickSoundVolume: number;
  /** 点击音效文件名；只用文件名，不带路径。 */
  clickSoundName: string;
  /** 悬浮显示名字：与 clickSoundEnabled 同为全局布尔，只读 main 条目。 */
  nameTooltipEnabled: boolean;
  /** 自动化任务静默：与 nameTooltipEnabled 同为全局布尔，只读 main 条目。 */
  automationSilent: boolean;
  /** 一级右键菜单的选显与顺序；空数组 = 默认（全显示、原顺序）。 */
  menu: readonly string[];
  whisperImageEnabled: boolean;
  /** 碎碎念屏幕截图开关：开启后显示端触发碎碎念时附带当前屏幕截图作为主要语境。 */
  whisperScreenshotEnabled: boolean;
  chatImageEnabled: boolean;
  /** 对话动作联动开关。 */
  chatAnimationEnabled: boolean;
  confineToScreen: boolean;
  /** 桌面宠物窗口置顶开关：false = 允许其他窗口遮挡。 */
  alwaysOnTop: boolean;
  /** 在任务栏显示桌宠窗口：false（默认）= 隐藏任务栏按钮，true = 保留（Windows 10 直播/录屏捕获需要）。 */
  showInTaskbar: boolean;
  trayEnabled: boolean;
  /** 手动播报开关：手动触发的碎碎念与对话回复。 */
  voiceEnabled: boolean;
  /** 语音音色（`provider/音色` 限定 id）；缺省表示不提交这一项，服务端保留原值。 */
  voiceName?: string;
  /** 播放音量系数：0–1 的小数，1 = 最大音量，0 = 静音。 */
  voiceVolume: number;
  /** 周期碎碎念要不要念出来。 */
  voiceWhisperEnabled: boolean;
  /** 待办提醒要不要念出来。 */
  voiceTodoEnabled: boolean;
  /** 工作状态播报要不要念出来（任务完成 / 出错 / 等确认时念一句配置台词）。 */
  voiceNotifyEnabled: boolean;
  /** 语音识别实现 id；缺省表示不提交这一项，服务端保留原值。 */
  speechProvider?: string;
  /** 余额服务商 id：空串 = 跟随当前对话服务商，是有效值，所以必填并总是提交。 */
  balanceProvider: string;
  /** 长期记忆段（实现 id + PowerContext 参数）；缺省表示不提交这一项，服务端保留原值。 */
  memory?: MemoryConfig;
  /** 天气城市覆盖：空串 = 跟随 IP 自动定位，是有效值，所以必填而不是可选（清空必须能写回）。 */
  environmentCity: string;
  physics: PhysicsParams;
  whisperModel: ModelSelection;
  chatModel: ModelSelection;
  chatMemoryRounds: number;
  chatImageLimit: number;
  /** 笔记面板的整体缩放倍率（1 = 标准）。 */
  notePanelScale: number;
  font: FontConfig;
  /** 动作频率权重（main 条目）：三项合计 ≤ 100，随机动作是余量。 */
  animationWeights: Weights;
}

/** 保存结果：调用方按 `kind` 分支，不再猜 HTTP 细节。 */
export type SaveOutcome =
  | { kind: 'ok'; merged: MergedConfig }
  | { kind: 'corrupt'; userFile: string | null }
  | { kind: 'invalid' }
  | { kind: 'error' };

/**
 * 把表单状态压成请求体。
 *
 * @param fields - 表单当前值。
 * @returns 直接可 `JSON.stringify` 的对象；字段名必须与宿主校验的键一一对应。
 */
export function buildSaveBody(fields: SaveFields): Record<string, unknown> {
  return {
    pets: fields.pets,
    notificationsEnabled: fields.notificationsEnabled,
    notifyWhenFocused: fields.notifyWhenFocused,
    clickSoundEnabled: fields.clickSoundEnabled,
    clickSoundVolume: fields.clickSoundVolume,
    clickSoundName: fields.clickSoundName,
    nameTooltipEnabled: fields.nameTooltipEnabled,
    automationSilent: fields.automationSilent,
    menu: fields.menu,
    whisperImageEnabled: fields.whisperImageEnabled,
    whisperScreenshotEnabled: fields.whisperScreenshotEnabled,
    chatImageEnabled: fields.chatImageEnabled,
    chatAnimationEnabled: fields.chatAnimationEnabled,
    confineToScreen: fields.confineToScreen,
    alwaysOnTop: fields.alwaysOnTop,
    showInTaskbar: fields.showInTaskbar,
    trayEnabled: fields.trayEnabled,
    voiceEnabled: fields.voiceEnabled,
    voiceName: fields.voiceName,
    voiceVolume: fields.voiceVolume,
    voiceWhisperEnabled: fields.voiceWhisperEnabled,
    voiceTodoEnabled: fields.voiceTodoEnabled,
    voiceNotifyEnabled: fields.voiceNotifyEnabled,
    speechProvider: fields.speechProvider,
    balanceProvider: fields.balanceProvider,
    memory: fields.memory,
    environmentCity: fields.environmentCity,
    physics: fields.physics,
    whisperModel: fields.whisperModel,
    chatModel: fields.chatModel,
    chatMemoryRounds: fields.chatMemoryRounds,
    chatImageLimit: fields.chatImageLimit,
    notePanelScale: fields.notePanelScale,
    font: fields.font,
    animationWeights: fields.animationWeights,
  };
}

/**
 * 读成品配置。
 *
 * @param signal - 卸载或重试时中断请求。
 * @returns 成品聚合；非 2xx、网络错误或被中断时返回 `null`。
 */
export async function loadConfig(signal?: AbortSignal): Promise<MergedConfig | null> {
  try {
    const response = await fetch(ROUTE_PATH + '/config', signal === undefined ? {} : { signal });
    if (!response.ok) return null;
    const body = (await response.json()) as MergedConfig & { ok?: unknown };
    // 业务失败也是 200：ok:false 不是成品配置，按读不到处理（否则会拿失败体去拍平）
    if (body.ok === false) return null;
    return body;
  } catch {
    return null;
  }
}

/**
 * 读内置默认配置：设置页「恢复默认」的取值来源，形状与成品配置同源（顶层是条目名）。
 *
 * @returns 默认聚合；非 2xx、网络错误或业务失败时返回 `null`（调用方据此不提供恢复按钮）。
 */
export async function loadDefaults(): Promise<MergedConfig | null> {
  try {
    const response = await fetch(ROUTE_PATH + '/config/defaults');
    if (!response.ok) return null;
    const body = (await response.json()) as MergedConfig & { ok?: unknown };
    // 业务失败同样是 200：默认文件读不到时不能拿失败体去解析
    if (body.ok === false) return null;
    return body;
  } catch {
    return null;
  }
}

/**
 * 读配置文件的路径与存储清单。
 *
 * @returns 元信息；读不到时返回 `null`，调用方据此隐藏「高级配置」与「卸载与存储」两张卡。
 */
export async function loadMeta(): Promise<ConfigMeta | null> {
  try {
    const response = await fetch(ROUTE_PATH + '/config/meta');
    if (!response.ok) return null;
    return (await response.json()) as ConfigMeta;
  } catch {
    return null;
  }
}

/**
 * 读候选模型清单。
 *
 * @returns 服务商分组；响应缺 `providers` 或请求失败时返回 `null`（选择器显示「拉取失败」）。
 */
export async function loadModelCatalog(): Promise<ModelCatalogGroup[] | null> {
  try {
    const response = await fetch(ROUTE_PATH + '/models');
    if (!response.ok) return null;
    const body = (await response.json()) as { providers?: unknown };
    if (!body || !Array.isArray(body.providers)) return null;
    return body.providers as ModelCatalogGroup[];
  } catch {
    return null;
  }
}

/**
 * 读取点击音效可选文件名。
 *
 * @returns 内置在前、用户新增在后的纯文件名；读不到时返回 `null`，下拉框仍保留当前值。
 */
export async function loadClickSoundFiles(): Promise<string[] | null> {
  try {
    const response = await fetch(ROUTE_PATH + '/sound/list');
    if (!response.ok) return null;
    const body = (await response.json()) as { files?: unknown };
    if (!body || !Array.isArray(body.files)) return null;
    return body.files.filter((name): name is string => typeof name === 'string');
  } catch {
    return null;
  }
}

/**
 * 全量写用户层配置。
 *
 * @param body - {@link buildSaveBody} 的输出。
 * @param force - 严格 `true` 才允许按白名单重建损坏文件（用户在损坏弹窗里确认过）。
 * @returns 保存结果；409 带出宿主给出的真实写入路径，供弹窗显示。
 */
export async function saveConfig(body: Record<string, unknown>, force: boolean): Promise<SaveOutcome> {
  try {
    const response = await fetch(ROUTE_PATH + '/config' + (force === true ? '?force=1' : ''), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    // 接口统一 200 + 实体：失败看体里的 ok/reason，状态码只兜传输层故障。
    const payload = (await response.json().catch(() => null)) as {
      ok?: unknown;
      reason?: unknown;
      userFile?: unknown;
    } | null;
    if (payload && payload.ok === false) {
      // 损坏预检拦下：白名单重建会把文件里剩下的内容整份丢掉，必须让用户决定。
      if (payload.reason === 'user-config-unparsable') {
        return { kind: 'corrupt', userFile: typeof payload.userFile === 'string' ? payload.userFile : null };
      }
      if (payload.reason === 'bad-request' || payload.reason === 'invalid-json') return { kind: 'invalid' };
      return { kind: 'error' };
    }
    if (!response.ok) return { kind: 'error' };
    return { kind: 'ok', merged: payload as MergedConfig };
  } catch {
    return { kind: 'error' };
  }
}

/**
 * 把内置默认配置整份写入用户层（设置页的「同步」）。
 *
 * @returns 写入后的成品聚合；失败返回 `null`。
 */
export async function syncConfig(): Promise<MergedConfig | null> {
  try {
    const response = await fetch(ROUTE_PATH + '/config', { method: 'POST' });
    if (!response.ok) return null;
    return (await response.json()) as MergedConfig;
  } catch {
    return null;
  }
}

/** 写单个种类层的结果；没有「损坏需确认」分支——那条只属于用户主配置。 */
export type PetLayerOutcome =
  | { readonly kind: 'ok'; readonly merged: MergedConfig }
  | { readonly kind: 'invalid'; readonly message: string }
  | { readonly kind: 'error' };

/**
 * 把某个种类的全部实例写回它自己的配置文件。
 *
 * @param entry - 条目名（= 素材根）。
 * @param pets - 该条目的全部实例；漏传一只等于删除它。
 * @returns 写后的成品聚合，或失败分类；`invalid` 带出宿主给的就地文案（如 id 冲突）。
 */
export async function savePetLayer(entry: string, pets: readonly Pet[]): Promise<PetLayerOutcome> {
  try {
    const response = await fetch(ROUTE_PATH + '/pet-config', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entry, pets }),
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: unknown;
      reason?: unknown;
      message?: unknown;
    } | null;
    if (payload && payload.ok === false) {
      // 参数类失败就地显示宿主文案（例如 id 与其它种类冲突），其余归为传输或写盘故障。
      if (payload.reason === 'bad-request' || payload.reason === 'unknown-entry') {
        return { kind: 'invalid', message: typeof payload.message === 'string' ? payload.message : '' };
      }
      return { kind: 'error' };
    }
    if (!response.ok) return { kind: 'error' };
    return { kind: 'ok', merged: payload as MergedConfig };
  } catch {
    return { kind: 'error' };
  }
}
