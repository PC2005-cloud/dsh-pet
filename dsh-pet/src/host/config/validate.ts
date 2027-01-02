/**
 * 字段校验：每个字段一个 `xValid`，只管形状与取值范围。
 *
 * 校验失败只记一次告警并返回 false，由调用方回退默认值。
 * 必须始终成立：校验规则与读取侧同一套，写回时不得放宽。
 * @module dsh-pet/src/host/config/validate
 */
import { FONT_SIZE_MAX, FONT_SIZE_MIN } from '../../shared/fonts.ts';
import { isClickSoundFileName } from '../../shared/click-sound.ts';
import { isValidPort } from '../../shared/port.ts';
import { VOICE_ID_PATTERN } from '../voice/types.ts';
import { FONT_FAMILY_SET } from './constants.ts';

/** 内置玩法动画的槽位数：`animations.baifan` 必须恰好这么多个（顺序是玩法契约，见 shared/types 的 Animations）。 */
const ACTIVITY_SLOTS = 5;

/** 天气城市覆盖的最大长度：再长不可能是个地名。 */
const ENVIRONMENT_CITY_MAX_LENGTH = 32;

/** 服务商 id 的最大长度：注册要求小写 kebab-case，再长不可能是一个 id。 */
const PROVIDER_ID_MAX_LENGTH = 64;

/** 唤起协议名：只认 `scheme` 本身，不接受整条 URL——这个配置项不能变成「打开任意 URL」的开关。 */
const REVEAL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]{0,31}$/;

/** 动画名池校验：数组里每项都得是非空字符串；空数组合法（= 该功能关闭）。 */
function animNamePoolValid(value: unknown): boolean {
  return Array.isArray(value) && value.every((name) => typeof name === 'string' && name.length > 0);
}

/** animations 段完整性校验（与旧 assertAnimationsHost 同一套规则；不 throw，非法返回 false） */
function animationsValid(a: unknown): boolean {
  if (!a || typeof a !== 'object') return false;
  const anims = a as Record<string, unknown>;
  for (const key of ['idle', 'turn', 'drag', 'clicks']) {
    if (!Array.isArray(anims[key])) return false;
  }
  const moves = anims.moves;
  if (
    !moves ||
    typeof moves !== 'object' ||
    typeof (moves as Record<string, unknown>).default !== 'object' ||
    (moves as Record<string, unknown>).default === null ||
    !Array.isArray((moves as Record<string, unknown>).actions)
  ) {
    return false;
  }
  if (!Array.isArray(anims.categories)) return false;
  const ev = anims.events;
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return false;
  const evEntries = ev as Record<string, unknown>;
  for (const pool of Object.values(evEntries)) {
    if (!Array.isArray(pool) || pool.length === 0) return false;
    for (const slot of pool) {
      // 档位槽位：单个动画名或候选数组（档内随机抽 1，见 shared/pickers pickSlot）；
      // 空字符串 / 空数组 / 成员为空串的数组均非法
      if (typeof slot === 'string') {
        if (slot.length === 0) return false;
      } else if (Array.isArray(slot)) {
        if (slot.length === 0) return false;
        for (const name of slot) {
          if (typeof name !== 'string' || name.length === 0) return false;
        }
      } else {
        return false;
      }
    }
  }
  const balance = evEntries.balance;
  if (!Array.isArray(balance) || balance.length === 0) return false;
  // baifan 可选：没写 = 该条目没有这个玩法。写了才校验形状——槽位数不对会让玩法
  // 按位置取到 undefined，表现成「点了没反应」，比不配更难解释。
  if (anims.baifan !== undefined && !activitySlotsValid(anims.baifan)) return false;
  // impacts 可选：撞击动画池，不写或空数组 = 没有撞击动画。写了就必须是动画名数组。
  if (anims.impacts !== undefined && !animNamePoolValid(anims.impacts)) return false;
  // sleep 可选：pet pack 不写也合法（不同角色的睡觉素材不一样，不能强求）。
  // 写了才校验形状——一个空套或空段会让状态机「进去了但没动画播」，比不配更难解释。
  return anims.sleep === undefined || sleepValid(anims.sleep);
}

