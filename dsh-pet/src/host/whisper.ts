/**
 * 碎碎念生成（host 半侧）：用 DSH 的 LLM 统一抽象层（ctx.llm）生成一句话。
 *
 * 负责拼一次极简的「说句话」请求并收集流式正文；不自己拼服务商端点、不碰凭证。
 * 不负责编排与写气泡——周期调度与落盘都由宿主半侧的其他模块负责。
 * 依赖 ctx.llm、agentDefaultModel（与对话同源）与调用方随机抽出的配图。
 * 始终成立：候选模型失败要显式回落并留痕；生成失败返回结构化原因，不伪造文案。
 * 契约见 API.md 与 openapi.yaml。
 *
 * @module dsh-pet/src/host/whisper
 */

import { BlockAssembler, createUserMessage, ReasoningEffortId } from '@deepseek-ai/dsh-llm';
import { PET_CALL_IDENTITY, PET_WHISPER_PURPOSE, noTextReason } from './llm-call.ts';
import type { PetImageRef } from './image-attachment.ts';
import { selectReasoningEffort } from './llm-reasoning.ts';
import { defaultLog } from './log-file.ts';
import { modelCandidates, modelLabel, type ModelRef } from './model-selection.ts';

/** 碎碎念触发来源：manual = 右键 / 命令 / HTTP，whisper = 自动周期。 */
export type WhisperTrigger = 'manual' | 'whisper';

/** 生成失败原因（与 shared/whisper.ts 的 WhisperState 失败分支同构）。 */
export type WhisperGenerateResult =
  | { ok: true; text: string; image?: string }
  | { ok: false; reason: 'provider-missing' | 'generate-error'; message?: string };

/** 单次生成超时（ms）：碎碎念与第三方碎碎念实现共用这个上限。 */
export const WHISPER_TIMEOUT_MS = 30_000;

/** 碎碎念指令：纯文本（没有配图时的原样请求）。 */
const USER_TEXT = '随便说一句日常碎碎念，一句就好，20 字以内。';

/** 带截图时的可选参考说明；与表情包配图说明彼此独立，都可忽略。 */
const SCREENSHOT_TEXT =
  '【屏幕截图】本次附带一张当前屏幕截图，仅作可选参考。可以结合其中你感兴趣的内容自然说一句，也可以完全不提它；如果提到画面，不要逐项描述，也不要编造看不清的文字。';

/** 梦话指令：睡觉期间嘟囔一句。与碎碎念指令同属「功能指令」，不进配置（配置里只有人设）。 */
const SLEEP_TALK_TEXT = '你正在睡觉，随便嘟囔一句梦话，一句就好，20 字以内；含糊、半梦半醒，不要清醒地回应任何人。';

/** 梦话指令的对外出口：调用方传进 generateWhisper 的 instruction，避免再抄一份文案。 */
export const SLEEP_TALK_INSTRUCTION = SLEEP_TALK_TEXT;

/**
 * 碎碎念指令：带表情包时把配图内容作为可选参考附上。
 *
 * 正文仍是一句话；配图不是必答内容，模型可以选择借情绪/场景，也可以不提。
 * 图由调用方随机抽而不是让模型选：碎碎念没有上下文可依（人设固定、无用户输入），
 * 交模型选只能盲选，还多一层幻觉风险。
 */
function userTextWithMeme(meme: { name: string; desc: string }): string {
  return (
    USER_TEXT +
    '\n' +
    '这次会配一张表情包一起显示，图的内容是：' +
    meme.name +
    '（' +
    meme.desc +
    '）。\n' +
    '可以借它的情绪或场景说一句，也可以完全不提它；不要描述这张配图本身。'
  );
}

/** 一次生成请求：人设必填，其余可选。参数改对象是为了不再往函数签名上挂第 5 个参数。 */
export interface WhisperRequest {
  /** 人设 system 提示词（whisperPrompt）。 */
  system: string;
  /** 配图（开启配图时传入；缺省 = 纯文本碎碎念）。生成成功时原样带回，客户端据此展示图片。 */
  meme?: { name: string; desc: string };
  /** 本次附带的当前屏幕截图（可选视觉参考）；未开启或截图失败时缺省。 */
  screenshot?: PetImageRef;
  /** 条目单独指定的模型（whisperModel）；缺省 / 留空 = 只用当前对话的模型。 */
  preferred?: ModelRef;
  /** 功能指令（梦话传 SLEEP_TALK_INSTRUCTION）；缺省 = 碎碎念指令。 */
  instruction?: string;
}

/**
 * 取本次请求最终要用的生成指令：调用方显式给了就用它（例如梦话），否则按本次附带的表情包与截图
 * 拼出可选参考；两者都缺省时就是原来的纯文本指令。
 * @param request - 已解析的生成请求。
 * @returns 生成时实际使用的指令文本。
 */
export function whisperInstructionOf(request: Pick<WhisperRequest, 'instruction' | 'meme' | 'screenshot'>): string {
  if (request.instruction !== undefined) return request.instruction;
  const text = request.meme ? userTextWithMeme(request.meme) : USER_TEXT;
  return request.screenshot === undefined ? text : text + '\n' + SCREENSHOT_TEXT;
}

