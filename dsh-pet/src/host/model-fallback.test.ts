/**
 * 生成侧的「模型回落」测试 —— 钉住 A 方案的实际行为（issue #75）：
 * 条目配置的 whisperModel / chatModel 优先；它调用失败（凭据被删 / 模型下架 / 该服务商没配 key）
 * 时回落到当前对话的模型重试一次；仍失败才把最后一次（当前对话模型）的失败原因抛出去。
 *
 * 用假 ctx.llm.stream 驱动（不碰真服务商、不联网）：按 provider 决定这次是抛错、返回空流还是正常文本，
 * 并记录每次调用的 provider/model——回落的顺序与次数就是本文件要钉的不变式。
 *
 * 另外钉住调用形状：每次调用都带调用身份 sessionId；「没拿到正文」时报流终止块里的真实原因；
 * 并按每个候选模型声明的 reasoning.efforts 自动选择思考档位。
 *
 * 跑法：node --experimental-strip-types --test src/host/model-fallback.test.ts
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { generateWhisper } from './whisper.ts';
import { generateChat } from './chat.ts';
import { PET_CALL_IDENTITY, PET_CHAT_PURPOSE, PET_WHISPER_PURPOSE } from './llm-call.ts';
import type { ModelRef } from './model-selection.ts';

/** 一次调用的行为：ok = 正常出文本；throw = 流里抛错；empty = 空流且无终止块；fail = 流以 error 终止且无正文 */
type Behavior = 'ok' | 'throw' | 'empty' | 'fail';

const CONFIGURED: ModelRef = { provider: 'configured', model: 'cheap-model' };
const CURRENT: ModelRef = { provider: 'current', model: 'main-model' };

/** 造一个假 ctx：currentSelection 返回 current（'throw' = 抛错），llm.stream 按 provider 决定行为 */
function fakeCtx(
  current: ModelRef | 'throw',
  behavior: Record<string, Behavior>,
  effortsByProvider: Record<string, readonly string[]> = {},
) {
  const calls: ModelRef[] = [];
  /** 每次调用的完整参数（含 sessionId） */
  const options: Record<string, unknown>[] = [];
  const ctx = {
    agentDefaultModel: {
      currentSelection: (): ModelRef => {
        if (current === 'throw') throw new Error('当前对话未配置模型');
        return current;
      },
    },
    llm: {
      // 默认不声明 reasoning 元数据：选择器返回 undefined，不附加 reasoningEffort
      resolveModelInfo: async (provider: string) => {
        const efforts = effortsByProvider[provider];
        if (efforts === undefined) return {};
        return { reasoning: { efforts: efforts.map((id) => ({ id })) } };
      },
      stream: (o: ModelRef) => {
        calls.push({ provider: o.provider, model: o.model });
        options.push(o as unknown as Record<string, unknown>);
        const b = behavior[o.provider] ?? 'throw';
        return (async function* () {
          if (b === 'throw') throw new Error(o.provider + ' 不可用');
          if (b === 'empty') return;
          if (b === 'fail') {
            yield {
              type: 'finish',
              reason: {
                kind: 'error',
                failure: { message: o.provider + ' 400：缺少必需的路由头', code: 'HTTP_400' },
              },
            };
            return;
          }
          yield { type: 'text-delta', index: 0, text: '你好呀' };
        })();
      },
    },
  };
  return { ctx, calls, options };
}