/** sleep 段校验：非空套数组，每套都必须有非空的 start / loop / end 字符串数组。
 *  未写由调用方放行（可选字段）；这里只处理「写了」的形态。 */
function sleepValid(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  for (const set of value) {
    if (!set || typeof set !== 'object' || Array.isArray(set)) return false;
    const entry = set as Record<string, unknown>;
    for (const phase of ['start', 'loop', 'end']) {
      const pool = entry[phase];
      if (!Array.isArray(pool) || pool.length === 0) return false;
      for (const name of pool) {
        if (typeof name !== 'string' || name.length === 0) return false;
      }
    }
  }
  return true;
}

/** baifan 段校验：恰好 {@link ACTIVITY_SLOTS} 个非空动画名。
 *  写少写多都算非法——槽位按索引取，缺一个就是那个时机没有动画可播。 */
function activitySlotsValid(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== ACTIVITY_SLOTS) return false;
  return value.every((name) => typeof name === 'string' && name.length > 0);
}

/** animationWeights 段校验（idle/turn/move 三个非负数字） */
function weightsValid(w: unknown): boolean {
  if (!w || typeof w !== 'object') return false;
  const weights = w as Record<string, unknown>;
  for (const key of ['idle', 'turn', 'move']) {
    const v = Number(weights[key]);
    if (!Number.isFinite(v) || v < 0) return false;
  }
  return true;
}

/** physics 段校验：gravity ≥ 0（0 = 无重力，合法）、restitution ∈ [0,1]、groundFriction ≥ 0（均为有限数字）、
 *  ceilingBounce / petCollision 为布尔、throwPower > 0（有限数字）。
 *  hapticEnabled / tiltGravity / shakeThrow / dragSpring / impactAnimEnabled / flightTilt 为可选布尔
 *  （旧配置没有这几个键）。 */
export function physicsValid(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  const g = Number(p.gravity);
  const r = Number(p.restitution);
  const f = Number(p.groundFriction);
  const tp = Number(p.throwPower);
  return (
    Number.isFinite(g) &&
    g >= 0 &&
    Number.isFinite(r) &&
    r >= 0 &&
    r <= 1 &&
    Number.isFinite(f) &&
    f >= 0 &&
    typeof p.ceilingBounce === 'boolean' &&
    Number.isFinite(tp) &&
    tp > 0 &&
    typeof p.petCollision === 'boolean' &&
    // 可选：旧配置（与手写配置）没有这几个键，各按默认处理（都按开处理），
    // 缺键不算整段非法。
    (p.hapticEnabled === undefined || typeof p.hapticEnabled === 'boolean') &&
    (p.tiltGravity === undefined || typeof p.tiltGravity === 'boolean') &&
    (p.shakeThrow === undefined || typeof p.shakeThrow === 'boolean') &&
    (p.dragSpring === undefined || typeof p.dragSpring === 'boolean') &&
    (p.impactAnimEnabled === undefined || typeof p.impactAnimEnabled === 'boolean') &&
    (p.flightTilt === undefined || typeof p.flightTilt === 'boolean')
  );
}

/** font 段校验：family ∈ 预设白名单、size 为区间内的有限数字、followPet 为布尔。
 *  与 physics 同口径：整段校验——任一子键缺失/非法即整段非法（告警 + 取默认），
 *  不做「缺子键逐个补默认」；对象字段一律整段替换。 */
export function fontValid(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const f = value as Record<string, unknown>;
  if (typeof f.family !== 'string' || !FONT_FAMILY_SET.has(f.family)) return false;
  const size = Number(f.size);
  if (!Number.isFinite(size) || size < FONT_SIZE_MIN || size > FONT_SIZE_MAX) return false;
  return typeof f.followPet === 'boolean';
}

/** 长期记忆段校验：provider 非空、powercontext 三项齐全且合法。
 *  与 font 同口径：整段校验——provider 缺失或任一子键非法即整段非法（告警 + 取默认），不逐子键补默认。
 *  provider 只判形态（存在性由运行时解析时判），endpoint 只判协议前缀（能不能连上是运行时的事）。 */
