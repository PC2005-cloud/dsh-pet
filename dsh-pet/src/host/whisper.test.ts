/**
 * 碎碎念生成的提示词与消息内容测试。
 *
 * 三种素材路线（固定配图、仅截图、截图 + 候选清单）都在 user 功能指令里拼装；
 * 有截图时用截图指令取代通用基础句，system 保持调用方给定的人设不变。
 * DSH 截图作为图片块紧跟文本块；独立模式的截图通过请求选项直传，消息里仍只有文本块。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { PetImageData, PetImageRef } from './image-attachment.ts';
import { generateWhisper, SLEEP_TALK_INSTRUCTION, whisperInstructionOf } from './whisper.ts';

const BASE = '随便说一句日常碎碎念，一句就好，20 字以内。';
const MEME = { name: '可爱', desc: '卖萌立绘' };
const SHOT: PetImageRef = {
  attachmentId: 'sha256:' + 'a'.repeat(64),
  mediaType: 'image/jpeg',
  bytes: 3,
  width: 2,
  height: 2,
};
const INLINE: PetImageData = { mediaType: 'image/png', data: 'iVBORw0KGgo=' };

/** 一份只够碎碎念使用的假上下文：llm 每次流式回指定的一句，调用时收集 options。 */
function fakeCtx(captured: Record<string, unknown>[], reply = '一句碎碎念') {
  return {
    agentDefaultModel: { currentSelection: () => ({ provider: 'test', model: 'test-model' }) },
    llm: {
      stream: (options: unknown) => {
        captured.push(options as Record<string, unknown>);
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: reply };
        })();
      },
    },
  };
}

describe('whisperInstructionOf —— 按路线拼装', () => {
  test('无图：只给基础指令', () => {
    assert.equal(whisperInstructionOf({}), BASE);
  });

  test('固定配图：要求文案贴合该图，不出现截图段与候选清单标记', () => {
    const text = whisperInstructionOf({ meme: MEME });
    assert.ok(text.startsWith(BASE + '\n'));
    assert.ok(text.includes('这次会配一张表情包一起显示，图的内容是：可爱（卖萌立绘）。'));
    assert.ok(text.includes('请让这句话和这张图的情绪/场景自然契合，不要描述配图本身。'));
    assert.ok(!text.includes('【屏幕截图】'));
    assert.ok(!text.includes('[配图]'));
    assert.ok(!text.includes('[图:'));
  });

  test('仅截图：使用截图指令，画面无内容时退回日常碎碎念，不出现配图段', () => {
    const text = whisperInstructionOf({ screenshot: SHOT });
    assert.ok(!text.includes(BASE), '有截图时不再拼通用基础句，避免长度要求重复');
    assert.ok(text.startsWith('【屏幕截图】你在主人的屏幕上，刚刚偷偷瞄了一眼主人的屏幕。'));
    assert.ok(text.includes('不要逐字念出屏幕上的文字或隐私内容'));
    assert.ok(text.includes('不要提“屏幕”“截图”“偷看”'));
    assert.ok(text.includes('不要只描述自己'));
    assert.ok(text.includes('如果画面没什么值得说的，就自然说一句日常碎碎念，不要硬编画面内容。'));
    assert.ok(!text.includes('这次会配一张表情包'));
  });

  test('截图 + 候选配图：复用对话的配图清单与 [图:名称] 标记，画面无内容时随便挑一张配图', () => {
    const text = whisperInstructionOf({ memeChoices: [MEME], screenshot: SHOT });
    assert.ok(!text.includes(BASE), '有截图时不再拼通用基础句，避免长度要求重复');
    assert.ok(text.startsWith('【屏幕截图】你在主人的屏幕上，刚刚偷偷瞄了一眼主人的屏幕。'));
    assert.ok(text.includes('[配图] 回复结尾可选附一张表情包给用户看'));
    assert.ok(text.includes('- 可爱：卖萌立绘'));
    assert.ok(text.includes('挑中就在回复最后另起一行写 [图:名称]'));
    assert.ok(text.includes('可见正文仍限 20 字；[图:名称] 标记不计入正文，也不会显示给用户。'));
    assert.ok(text.includes('如果画面没什么值得说的，就不再按画面挑配图，从清单里随便挑一张，只围绕配图自然说一句。'));
    assert.ok(!text.includes('就自然说一句日常碎碎念，不要硬编画面内容。'), '有配图清单时走配图兜底');
    assert.ok(!text.includes('这次会配一张表情包一起显示'));
  });

  test('独立模式内存截图：与 DSH 截图引用使用同一套截图指令', () => {
    assert.equal(whisperInstructionOf({ screenshotImage: INLINE }), whisperInstructionOf({ screenshot: SHOT }));
  });

  test('固定配图与候选清单同时传入：固定配图优先，不注入清单标记', () => {
    const text = whisperInstructionOf({ meme: MEME, memeChoices: [MEME] });
    assert.ok(text.includes('请让这句话和这张图的情绪/场景自然契合'));
    assert.ok(!text.includes('[配图]'));
  });

  test('显式 instruction（梦话）优先：不再追加任何参考说明', () => {
    const text = whisperInstructionOf({
      instruction: SLEEP_TALK_INSTRUCTION,
      meme: MEME,
      memeChoices: [MEME],
      screenshot: SHOT,
    });
    assert.equal(text, SLEEP_TALK_INSTRUCTION);
  });
});