describe('generateWhisper —— 配置模型优先、失败回落当前对话', () => {
  test('配置的模型可用 → 只调它一次，不碰当前对话的模型', async () => {
    const { ctx, calls } = fakeCtx(CURRENT, { configured: 'ok', current: 'ok' });
    const r = await generateWhisper(ctx, { system: '人设', preferred: CONFIGURED });
    assert.deepEqual(r, { ok: true, text: '你好呀' });
    assert.deepEqual(calls, [CONFIGURED], '配置可用时不得再调当前对话的模型');
  });

  test('配置的模型抛错 → 回落到当前对话的模型重试一次', async () => {
    const { ctx, calls } = fakeCtx(CURRENT, { configured: 'throw', current: 'ok' });
    const r = await generateWhisper(ctx, { system: '人设', preferred: CONFIGURED });
    assert.deepEqual(r, { ok: true, text: '你好呀' }, '回落成功应返回正常文本');
    assert.deepEqual(calls, [CONFIGURED, CURRENT], '顺序必须是「配置的 → 当前对话的」');
  });

  test('配置的模型返回空流（模型未返回文本）→ 同样回落', async () => {
    const { ctx, calls } = fakeCtx(CURRENT, { configured: 'empty', current: 'ok' });
    const r = await generateWhisper(ctx, { system: '人设', preferred: CONFIGURED });
    assert.deepEqual(r, { ok: true, text: '你好呀' });
    assert.deepEqual(calls, [CONFIGURED, CURRENT]);
  });

  test('两个都失败 → 返回最后一次（当前对话模型）的失败原因', async () => {
    const { ctx, calls } = fakeCtx(CURRENT, { configured: 'throw', current: 'throw' });
    const r = await generateWhisper(ctx, { system: '人设', preferred: CONFIGURED });
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.reason, 'generate-error');
    assert.equal(r.ok === false && r.message, 'current 不可用', '报错应来自当前对话的模型（用户真正在用的那个）');
    assert.deepEqual(calls, [CONFIGURED, CURRENT]);
  });

  test('没配模型（留空）→ 只调当前对话的模型一次（旧行为逐字不变）', async () => {
    const { ctx, calls } = fakeCtx(CURRENT, { current: 'ok' });
    const r = await generateWhisper(ctx, { system: '人设' });
    assert.deepEqual(r, { ok: true, text: '你好呀' });
    assert.deepEqual(calls, [CURRENT]);
  });

  test('两边都拿不到模型 → provider-missing，且一次都不调用 LLM', async () => {
    const { ctx, calls } = fakeCtx('throw', {});
    const r = await generateWhisper(ctx, { system: '人设' });
    assert.deepEqual(r, { ok: false, reason: 'provider-missing', message: '当前对话未配置模型' });
    assert.deepEqual(calls, []);
  });

  test('配置的模型与当前对话相同 → 去重，失败时只试一次', async () => {
    const { ctx, calls } = fakeCtx(CONFIGURED, { configured: 'throw' });
    const r = await generateWhisper(ctx, { system: '人设', preferred: CONFIGURED });
    assert.equal(r.ok, false);
    assert.deepEqual(calls, [CONFIGURED], '同一个模型不得试两遍（白等一个超时）');
  });
});

describe('generateChat —— 同一套回落规则（chatModel）', () => {
  test('配置的模型抛错 → 回落到当前对话的模型', async () => {
    const { ctx, calls } = fakeCtx(CURRENT, { configured: 'throw', current: 'ok' });
    const r = await generateChat({
      ctx,
      system: '人设',
      history: [],
      userText: '在吗',
      pool: [],
      preferred: CONFIGURED,
    });
    assert.deepEqual(r, { ok: true, text: '你好呀' });
    assert.deepEqual(calls, [CONFIGURED, CURRENT]);
  });

  test('留空 → 只用当前对话的模型（旧行为）', async () => {
    const { ctx, calls } = fakeCtx(CURRENT, { current: 'ok' });
    const r = await generateChat({
      ctx,
      system: '人设',
      history: [],
      userText: '在吗',
      pool: [],
      preferred: undefined,
    });
    assert.deepEqual(r, { ok: true, text: '你好呀' });
    assert.deepEqual(calls, [CURRENT]);
  });

  test('两边都拿不到模型 → provider-missing，且一次都不调用 LLM', async () => {
    const { ctx, calls } = fakeCtx('throw', {});
    const r = await generateChat({
      ctx,
      system: '人设',
      history: [],
      userText: '在吗',
      pool: [],
      preferred: undefined,
    });
    assert.deepEqual(r, { ok: false, reason: 'provider-missing', message: '当前对话未配置模型' });
    assert.deepEqual(calls, []);
  });
});

