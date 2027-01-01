/**
 * 点击音效：单例 audio，按键连点节流，播放失败一律静默（没有声音也不该有报错）。
 * 开关与音量由成品配置驱动：配置没加载前保守静音，避免用户在设置页关掉后还响一声。
 * 模块级单例（不是每个宠物一份），多开时同时点也只响一次。
 * @module dsh-pet/src/client/pet/click-sound
 */
import { ROUTE_PATH } from '../../shared/constants.ts';
import { clickSoundUrl, DEFAULT_CLICK_SOUND_NAME, isClickSoundFileName } from '../../shared/click-sound.ts';

/** 默认音量：与内置默认配置一致；缺省或非法值回落到它。 */
const DEFAULT_CLICK_SOUND_VOLUME = 0.5;
/** 连点节流：100ms 内只响一次，避免连点变成噪音。 */
const CLICK_SOUND_THROTTLE_MS = 100;

/** 复用的 audio 实例，首次播放时创建。 */
let clickAudio: HTMLAudioElement | null = null;
/** 当前 audio 实例装载的地址；音效切换时重建实例。 */
let clickAudioUrl = '';
/** 上一次真正播放的时间戳（ms）。 */
let lastClickSoundAt = 0;
/** 点击音效开关；配置未加载前保守静音。 */
let clickSoundEnabled = false;
/** 点击音效音量；只作用于点击音效，不影响语音播报。 */
let clickSoundVolume = DEFAULT_CLICK_SOUND_VOLUME;
/** 当前选择的音效文件名；缺省回落到内置音效。 */
let clickSoundName = DEFAULT_CLICK_SOUND_NAME;

/**
 * 打开或关闭点击音效。
 *
 * @param enabled - 成品配置里的 `clickSoundEnabled`。
 */
export function setClickSoundEnabled(enabled: boolean): void {
  clickSoundEnabled = enabled;
}

/**
 * 设置点击音效音量。
 *
 * @param volume - 成品配置里的 `clickSoundVolume`（0–1）；非法值回落默认 0.5。
 */
export function setClickSoundVolume(volume: unknown): void {
  clickSoundVolume =
    typeof volume === 'number' && Number.isFinite(volume) && volume >= 0 && volume <= 1
      ? volume
      : DEFAULT_CLICK_SOUND_VOLUME;
}

/**
 * 设置点击音效文件名。
 *
 * @param fileName - 成品配置里的 `clickSoundName`；非法或缺省时回落到内置音效。
 */
export function setClickSoundName(fileName: unknown): void {
  clickSoundName = isClickSoundFileName(fileName) ? fileName : DEFAULT_CLICK_SOUND_NAME;
}

/** 播放点击音效；开关关闭、节流中或音频不可用时静默返回。 */
export function playClickSound(): void {
  if (!clickSoundEnabled) return;
  const now = Date.now();
  if (now - lastClickSoundAt < CLICK_SOUND_THROTTLE_MS) return;
  lastClickSoundAt = now;
  try {
    const url = clickSoundUrl(ROUTE_PATH, clickSoundName);
    if (clickAudio === null || clickAudioUrl !== url) {
      clickAudio = new Audio(url);
      clickAudioUrl = url;
    }
    clickAudio.volume = clickSoundVolume;
    clickAudio.currentTime = 0;
    void clickAudio.play().catch(() => {});
  } catch {
    /* 音频不可用，静默忽略。 */
  }
}
