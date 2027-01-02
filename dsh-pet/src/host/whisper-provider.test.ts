/**
 * 第三方碎碎念生成测试：适配器的入参、超时与结果校验，以及 publishWhisper 的选路与发布边界。
 * 用临时目录和假 ctx，不联网；超时用注入的短上限，不替换全局计时器。
 * 跑法：node --experimental-strip-types --import ./scripts/test-register.mjs --test src/host/whisper-provider.test.ts
 */
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { createChatMemory, type ChatMemoryInput } from './plugin/chat-memory.ts';
import {
  registerChatMemoryProvider,
  resetChatMemoryProviders,
  type ChatMemoryProvider,
  type WhisperProviderInput,
} from './chat-memory-provider.ts';
import type { ConfigPaths } from './config.ts';
import type { PetImageData, PetImageRef } from './image-attachment.ts';
import { generateWhisperReply, type WhisperReplyInput } from './whisper-provider.ts';
import { whisperInstructionOf, type WhisperRequest } from './whisper.ts';

/** 一份只够碎碎念使用的假上下文：llm 每次流式回同一句，调用时收集 options。 */
function fakeCtx(reply = '内置说的', captured?: Record<string, unknown>[]) {
  return {
    agentDefaultModel: { currentSelection: () => ({ provider: 'test', model: 'test-model' }) },
    llm: {
      stream: (options: unknown) => {
        captured?.push(options as Record<string, unknown>);
        return (async function* () {
          yield { type: 'text-delta', index: 0, text: reply };
        })();
      },
    },
  };
}

/** 最小请求：显式指令，避免每个用例重复书写。 */
const REQUEST: WhisperRequest = { system: '人设', instruction: '随便说一句，20 字以内。' };
const SHOT: PetImageRef = {
  attachmentId: 'sha256:' + 'a'.repeat(64),
  mediaType: 'image/jpeg',
  bytes: 3,
  width: 2,
  height: 2,
};
const INLINE: PetImageData = { mediaType: 'image/png', data: 'iVBORw0KGgo=' };

/** 临时工作区：配置与记忆隔离，默认配置指向仓库内的正式文件。 */
function tempWorkspace(overlay: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-whisper-provider-test-'));
  const configPaths: ConfigPaths = {
    defaultFile: fileURLToPath(new URL('../../assets/config.jsonc', import.meta.url)),
    userFile: join(dir, 'main-config.jsonc'),
    petDir: join(dir, 'pet'),
  };
  writeFileSync(configPaths.userFile, JSON.stringify(overlay));
  return { dir, configPaths, memeDir: join(dir, 'memes'), userRoot: join(dir, 'user') };
}

/** 选择一个自定义对话实现；碎碎念不自动配图，避免无关分支影响断言。 */
function withProvider(id: string): Record<string, unknown> {
  return {
    memory: { provider: id, powercontext: { endpoint: 'http://127.0.0.1:8000', token: '', optimizeQuery: false } },
    whisperImageEnabled: false,
  };
}

type WriteRecord = { petId: string; leaf: string; data: Record<string, unknown> };

/** 造一份对话记忆；只收集会断言的状态写入，其余依赖用最小替身。 */
function makeMemory(ws: ReturnType<typeof tempWorkspace>, records: WriteRecord[] = [], ctx?: unknown) {
  return createChatMemory({
    ctx: ctx ?? fakeCtx(),
    configPaths: ws.configPaths,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    memeDirsFor: () => [ws.memeDir],
    playback: { create: (petId: string, name: string) => ({ playbackId: 'pb-' + petId + '-' + name }) },
    state: {
      writePet: (petId: string, leaf: string, data: Record<string, unknown>) => {
        records.push({ petId, leaf, data });
      },
    },
    userRoot: ws.userRoot,
  } as unknown as ChatMemoryInput);
}

/** 往工作区放表情包文件（与配置的 memes 键对应）。 */
function writeMemes(ws: ReturnType<typeof tempWorkspace>, names: readonly string[]): void {
  mkdirSync(ws.memeDir, { recursive: true });
  for (const name of names) writeFileSync(join(ws.memeDir, name + '.png'), '');
}

beforeEach(() => resetChatMemoryProviders());
afterEach(() => resetChatMemoryProviders());

