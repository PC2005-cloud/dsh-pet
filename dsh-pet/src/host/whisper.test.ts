/**
 * 碎碎念生成的提示词与消息内容测试。
 *
 * 两段可选参考（表情包说明、屏幕截图说明）都放在 user 功能指令里，各自出现、都可忽略；
 * system 保持调用方给定的人设不变。截图作为图片块紧跟文本块，没图时消息只有文本块。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { PetImageRef } from './image-attachment.ts';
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

/** 一份只够碎碎念使用的假上下文：llm 每次流式回同一句，调用时收集 options。 */
function fakeCtx(captured: Record<string, unknown>[]) {
  return {
    agentDefaultModel: { currentSelection: () => ({ provider: 'test', model: 'test-model' }) },
    llm: {
      stream: (options: unknown) => {
        captured.push(options as Record<string, unknown>);
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: '一句碎碎念' };
        })();
      },
    },
  };
}

describe('whisperInstructionOf —— 可选参考各自拼接', () => {
  test('两者都没有：只给基础指令', () => {
    assert.equal(whisperInstructionOf({}), BASE);
  });

  test('仅表情包：可选措辞，不出现截图段；不再强制围绕配图', () => {
    const text = whisperInstructionOf({ meme: MEME });
    assert.ok(text.startsWith(BASE + '\n'));
    assert.ok(text.includes('这次会配一张表情包一起显示，图的内容是：可爱（卖萌立绘）。'));
    assert.ok(text.includes('可以借它的情绪或场景说一句，也可以完全不提它；不要描述这张配图本身。'));
    assert.ok(!text.includes('【屏幕截图】'));
    assert.ok(!text.includes('请让这句话和这张图的情绪/场景自然契合'));
  });

  test('仅截图：截图说明跟在基础指令后，不出现表情包段', () => {
    const text = whisperInstructionOf({ screenshot: SHOT });
    assert.ok(text.startsWith(BASE + '\n'));
    assert.ok(
      text.includes(
        '【屏幕截图】本次附带一张当前屏幕截图，仅作可选参考。可以结合其中你感兴趣的内容自然说一句，也可以完全不提它；如果提到画面，不要逐项描述，也不要编造看不清的文字。',
      ),
    );
    assert.ok(!text.includes('这次会配一张表情包'));
  });

  test('两者都有：各自的可选说明都出现，基础指令只写一次', () => {
    const text = whisperInstructionOf({ meme: MEME, screenshot: SHOT });
    assert.equal(text.split(BASE).length - 1, 1);
    assert.ok(text.includes('这次会配一张表情包一起显示'));
    assert.ok(text.includes('【屏幕截图】'));
    assert.ok(text.indexOf('这次会配一张表情包一起显示') < text.indexOf('【屏幕截图】'));
  });

  test('显式 instruction（梦话）优先：不再追加任何参考说明', () => {
    const text = whisperInstructionOf({ instruction: SLEEP_TALK_INSTRUCTION, meme: MEME, screenshot: SHOT });
    assert.equal(text, SLEEP_TALK_INSTRUCTION);
  });
});

describe('generateWhisper —— 截图作为可选图片输入', () => {
  test('有截图：文本块之后追加图片块，system 保持原样', async () => {
    const captured: Record<string, unknown>[] = [];
    const result = await generateWhisper(fakeCtx(captured), {
      system: '原样人设',
      meme: MEME,
      screenshot: SHOT,
    });

    assert.deepEqual(result, { ok: true, text: '一句碎碎念', image: '可爱' });
    assert.equal(captured.length, 1);
    const options = captured[0] ?? {};
    assert.equal(options.system, '原样人设');
    const messages = options.messages as Array<{ content: Array<Record<string, unknown>> }>;
    assert.equal(messages[0]?.content.length, 2);
    assert.deepEqual(messages[0]?.content[0], {
      type: 'text',
      text: whisperInstructionOf({ meme: MEME, screenshot: SHOT }),
    });
    assert.deepEqual(messages[0]?.content[1], { type: 'image', attachment: SHOT });
  });

  test('无截图：消息只有一个文本块', async () => {
    const captured: Record<string, unknown>[] = [];
    const result = await generateWhisper(fakeCtx(captured), { system: '原样人设' });

    assert.deepEqual(result, { ok: true, text: '一句碎碎念' });
    const options = captured[0] ?? {};
    const messages = options.messages as Array<{ content: Array<Record<string, unknown>> }>;
    assert.equal(messages[0]?.content.length, 1);
    assert.deepEqual(messages[0]?.content[0], { type: 'text', text: BASE });
  });
});