describe('generateWhisper —— 路线消息与结果', () => {
  test('固定配图：结果带预选图名，消息只有文本块', async () => {
    const captured: Record<string, unknown>[] = [];
    const result = await generateWhisper(fakeCtx(captured), {
      system: '原样人设',
      meme: MEME,
    });

    assert.deepEqual(result, { ok: true, text: '一句碎碎念', image: '可爱' });
    assert.equal(captured.length, 1);
    const options = captured[0] ?? {};
    assert.equal(options.system, '原样人设');
    const messages = options.messages as Array<{ content: Array<Record<string, unknown>> }>;
    assert.equal(messages[0]?.content.length, 1);
    assert.deepEqual(messages[0]?.content[0], { type: 'text', text: whisperInstructionOf({ meme: MEME }) });
  });

  test('仅截图：文本块之后追加图片块，结果不配图', async () => {
    const captured: Record<string, unknown>[] = [];
    const result = await generateWhisper(fakeCtx(captured, '服务器还在启动'), {
      system: '原样人设',
      screenshot: SHOT,
    });

    assert.deepEqual(result, { ok: true, text: '服务器还在启动' });
    const options = captured[0] ?? {};
    const messages = options.messages as Array<{ content: Array<Record<string, unknown>> }>;
    assert.equal(messages[0]?.content.length, 2);
    assert.deepEqual(messages[0]?.content[1], { type: 'image', attachment: SHOT });
  });

  test('截图 + 候选清单：采纳标记里的图并剥离标记，system 保持原样', async () => {
    const captured: Record<string, unknown>[] = [];
    const pool = [MEME, { name: '摸鱼', desc: '趴着发呆' }];
    const result = await generateWhisper(fakeCtx(captured, '先摸一会儿鱼。\n[图:摸鱼]'), {
      system: '原样人设',
      screenshot: SHOT,
      memeChoices: pool,
    });

    assert.deepEqual(result, { ok: true, text: '先摸一会儿鱼。', image: '摸鱼' });
    const options = captured[0] ?? {};
    assert.equal(options.system, '原样人设');
    const messages = options.messages as Array<{ content: Array<Record<string, unknown>> }>;
    assert.equal(messages[0]?.content.length, 2);
    assert.deepEqual(messages[0]?.content[0], {
      type: 'text',
      text: whisperInstructionOf({ memeChoices: pool, screenshot: SHOT }),
    });
    assert.deepEqual(messages[0]?.content[1], { type: 'image', attachment: SHOT });
  });

  test('截图 + 候选清单：没写标记就不配图', async () => {
    const captured: Record<string, unknown>[] = [];
    const result = await generateWhisper(fakeCtx(captured, '先等它启动。'), {
      system: '原样人设',
      screenshot: SHOT,
      memeChoices: [MEME],
    });

    assert.deepEqual(result, { ok: true, text: '先等它启动。' });
  });

  test('独立模式临时截图：请求只带 inlineImage，消息里不构造 DSH 图片块', async () => {
    const captured: Record<string, unknown>[] = [];
    const result = await generateWhisper(fakeCtx(captured), {
      system: '原样人设',
      screenshotImage: INLINE,
    });

    assert.deepEqual(result, { ok: true, text: '一句碎碎念' });
    const options = captured[0] ?? {};
    assert.deepEqual(options.inlineImage, INLINE);
    const messages = options.messages as Array<{ content: Array<Record<string, unknown>> }>;
    assert.equal(messages[0]?.content.length, 1);
    assert.deepEqual(messages[0]?.content[0], {
      type: 'text',
      text: whisperInstructionOf({ screenshotImage: INLINE }),
    });
  });

  test('无图无截图：消息只有一个文本块', async () => {
    const captured: Record<string, unknown>[] = [];
    const result = await generateWhisper(fakeCtx(captured), { system: '原样人设' });

    assert.deepEqual(result, { ok: true, text: '一句碎碎念' });
    const options = captured[0] ?? {};
    const messages = options.messages as Array<{ content: Array<Record<string, unknown>> }>;
    assert.equal(messages[0]?.content.length, 1);
    assert.deepEqual(messages[0]?.content[0], { type: 'text', text: BASE });
  });
});