export function memoryValid(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const memory = value as Record<string, unknown>;
  if (typeof memory.provider !== 'string' || memory.provider.trim() === '') return false;
  const conf = memory.powercontext;
  if (!conf || typeof conf !== 'object' || Array.isArray(conf)) return false;
  const pc = conf as Record<string, unknown>;
  if (typeof pc.endpoint !== 'string' || !/^https?:\/\/\S+$/i.test(pc.endpoint.trim())) return false;
  return typeof pc.token === 'string' && typeof pc.optimizeQuery === 'boolean';
}

/** whisperModel / chatModel 段校验：{ provider, model } 两个字符串，
 *  要么都留空（= 跟随当前对话的模型）要么都非空——只填一半会拼出「用 A 家的模型名去问 B 家」
 *  这种必然失败的组合，按非法处理（告警 + 取默认）。 */
export function modelSelectionValid(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const m = value as Record<string, unknown>;
  if (typeof m.provider !== 'string' || typeof m.model !== 'string') return false;
  return (m.provider.trim() === '') === (m.model.trim() === '');
}

/** workStatusTexts 段校验：二维数组——外层每项都是非空字符串数组（档位文案，每档可多句随机）；空数组不可用 */
function workStatusTextsValid(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  for (const group of value) {
    if (!Array.isArray(group) || group.length === 0) return false;
    for (const text of group) {
      if (typeof text !== 'string' || text.length === 0) return false;
    }
  }
  return true;
}