describe('generateWhisperReply —— 第三方 whisper 适配', () => {
  test('声明 whisper：只走它，入参完整，核心附带配图并去掉正文首尾空白', async () => {
    let seen: WhisperProviderInput | undefined;
    const captured: Record<string, unknown>[] = [];
    const provider: ChatMemoryProvider = {
      id: 'say',
      name: 'SAY',
      whisper: (input) => {
        seen = input;
        return { ok: true, text: '  第三方的一句  ' };
      },
    };
    const ctx = fakeCtx('不该用的内置回复', captured);
    const request: WhisperRequest = {
      system: '人设',
      meme: { name: '可爱', desc: '卖萌立绘' },
      preferred: { provider: 'preferred-provider', model: 'preferred-model' },
    };
    const input: WhisperReplyInput = {
      provider,
      ctx,
      request,
      petId: 'pet-2',
      kind: 'whisper',
      timeoutMs: 1_000,
    };

    const result = await generateWhisperReply(input);

    assert.deepEqual(result, { ok: true, text: '第三方的一句', image: '可爱' });
    assert.equal(captured.length, 0, '内置模型不应被调用');
    assert.equal(seen?.ctx, ctx);
    assert.equal(seen?.petId, 'pet-2');
    assert.equal(seen?.kind, 'whisper');
    assert.equal(seen?.system, '人设');
    assert.ok(seen?.instruction.includes('配一张表情包'), '应当收到已解析的最终指令');
    assert.ok(seen?.instruction.includes('可爱'));
    assert.deepEqual(seen?.meme, { name: '可爱', desc: '卖萌立绘' });
    assert.deepEqual(seen?.preferred, { provider: 'preferred-provider', model: 'preferred-model' });
  });

  test('未声明 whisper：使用内置生成，第三方不被调用', async () => {
    const captured: Record<string, unknown>[] = [];
    const provider: ChatMemoryProvider = { id: 'memory-only', name: '只做召回', recall: () => undefined };

    const result = await generateWhisperReply({
      provider,
      ctx: fakeCtx('内置说的', captured),
      request: REQUEST,
      petId: 'main',
      kind: 'manual',
      timeoutMs: 1_000,
    });

    assert.deepEqual(result, { ok: true, text: '内置说的' });
    assert.equal(captured.length, 1);
  });

  test('whisper 抛错：返回 generate-error，带实现 id 与原因，不回落内置', async () => {
    const captured: Record<string, unknown>[] = [];
    const provider: ChatMemoryProvider = {
      id: 'say',
      name: '坏的碎碎念',
      whisper: () => {
        throw new Error('上游挂了');
      },
    };

    const result = await generateWhisperReply({
      provider,
      ctx: fakeCtx('不该用的内置回复', captured),
      request: REQUEST,
      petId: 'main',
      kind: 'manual',
      timeoutMs: 1_000,
    });

    assert.equal(result.ok, false);
    assert.equal(result.ok === false ? result.reason : '', 'generate-error');
    assert.match(result.ok === false ? (result.message ?? '') : '', /生成实现 say 失败：上游挂了/);
    assert.equal(captured.length, 0, '抛错后不应回落内置');
  });

  test('whisper 返回非法形状：返回 generate-error，不回落内置', async () => {
    const captured: Record<string, unknown>[] = [];
    const invalid: unknown[] = [
      null,
      { ok: true, text: '   ' },
      { ok: true, text: 42 },
      { ok: false, reason: 'other' },
      { ok: false, reason: 'generate-error', message: 42 },
    ];
    for (const raw of invalid) {
      const provider: ChatMemoryProvider = {
        id: 'say',
        name: '返回非法的碎碎念',
        whisper: () => raw as never,
      };
      const result = await generateWhisperReply({
        provider,
        ctx: fakeCtx('不该用的内置回复', captured),
        request: REQUEST,
        petId: 'main',
        kind: 'manual',
        timeoutMs: 1_000,
      });
      assert.equal(result.ok, false, JSON.stringify(raw));
      assert.equal(result.ok === false ? result.reason : '', 'generate-error');
      assert.match(result.ok === false ? (result.message ?? '') : '', /非法结果/);
    }
    assert.equal(captured.length, 0, '非法结果不应触发内置生成');
  });

  test('whisper 超时：按注入的上限取消 signal、返回失败，不回落内置', async () => {
    const captured: Record<string, unknown>[] = [];
    let sawAbort = false;
    let seenSignal: AbortSignal | undefined;
    const provider: ChatMemoryProvider = {
      id: 'say',
      name: '永不返回的碎碎念',
      whisper: (_input, signal) => {
        seenSignal = signal;
        signal.addEventListener('abort', () => {
          sawAbort = true;
        });
        return new Promise<never>(() => {});
      },
    };

    const result = await generateWhisperReply({
      provider,
      ctx: fakeCtx('不该用的内置回复', captured),
      request: REQUEST,
      petId: 'main',
      kind: 'manual',
      timeoutMs: 10,
    });

    assert.equal(result.ok, false);
    assert.equal(result.ok === false ? result.reason : '', 'generate-error');
    assert.match(result.ok === false ? (result.message ?? '') : '', /碎碎念生成超时（10ms）/);
    assert.equal(sawAbort, true);
    assert.equal(seenSignal?.aborted, true);
    assert.equal(captured.length, 0, '超时后不应回落内置');
  });
});

