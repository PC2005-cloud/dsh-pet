/**
 * 第三方碎碎念生成适配：调用选中对话实现的可选 `whisper` 节点，未提供时回到内置生成。
 * 只负责构造入参、超时与结果校验；人设、配图、截图、气泡与语音仍由碎碎念骨架负责。
 * @module dsh-pet/src/host/whisper-provider
 */
import type { ChatGenerateInput } from './chat.ts';
import type { ChatMemoryProvider, WhisperProviderInput, WhisperProviderResult } from './chat-memory-provider.ts';
import {
  generateWhisper,
  resolveWhisperOutput,
  WHISPER_TIMEOUT_MS,
  whisperInstructionOf,
  type WhisperGenerateResult,
  type WhisperRequest,
  type WhisperTrigger,
} from './whisper.ts';

/** 一次碎碎念生成所需的选择结果、上下文与请求。 */
export interface WhisperReplyInput {
  /** 当前宠物选中的对话实现。 */
  readonly provider: ChatMemoryProvider;
  /** 宿主上下文；未接管时供内置生成使用。 */
  readonly ctx: ChatGenerateInput['ctx'];
  /** 核心已经组装好的本次请求。 */
  readonly request: WhisperRequest;
  /** 目标宠物 id。 */
  readonly petId: string;
  /** 触发来源。 */
  readonly kind: WhisperTrigger;
  /** 单次超时（ms）；缺省使用内置碎碎念的 30 秒上限。 */
  readonly timeoutMs?: number;
}

/** 构造第三方生成入参：只在有值时放入可选字段，避免把显式 undefined 传出去。 */
function providerInputFor(input: WhisperReplyInput): WhisperProviderInput {
  const { ctx, petId, kind, request } = input;
  return {
    ctx,
    petId,
    kind,
    system: request.system,
    instruction: whisperInstructionOf(request),
    ...(request.meme === undefined ? {} : { meme: request.meme }),
    ...(request.memeChoices === undefined ? {} : { memeChoices: request.memeChoices }),
    ...(request.screenshot === undefined ? {} : { screenshot: request.screenshot }),
    ...(request.preferred === undefined ? {} : { preferred: request.preferred }),
  };
}

/** 解析第三方结果并去掉正文首尾空白；形状非法时返回 undefined。 */
function parseWhisperProviderResult(raw: unknown): WhisperProviderResult | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const result = raw as { ok?: unknown; text?: unknown; reason?: unknown; message?: unknown };
  if (result.ok === true) {
    if (typeof result.text !== 'string') return undefined;
    const text = result.text.trim();
    return text === '' ? undefined : { ok: true, text };
  }
  if (result.ok !== false) return undefined;
  if (result.reason !== 'provider-missing' && result.reason !== 'generate-error') return undefined;
  if (result.message !== undefined && typeof result.message !== 'string') return undefined;
  return result.message === undefined
    ? { ok: false, reason: result.reason }
    : { ok: false, reason: result.reason, message: result.message };
}

/** 构造取消信号到点时的超时失败结果。 */
function timeoutResult(timeoutMs: number): WhisperGenerateResult {
  return { ok: false, reason: 'generate-error', message: `碎碎念生成超时（${timeoutMs}ms）` };
}

/**
 * 调用当前实现声明的 `whisper` 生成一句；没声明就调用内置生成。
 *
 * @param input - 已选实现、上下文、请求、来源与可选超时。
 * @returns 核心可直接发布的文本与配图；第三方实现只返回文字，配图标记由核心解析；
 * 第三方失败、超时或非法结果时不回退内置。
 */
export async function generateWhisperReply(input: WhisperReplyInput): Promise<WhisperGenerateResult> {
  const { provider, ctx, request } = input;
  const whisper = provider.whisper;
  if (typeof whisper !== 'function') return generateWhisper(ctx, request);
  const timeoutMs = input.timeoutMs ?? WHISPER_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);
  const deadline = new Promise<WhisperGenerateResult>((resolve) => {
    signal.addEventListener('abort', () => resolve(timeoutResult(timeoutMs)), { once: true });
  });
  try {
    const raw: unknown = await Promise.race([
      Promise.resolve(whisper.call(provider, providerInputFor(input), signal)),
      deadline,
    ]);
    const result = parseWhisperProviderResult(raw);
    if (result === undefined) {
      return { ok: false, reason: 'generate-error', message: `生成实现 ${provider.id} 返回了非法结果` };
    }
    if (!result.ok) return result;
    return { ok: true, ...resolveWhisperOutput(request, result.text) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: 'generate-error', message: `生成实现 ${provider.id} 失败：${message}` };
  }
}