/** 顶层标量字段的合法性（非法与缺失同处理：取默认值 + 告警） */
export function topFieldValid(key: string, value: unknown): boolean {
  switch (key) {
    case 'port':
      return isValidPort(value);
    case 'whisperPrompt':
      return typeof value === 'string' && value.length > 0;
    case 'chatMemoryRounds': {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0;
    }
    case 'chatImageLimit': {
      // 对话配图张数上限：非负数字（0 = 不限制）；小数按消费者 Math.floor 取整
      const n = Number(value);
      return Number.isFinite(n) && n >= 0;
    }
    case 'notePanelScale': {
      // 笔记面板缩放倍率：只接受有限正数。不在这里夹到 0.8~1.5——那是消费者的事
      // （shared/note/styles 的 clampNotePanelScale），这里拒收会让「手写了 2 倍」变成保存失败，
      // 而夹回来的行为对用户更友好。
      const n = Number(value);
      return Number.isFinite(n) && n > 0;
    }
    case 'notificationsEnabled':
      return typeof value === 'boolean';
    case 'notifyWhenFocused':
      // 前台聚焦时也提醒（全局布尔，只读 main 条目）：只在 main 顶层生效，缺键按 false 处理
      return typeof value === 'boolean';
    case 'clickSoundEnabled':
      // 点击音效开关（全局布尔，只读 main 条目）：与 notificationsEnabled 同一套校验
      return typeof value === 'boolean';
    case 'clickSoundVolume':
      // 点击音效音量：与 voiceVolume 同量纲（Audio.volume 的 0–1 有限数），越界即非法
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
    case 'clickSoundName':
      // 只认单段文件名与允许的音频扩展名；是否存在由列表与播放解析负责，配置校验不读盘
      return isClickSoundFileName(value);
    case 'nameTooltipEnabled':
      // 悬浮名字提示开关（全局布尔，只读 main 条目）：与 clickSoundEnabled 同一套校验
      return typeof value === 'boolean';
    case 'automationSilent':
      // 自动化任务静默开关（全局布尔）：只作用于定时任务投递开启的轮次
      return typeof value === 'boolean';
    case 'whisperImageEnabled':
      return typeof value === 'boolean';
    case 'whisperScreenshotEnabled':
      return typeof value === 'boolean';
    case 'voiceEnabled':
      // 语音播报开关（全局布尔）：只决定念不念，不影响气泡与记忆
      return typeof value === 'boolean';
    case 'voiceName':
      // 音色必须是「provider/音色」形态；存在性交给语音服务解析时判——配置校验拿不到运行时注册表，
      // 把注册表状态塞进这里会让同一份配置在不同启动顺序下合法与否不一致。
      return typeof value === 'string' && VOICE_ID_PATTERN.test(value);
    case 'voiceVolume':
      // 播放音量系数：0–1 的有限数，与 Audio.volume 同量纲；越界即非法（不夹取，读取侧回落默认）
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
    case 'voiceWhisperEnabled':
      // 周期碎碎念的语音开关（全局布尔）：只决定念不念，不影响气泡与记忆
      return typeof value === 'boolean';
    case 'voiceTodoEnabled':
      // 待办提醒的语音开关（全局布尔）：同上
      return typeof value === 'boolean';
    case 'voiceNotifyEnabled':
      // 工作状态播报开关（全局布尔）：只决定完成 / 出错 / 等确认三档念不念，不影响系统通知弹窗
      return typeof value === 'boolean';
    case 'speechProvider':
      // 识别实现 id；只验形态，存在性由 hear 解析时判——配置校验拿不到运行时注册表
      return typeof value === 'string' && value.trim().length > 0;
    case 'balanceProvider':
      // 余额服务商 id；空串合法（= 跟随当前对话用的服务商），所以不判非空。
      // 只验形态与长度，存在性由余额查询解析时判——配置校验拿不到运行时注册表
      return typeof value === 'string' && value.trim() === value && value.length <= PROVIDER_ID_MAX_LENGTH;
    case 'memory':
      // 长期记忆段：整段校验，形状不对就整段回默认（不逐子键补）
      return memoryValid(value);
    case 'environmentCity':
      // 天气城市覆盖：空串合法（= 跟随 IP 自动定位），所以不判非空；
      // 只限长度——再长不可能是个地名，而地名能不能查到是上游的事，不该在这里预判
      return typeof value === 'string' && value.trim().length <= ENVIRONMENT_CITY_MAX_LENGTH;
    case 'revealScheme':
      // 唤起协议名（全局，只读 main）：写协议名，不写 `dsh://open` 整条 URL
      return typeof value === 'string' && REVEAL_SCHEME_PATTERN.test(value);
    case 'chatImageEnabled':
      return typeof value === 'boolean';
    case 'chatAnimationEnabled':
      return typeof value === 'boolean';
    case 'confineToScreen':
      return typeof value === 'boolean';
    case 'trayEnabled':
      // 桌面模式系统托盘开关（main 条目顶层；helper 读它决定建不建托盘图标）
      return typeof value === 'boolean';
    case 'alwaysOnTop':
      // 桌面宠物窗口置顶（main 条目顶层；只认 main，pet pack 不单独覆盖）
      return typeof value === 'boolean';
    case 'showInTaskbar':
      // 在任务栏显示桌宠窗口（main 条目顶层；只认 main，pet pack 不单独覆盖）
      return typeof value === 'boolean';
    case 'animations':
      return animationsValid(value);
    case 'menu':
      return menuValid(value);
    case 'animationWeights':
      return weightsValid(value);
    case 'eventsRefreshSec':
      return eventsRefreshSecValid(value);
    case 'physics':
      return physicsValid(value);
    case 'font':
      return fontValid(value);
    case 'whisperModel':
    case 'chatModel':
      return modelSelectionValid(value);
    case 'workStatusTexts':
      return workStatusTextsValid(value);
    case 'sleepRefuseTexts':
    case 'sleepStartTexts':
    case 'sleepEndTexts': {
      // 睡觉三组台词（条目级）：非空字符串数组，随机挑一句；空数组/空串会让「说话」变成静默失败
      if (!Array.isArray(value) || value.length === 0) return false;
      return value.every((text) => typeof text === 'string' && text.length > 0);
    }
    default:
      return true;
  }
}

/**
 * 一级菜单选显字段校验：字符串数组，元素非空。
 *
 * 只验形状不验键：键是各端拼菜单时才知道的（桌面端有网页端没有的项），
 * 未知键由消费端静默忽略——写错一个键不该让整份配置回退。
 */
function menuValid(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.every((item) => typeof item === 'string' && item.trim() !== '');
}

/**
 * eventsRefreshSec 段校验：事件名 → 间隔秒（正的有限数字）。
 * 这是整段替换字段：缺的键由消费端各自兜底（1800 / 300），多写的键原样保留；空对象合法。
 */
function eventsRefreshSecValid(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const v of Object.values(value as Record<string, unknown>)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return false;
  }
  return true;
}