describe('publishWhisper —— 第三方 whisper 接线', () => {
  test('成功：第三方只给文字，核心写气泡、配图与语音；不触发 capture，不写聊天记忆', async () => {
    const inputs: WhisperProviderInput[] = [];
    let captureCalls = 0;
    registerChatMemoryProvider({
      id: 'say',
      name: '第三方碎碎念',
      capture: () => {
        captureCalls += 1;
      },
      whisper: (input) => {
        inputs.push(input);
        return { ok: true, text: '这一句' };
      },
    });
    const ws = tempWorkspace({
      ...withProvider('say'),
      memes: { 可爱: '卖萌立绘' },
      voiceEnabled: true,
      voiceWhisperEnabled: true,
    });
    mkdirSync(ws.memeDir, { recursive: true });
    writeFileSync(join(ws.memeDir, '可爱.png'), '');
    const records: WriteRecord[] = [];
    const memory = makeMemory(ws, records);
    try {
      const manual = await memory.publishWhisper('main', '可爱');
      assert.deepEqual(manual, { ok: true, text: '这一句', image: '可爱' });
      assert.deepEqual(records[0], {
        petId: 'main',
        leaf: 'say',
        data: { text: '这一句', image: '可爱', voiceTo: 'desktop' },
      });

      const auto = await memory.publishWhisper('main', undefined, undefined, { kind: 'whisper' });
      assert.deepEqual(auto, { ok: true, text: '这一句' });
      assert.deepEqual(
        inputs.map((item) => item.kind),
        ['manual', 'whisper'],
      );
      assert.deepEqual(inputs[0]?.meme, { name: '可爱', desc: '卖萌立绘' });
      assert.equal(inputs[1]?.meme, undefined);
      assert.equal(captureCalls, 0, '碎碎念成功不触发对话的接收节点');
      assert.equal(existsSync(join(ws.userRoot, 'memory.json')), false, '碎碎念不写对话记忆');
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('publishWhisper：传入截图进入第三方；system 人设不变', async () => {
    const inputs: WhisperProviderInput[] = [];
    registerChatMemoryProvider({
      id: 'say',
      name: '第三方碎碎念',
      whisper: (input) => {
        inputs.push(input);
        return { ok: true, text: '这一句' };
      },
    });
    const ws = tempWorkspace(withProvider('say'));
    try {
      await makeMemory(ws).publishWhisper('main', undefined, undefined, { screenshot: SHOT });
      const input = inputs[0];
      assert.deepEqual(input?.screenshot, SHOT, '截图随请求进入第三方入参');
      assert.ok(input?.instruction.includes('你在主人的屏幕上'), '截图说明要以桌宠视角看主人的屏幕');
      assert.ok(input?.instruction.includes('不要只描述自己'), '截图说明不能只描述自己');
      assert.ok(input?.instruction.includes('如果画面没什么值得说的，就自然说一句日常碎碎念'));
      assert.equal(input?.memeChoices, undefined, '只带截图时不给配图清单');
      assert.ok(!input?.system.includes('【屏幕截图】'), 'system 人设不受本次截图影响');
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('publishWhisper：截图和配图都开时交截断后的候选清单，模型选图由核心采纳', async () => {
    const inputs: WhisperProviderInput[] = [];
    registerChatMemoryProvider({
      id: 'say',
      name: '第三方碎碎念',
      whisper: (input) => {
        inputs.push(input);
        return { ok: true, text: '先摸会儿鱼。\n[图:可爱]' };
      },
    });
    const ws = tempWorkspace({
      ...withProvider('say'),
      whisperImageEnabled: true,
      whisperScreenshotEnabled: true,
      chatImageLimit: 1,
      memes: { 可爱: '卖萌立绘', 摸鱼: '趴着发呆' },
    });
    writeMemes(ws, ['可爱', '摸鱼']);
    const records: WriteRecord[] = [];
    try {
      const result = await makeMemory(ws, records).publishWhisper('main', undefined, undefined, {
        screenshot: SHOT,
      });

      assert.deepEqual(result, { ok: true, text: '先摸会儿鱼。', image: '可爱' });
      assert.deepEqual(records[0]?.data, { text: '先摸会儿鱼。', image: '可爱' });
      const input = inputs[0];
      assert.equal(input?.meme, undefined, '候选清单路线不预选固定配图');
      assert.deepEqual(input?.memeChoices, [{ name: '可爱', desc: '卖萌立绘' }], '清单按 chatImageLimit 截断');
      assert.deepEqual(input?.screenshot, SHOT);
      assert.ok(input?.instruction.includes('- 可爱：卖萌立绘'));
      assert.ok(!input?.instruction.includes('- 摸鱼：趴着发呆'), '不能把全量清单交给模型');
      assert.ok(input?.instruction.includes('[图:名称]'), '应带上配图标记格式');
      assert.ok(input?.instruction.includes('如果画面没什么值得说的，就不再按画面挑配图'));
      assert.ok(!input?.instruction.includes('这次会配一张表情包一起显示'), '路线 2 不预选单张配图');
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('publishWhisper：两个开关都开但本次没有截图时回退固定配图路线', async () => {
    const inputs: WhisperProviderInput[] = [];
    registerChatMemoryProvider({
      id: 'say',
      name: '第三方碎碎念',
      whisper: (input) => {
        inputs.push(input);
        return { ok: true, text: '这一句' };
      },
    });
    const ws = tempWorkspace({
      ...withProvider('say'),
      whisperImageEnabled: true,
      whisperScreenshotEnabled: true,
      memes: { 可爱: '卖萌立绘' },
    });
    writeMemes(ws, ['可爱']);
    try {
      const result = await makeMemory(ws).publishWhisper('main');
      assert.deepEqual(result, { ok: true, text: '这一句', image: '可爱' });
      const input = inputs[0];
      assert.deepEqual(input?.meme, { name: '可爱', desc: '卖萌立绘' });
      assert.equal(input?.memeChoices, undefined);
      assert.equal(input?.screenshot, undefined);
      assert.ok(input?.instruction.includes('请让这句话和这张图的情绪/场景自然契合'));
      assert.ok(!input?.instruction.includes('【屏幕截图】'), '回退路线不带截图说明');
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('publishWhisper：只开配图时仍走旧的随机抽图路线', async () => {
    const inputs: WhisperProviderInput[] = [];
    registerChatMemoryProvider({
      id: 'say',
      name: '第三方碎碎念',
      whisper: (input) => {
        inputs.push(input);
        return { ok: true, text: '这一句' };
      },
    });
    const ws = tempWorkspace({
      ...withProvider('say'),
      whisperImageEnabled: true,
      whisperScreenshotEnabled: false,
      memes: { 可爱: '卖萌立绘' },
    });
    writeMemes(ws, ['可爱']);
    try {
      const result = await makeMemory(ws).publishWhisper('main');
      assert.deepEqual(result, { ok: true, text: '这一句', image: '可爱' });
      const input = inputs[0];
      assert.deepEqual(input?.meme, { name: '可爱', desc: '卖萌立绘' });
      assert.equal(input?.memeChoices, undefined);
      assert.equal(input?.screenshot, undefined);
      assert.ok(!input?.instruction.includes('【屏幕截图】'));
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('publishWhisper：手动指定固定配图优先，两个开关都开也不送截图', async () => {
    const inputs: WhisperProviderInput[] = [];
    registerChatMemoryProvider({
      id: 'say',
      name: '第三方碎碎念',
      whisper: (input) => {
        inputs.push(input);
        return { ok: true, text: '这一句' };
      },
    });
    const ws = tempWorkspace({
      ...withProvider('say'),
      whisperImageEnabled: true,
      whisperScreenshotEnabled: true,
      memes: { 可爱: '卖萌立绘', 摸鱼: '趴着发呆' },
    });
    writeMemes(ws, ['可爱', '摸鱼']);
    try {
      const result = await makeMemory(ws).publishWhisper('main', '摸鱼', undefined, { screenshot: SHOT });
      assert.deepEqual(result, { ok: true, text: '这一句', image: '摸鱼' });
      const input = inputs[0];
      assert.deepEqual(input?.meme, { name: '摸鱼', desc: '趴着发呆' });
      assert.equal(input?.memeChoices, undefined);
      assert.equal(input?.screenshot, undefined, '固定配图路线忽略截图');
      assert.ok(input?.instruction.includes('摸鱼（趴着发呆）'));
      assert.ok(!input?.instruction.includes('【屏幕截图】'));
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('publishWhisper：独立模式内存截图进入内置生成，不写聊天记忆', async () => {
    const captured: Record<string, unknown>[] = [];
    const ws = tempWorkspace({ whisperImageEnabled: false });
    try {
      const result = await makeMemory(ws, [], fakeCtx('看见啦', captured)).publishWhisper(
        'main',
        undefined,
        undefined,
        { screenshotImage: INLINE },
      );

      assert.deepEqual(result, { ok: true, text: '看见啦' });
      const options = captured[0] ?? {};
      assert.deepEqual(options.inlineImage, INLINE);
      const messages = options.messages as Array<{ content: Array<Record<string, unknown>> }>;
      assert.equal(messages[0]?.content.length, 1);
      assert.deepEqual(messages[0]?.content[0], {
        type: 'text',
        text: whisperInstructionOf({ screenshotImage: INLINE }),
      });
      assert.equal(existsSync(join(ws.userRoot, 'memory.json')), false, '碎碎念不写对话记忆');
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('publishWhisper：独立模式内存截图与配图同开时交截断后的候选清单', async () => {
    const captured: Record<string, unknown>[] = [];
    const ws = tempWorkspace({
      whisperImageEnabled: true,
      chatImageLimit: 1,
      memes: { 可爱: '卖萌立绘', 摸鱼: '趴着发呆' },
    });
    writeMemes(ws, ['可爱', '摸鱼']);
    try {
      const result = await makeMemory(ws, [], fakeCtx('这一句', captured)).publishWhisper(
        'main',
        undefined,
        undefined,
        { screenshotImage: INLINE },
      );

      assert.deepEqual(result, { ok: true, text: '这一句' });
      const options = captured[0] ?? {};
      assert.deepEqual(options.inlineImage, INLINE);
      const messages = options.messages as Array<{ content: Array<Record<string, unknown>> }>;
      const instruction = String(messages[0]?.content[0]?.text ?? '');
      assert.ok(instruction.includes('- 可爱：卖萌立绘'));
      assert.ok(!instruction.includes('- 摸鱼：趴着发呆'), '不能把全量清单交给模型');
      assert.ok(instruction.includes('[图:名称]'));
      assert.ok(instruction.includes('如果画面没什么值得说的，就不再按画面挑配图'));
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('publishWhisper：第三方 whisper 不接收独立模式内存截图，提示词不出现截图段', async () => {
    const inputs: WhisperProviderInput[] = [];
    registerChatMemoryProvider({
      id: 'say',
      name: '第三方碎碎念',
      whisper: (input) => {
        inputs.push(input);
        return { ok: true, text: '这一句' };
      },
    });
    const ws = tempWorkspace(withProvider('say'));
    try {
      await makeMemory(ws).publishWhisper('main', undefined, undefined, { screenshotImage: INLINE });
      assert.equal(inputs[0]?.screenshot, undefined);
      assert.ok(!inputs[0]?.instruction.includes('【屏幕截图】'));
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('失败：第三方 whisper 抛错时返回 generate-error，不写气泡也不回落内置', async () => {
    registerChatMemoryProvider({
      id: 'say',
      name: '坏的碎碎念',
      whisper: () => {
        throw new Error('上游挂了');
      },
    });
    const ws = tempWorkspace(withProvider('say'));
    const records: WriteRecord[] = [];
    const captured: Record<string, unknown>[] = [];
    try {
      const result = await makeMemory(ws, records, fakeCtx('不该用的内置回复', captured)).publishWhisper('main');
      assert.equal(result.ok, false);
      assert.equal(result.ok === false ? result.reason : '', 'generate-error');
      assert.match(result.ok === false ? (result.message ?? '') : '', /上游挂了/);
      assert.deepEqual(records, []);
      assert.equal(captured.length, 0);
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });

  test('梦话：不经过第三方 whisper，仍使用内置生成', async () => {
    let whisperCalls = 0;
    registerChatMemoryProvider({
      id: 'say',
      name: '第三方碎碎念',
      whisper: () => {
        whisperCalls += 1;
        return { ok: true, text: '不该出现的碎碎念' };
      },
    });
    const ws = tempWorkspace(withProvider('say'));
    const records: WriteRecord[] = [];
    try {
      const ok = await makeMemory(ws, records, fakeCtx('呼噜')).publishSleepTalk('main');
      assert.equal(ok, true);
      assert.equal(whisperCalls, 0);
      assert.deepEqual(records, [{ petId: 'main', leaf: 'say', data: { text: '呼噜', anim: false } }]);
    } finally {
      rmSync(ws.dir, { recursive: true, force: true });
    }
  });
});
