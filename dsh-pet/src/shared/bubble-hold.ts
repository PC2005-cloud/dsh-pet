/**
 * 说话气泡的收起时机：文本基础时长是下限，语音等待只能把它往后延。
 * 状态保存绝对截止点，调用方用注入的当前时间取剩余时长并重排计时器。
 * 不决定这一句该不该念——那是 {@link module:dsh-pet/src/shared/voice} 的门禁。
 * @module dsh-pet/src/shared/bubble-hold
 */
import { PLAYBACK_WAIT_MAX_MS, SPEAK_TIMEOUT_MS, VOICE_CONFIG_TIMEOUT_MS, type VoiceUtteranceEvent } from './voice.ts';

/** 播完（或失败）后再留这么久，让人看完最后一个字（ms）。 */
export const BUBBLE_HOLD_TAIL_MS = 1_500;

/**
 * 语音开始后最多把气泡等多久（ms）：配置加载、合成、播放三段上限相加，再留失败收尾的尾巴。
 * 这是语音事件丢失时的兜底；文本基础时长更长时仍以文本截止点为准。
 */
export const VOICE_HOLD_SAFETY_MS =
  VOICE_CONFIG_TIMEOUT_MS + SPEAK_TIMEOUT_MS + PLAYBACK_WAIT_MAX_MS + BUBBLE_HOLD_TAIL_MS;

/** 收起计划的事件；`seq` 是播报序号，用来丢弃迟到的「上一句播完了」。 */
export type BubbleHoldEvent =
  | { readonly kind: 'show'; readonly durationMs: number }
  | { readonly kind: 'hold'; readonly seq: number }
  | { readonly kind: 'release'; readonly seq: number }
  | { readonly kind: 'hide' }
  | { readonly kind: 'clear' };

/**
 * 把一句播报的开始/结束翻成气泡的挂起/收尾。
 *
 * 两端同用这一份：订阅者拿到的是 voice 的 `start`/`end`，而状态机只认 `hold`/`release`。
 * 少翻一次就会静默落空——事件走不到 `hold`，气泡按 `show` 自己的时长收起；桌面端是纯 JS，
 * 传错形状不会有任何类型报错，所以这条链路只能靠共用同一份实现来保证两端不漂移。
 *
 * @param event - 播报的开始或结束事件。
 * @returns 对应的收起计划事件。
 */
export function utteranceToHold(event: VoiceUtteranceEvent): BubbleHoldEvent {
  return { kind: event.kind === 'start' ? 'hold' : 'release', seq: event.seq };
}

/** 气泡的计时状态；截止时间都是 epoch 毫秒。 */
export interface BubbleHoldState {
  readonly on: boolean;
  /** 文本基础展示的截止点；语音开始前按它收，语音结束后也不会被改到它之前。 */
  readonly baseUntilMs: number;
  /** 正在等的播报序号；null = 没在等语音。 */
  readonly holdSeq: number | null;
  /** 语音事件丢失时的安全截止点；只在 `holdSeq` 非 null 时参与判断。 */
  readonly voiceUntilMs: number | null;
}

/** 收起状态的初值；两端都从这里开始。 */
export const BUBBLE_HOLD_IDLE: BubbleHoldState = { on: false, baseUntilMs: 0, holdSeq: null, voiceUntilMs: null };

/**
 * 当前气泡还要等多久才自动收起。
 *
 * @param state - 当前计时状态。
 * @param nowMs - 当前时间（epoch 毫秒），由调用方注入。
 * @returns 剩余毫秒；气泡没点亮时为 null。
 */
export function bubbleHoldRemainingMs(state: BubbleHoldState, nowMs: number): number | null {
  if (!state.on) return null;
  const deadlineMs =
    state.holdSeq === null || state.voiceUntilMs === null
      ? state.baseUntilMs
      : Math.max(state.baseUntilMs, state.voiceUntilMs);
  return Math.max(0, deadlineMs - nowMs);
}

/**
 * 推进一步。
 *
 * 气泡没点亮时 `hold` 与 `release` 一律忽略：那说明这一句没有气泡可挂
 * （`duration: 0` 或已经被清空），让它们点亮气泡会凭空多出一个泡。
 *
 * @param state - 当前状态。
 * @param event - 这一次发生了什么。
 * @param nowMs - 当前时间（epoch 毫秒），由调用方注入。
 * @returns 新状态；无事发生时返回同一引用，调用方据此跳过重排计时器。
 */
export function reduceBubbleHold(state: BubbleHoldState, event: BubbleHoldEvent, nowMs: number): BubbleHoldState {
  if (event.kind === 'show') {
    return {
      on: true,
      baseUntilMs: nowMs + Math.max(0, event.durationMs),
      holdSeq: null,
      voiceUntilMs: null,
    };
  }
  if (event.kind === 'clear') return BUBBLE_HOLD_IDLE;
  if (event.kind === 'hide') return state.on ? BUBBLE_HOLD_IDLE : state;
  if (!state.on) return state;
  if (event.kind === 'hold') {
    if (state.holdSeq === event.seq) return state; // 同一句重复通知：不重置上限
    return {
      on: true,
      baseUntilMs: state.baseUntilMs,
      holdSeq: event.seq,
      voiceUntilMs: nowMs + VOICE_HOLD_SAFETY_MS,
    };
  }
  // release 只认当前这句：上一句迟到的收尾不能把这一句的等待提前结束。
  if (state.holdSeq !== event.seq) return state;
  return {
    on: true,
    baseUntilMs: Math.max(state.baseUntilMs, nowMs + BUBBLE_HOLD_TAIL_MS),
    holdSeq: null,
    voiceUntilMs: null,
  };
}