/**
 * 用指定（或当前对话的）provider/model 生成一句话。
 * @param ctx - 宿主上下文（注入 agentDefaultModel / llm）。
 * @param request - 人设、可选表情包/截图、可选模型与指令。
 * @returns 生成的文本（+ 配图），或结构化失败（provider 缺失 / 生成错误）。
 */
export async function generateWhisper(
  ctx: { agentDefaultModel: { currentSelection(): { provider: string; model: string } }; llm?: unknown },
  request: WhisperRequest,
): Promise<WhisperGenerateResult> {
  // 候选链：配置的模型优先 → 当前对话的模型兜底（whisperModel 留空时链上只有后者）
  const candidates = modelCandidates(ctx, request.preferred);
  if (candidates.length === 0) {
    return { ok: false, reason: 'provider-missing', message: '当前对话未配置模型' };
  }
  // ctx.llm 是核心服务但保持防御：缺失时显式失败（静默跳过由上层决定）
  const llm = (ctx as { llm?: { stream(o: unknown): AsyncIterable<unknown> } }).llm;
  if (!llm || typeof llm.stream !== 'function') {
    return { ok: false, reason: 'generate-error', message: 'LLM 服务不可用' };
  }
  // 依次尝试：配置的模型失败（凭据被删 / 模型下架 / 该服务商没配 key）时回落到当前对话的模型
  // 重试一次——那才是用户当前真正在用的模型，报错更有意义。
  // 兜底文案与失败分支同源，避免两处字面量漂移
  let last: WhisperGenerateResult = { ok: false, reason: 'generate-error', message: noTextReason(undefined) };
  for (const [i, sel] of candidates.entries()) {
    const result = await generateWith(ctx, llm, sel, request);
    if (result.ok) return result;
    last = result;
    // 回落要留痕：配的模型没生效时能在日志里看到原因（否则「我明明配了 A，怎么还是用 B」没法查）
    if (i + 1 < candidates.length) {
      defaultLog(
        'warn',
        `dsh-pet: 碎碎念用 ${modelLabel(sel)} 生成失败（${result.message ?? result.reason}），回落到 ${modelLabel(candidates[i + 1])}`,
      );
    }
  }
  return last;
}

/** 用一个确定的 provider/model 跑一次生成（候选链的一环；失败原样返回结构化原因，不吞）。 */
async function generateWith(
  ctx: { llm?: unknown },
  llm: { stream(o: unknown): AsyncIterable<unknown> },
  sel: ModelRef,
  request: WhisperRequest,
): Promise<WhisperGenerateResult> {
  const deadline = AbortSignal.timeout(WHISPER_TIMEOUT_MS);
  // 按当前模型声明选档：能关闭就关闭，否则取最低可用档；查询不到则不传。
  const reasoningEffort = await selectReasoningEffort(ctx, sel.provider, sel.model);
  const content: Record<string, unknown>[] = [{ type: 'text', text: whisperInstructionOf(request) }];
  if (request.screenshot !== undefined) content.push({ type: 'image', attachment: request.screenshot });
  const options = {
    provider: sel.provider,
    model: sel.model,
    // 调用身份（见 llm-call.ts）：缺它时 opencode-go 回 400
    sessionId: PET_CALL_IDENTITY,
    // 调用性质（见 llm-call.ts）：声明为辅助调用，代理据此不再按 system 指纹另开会话
    purpose: PET_WHISPER_PURPOSE,
    messages: [
      createUserMessage({
        content: content as unknown as Parameters<typeof createUserMessage>[0]['content'],
        source: { kind: 'user' },
      }),
    ],
    system: request.system,
    // 不显式限 maxTokens：推理模型会把思考计入预算，显式小上限只会截断正文报「模型未返回文本」；
    // 不传由 dsh-llm 按适配器 defaultMaxTokens（默认 32768）兜底，碎碎念短指令输出仍短。
    temperature: 1,
    // 碎碎念不需要深度推理：能关闭就关闭，否则使用模型声明的最低档。
    ...(reasoningEffort === undefined ? {} : { reasoningEffort: ReasoningEffortId(reasoningEffort) }),
    signal: deadline,
  };

  const assembler = new BlockAssembler();
  try {
    for await (const chunk of llm.stream(options)) {
      assembler.push(chunk as Parameters<BlockAssembler['push']>[0]);
    }
  } catch (e) {
    return {
      ok: false,
      reason: 'generate-error',
      message: e instanceof Error ? e.message : String(e),
    };
  }
  const text = assembler
    .blocks()
    .filter((b) => b.type === 'text')
    .map((b) => ('text' in b ? (b as { text: string }).text : ''))
    .join('')
    .trim();
  if (!text) return { ok: false, reason: 'generate-error', message: noTextReason(assembler.finish) };
  return request.meme ? { ok: true, text, image: request.meme.name } : { ok: true, text };
}