describe('调用形状 —— 调用身份与真实失败原因', () => {
  test('对话调用带调用身份 sessionId', async () => {
    const { ctx, options } = fakeCtx(CURRENT, { current: 'ok' });
    await generateChat({ ctx, system: '人设', history: [], userText: '在吗', pool: [], preferred: undefined });
    assert.equal(options.length, 1);
    assert.equal(options[0].sessionId, PET_CALL_IDENTITY);
  });

  test('碎碎念调用带同一身份，回落两次也不换值', async () => {
    const { ctx, options } = fakeCtx(CURRENT, { configured: 'empty', current: 'ok' });
    await generateWhisper(ctx, { system: '人设', preferred: CONFIGURED });
    assert.deepEqual(
      options.map((o) => o.sessionId),
      [PET_CALL_IDENTITY, PET_CALL_IDENTITY],
      '回落两次也必须用同一个身份',
    );
  });

  test('对话调用带调用性质 purpose', async () => {
    const { ctx, options } = fakeCtx(CURRENT, { current: 'ok' });
    await generateChat({ ctx, system: '人设', history: [], userText: '在吗', pool: [], preferred: undefined });
    assert.deepEqual(
      options.map((o) => o.purpose),
      [PET_CHAT_PURPOSE],
      '陪聊必须声明为辅助调用，否则代理只能按内容猜它属于哪个会话',
    );
  });

  test('碎碎念调用带调用性质 purpose，回落两次也不换值', async () => {
    const { ctx, options } = fakeCtx(CURRENT, { configured: 'empty', current: 'ok' });
    await generateWhisper(ctx, { system: '人设', preferred: CONFIGURED });
    assert.deepEqual(
      options.map((o) => o.purpose),
      [PET_WHISPER_PURPOSE, PET_WHISPER_PURPOSE],
      '回落重试也必须带同一个调用性质',
    );
  });

  test('流以 error 终止且无正文 → 报终止块里的真实原因', async () => {
    const { ctx } = fakeCtx(CURRENT, { current: 'fail' });
    const r = await generateChat({
      ctx,
      system: '人设',
      history: [],
      userText: '在吗',
      pool: [],
      preferred: undefined,
    });
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.message, 'current 400：缺少必需的路由头');
  });

  test('空流且无终止块 → 仍是"模型未返回文本"（旧行为逐字不变）', async () => {
    const { ctx } = fakeCtx(CURRENT, { configured: 'empty', current: 'empty' });
    const r = await generateChat({
      ctx,
      system: '人设',
      history: [],
      userText: '在吗',
      pool: [],
      preferred: CONFIGURED,
    });
    assert.equal(r.ok === false && r.message, '模型未返回文本');
  });
});

describe('思考档位 —— 按实际模型能力自动选择', () => {
  test('碎碎念模型声明了 off → 优先传 off', async () => {
    const { ctx, options } = fakeCtx(CURRENT, { current: 'ok' }, { current: ['low', 'high', 'off', 'max'] });
    const r = await generateWhisper(ctx, { system: '人设' });
    assert.deepEqual(r, { ok: true, text: '你好呀' });
    assert.deepEqual(
      options.map((o) => o.reasoningEffort),
      ['off'],
    );
  });

  test('对话模型没有 off → 传声明的最低档', async () => {
    const { ctx, options } = fakeCtx(CURRENT, { current: 'ok' }, { current: ['low', 'high', 'max'] });
    const r = await generateChat({
      ctx,
      system: '人设',
      history: [],
      userText: '在吗',
      pool: [],
    });
    assert.deepEqual(r, { ok: true, text: '你好呀' });
    assert.deepEqual(
      options.map((o) => o.reasoningEffort),
      ['low'],
    );
  });

  test('模型没有 reasoning 元数据 → 请求不包含 reasoningEffort', async () => {
    const { ctx, options } = fakeCtx(CURRENT, { current: 'ok' });
    const r = await generateWhisper(ctx, { system: '人设' });
    assert.equal(r.ok, true);
    assert.equal('reasoningEffort' in options[0], false);
  });

  test('首选模型失败后回落到另一个模型 → 每个模型按自己的声明重新选档', async () => {
    const { ctx, options } = fakeCtx(
      CURRENT,
      { configured: 'throw', current: 'ok' },
      { configured: ['low', 'max'], current: ['high', 'off', 'max'] },
    );
    const r = await generateWhisper(ctx, { system: '人设', preferred: CONFIGURED });
    assert.equal(r.ok, true);
    assert.deepEqual(
      options.map((o) => o.reasoningEffort),
      ['low', 'off'],
    );
  });

  test('跟随当前模型时不继承 DSH 的 reasoningEffort → 仍按模型声明选最低档', async () => {
    const currentWithEffort = { ...CURRENT, reasoningEffort: 'max' };
    const { ctx, options } = fakeCtx(currentWithEffort, { current: 'ok' }, { current: ['low', 'high', 'max'] });
    const r = await generateChat({
      ctx,
      system: '人设',
      history: [],
      userText: '在吗',
      pool: [],
    });
    assert.deepEqual(r, { ok: true, text: '你好呀' });
    assert.equal(options[0].reasoningEffort, 'low');
  });
});
