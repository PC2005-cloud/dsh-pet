/**
 * 会话交互路由（src/host/routes/interaction.ts）中 /whisper 的契约测试：
 * ?image= 透传给生成函数、?surface= 落成 voiceTo、缺省不带、失败 reason 原样透出。
 * 锁 / 投喂 / 清气泡三个分支各有自己的覆盖，这里只钉住 /whisper 这一条链路。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { PetImageData, PetImageRef, PetImageSink } from '../image-attachment.ts';
import { handleInteractionRoutes } from './interaction.ts';
import type { GeneratedReply, PetRouteDeps, RouteInput } from './types.ts';

/** 造一份只满足 /whisper 分支的依赖：宠物定位恒命中，生成行为由调用方给。 */
function harness(
  whisper: (petId: string, image?: string) => Promise<GeneratedReply>,
  opts: { sink?: PetImageSink; standalone?: boolean } = {},
) {
  const calls: {
    petId: string;
    image?: string;
    voiceTo?: string;
    kind?: string;
    screenshot?: PetImageRef;
    screenshotImage?: PetImageData;
  }[] = [];
  const warnings: string[] = [];
  const deps = {
    requirePet: () => ({ ok: true, petId: 'main', entry: 'main', conf: {}, pet: {} }),
    log: { warn: (message: string) => warnings.push(message) },
    optionalService: (name: string) =>
      name === 'attachments' ? opts.sink : name === 'standaloneAi' && opts.standalone === true ? {} : undefined,
    publishWhisper: (
      petId: string,
      image?: string,
      voiceTo?: string,
      options: { kind?: string; screenshot?: PetImageRef; screenshotImage?: PetImageData } = {},
    ) => {
      calls.push({
        petId,
        image,
        voiceTo,
        kind: options.kind,
        screenshot: options.screenshot,
        ...(options.screenshotImage === undefined ? {} : { screenshotImage: options.screenshotImage }),
      });
      return whisper(petId, image);
    },
  } as unknown as PetRouteDeps;
  const call = (query: string, body?: string) =>
    handleInteractionRoutes(deps, {
      url: new URL('http://127.0.0.1/dsh-pet-7340/whisper' + query),
      rest: 'whisper',
      method: 'POST',
      ...(body === undefined ? {} : { body }),
    } as RouteInput);
  return { calls, call, warnings };
}

describe('handleInteractionRoutes —— /whisper 的 voiceTo（谁点的谁念）', () => {
  test('surface=web / desktop 原样落到 voiceTo', async () => {
    const web = harness(async () => ({ ok: true, text: '好' }));
    await web.call('?pet=main&surface=web');
    assert.equal(web.calls[0]?.voiceTo, 'web');

    const desktop = harness(async () => ({ ok: true, text: '好' }));
    await desktop.call('?pet=main&surface=desktop');
    assert.equal(desktop.calls[0]?.voiceTo, 'desktop');
  });

  test('surface=both / any 不足以指定一端 → 不传，交给 display 推导', async () => {
    for (const want of ['both', 'any']) {
      const probe = harness(async () => ({ ok: true, text: '好' }));
      await probe.call('?pet=main&surface=' + want);
      assert.equal(probe.calls[0]?.voiceTo, undefined, `surface=${want} 不该指定成一端`);
    }
  });
});

describe('handleInteractionRoutes —— /whisper 的指定配图', () => {
  test('带 ?image=：图名原样交给生成函数，成功应答照旧带回文本与图', async () => {
    const { calls, call } = harness(async (_petId, image) => ({ ok: true, text: '好呀', image }));
    const result = await call('?pet=main&image=' + encodeURIComponent('大的要来啦'));
    assert.deepEqual(
      calls,
      [{ petId: 'main', image: '大的要来啦', voiceTo: undefined, kind: undefined, screenshot: undefined }],
      '图名必须原样透传，不解码错位',
    );
    assert.equal((result as { obj: { image?: string } }).obj.image, '大的要来啦');
  });

  test('不带 ?image=：生成函数收到 undefined（随机/纯文本那条老路径）', async () => {
    const { calls, call } = harness(async () => ({ ok: true, text: '好呀' }));
    await call('?pet=main');
    assert.deepEqual(calls, [
      { petId: 'main', image: undefined, voiceTo: undefined, kind: undefined, screenshot: undefined },
    ]);
  });

  test('图不在池内：unknown-image 原样透出，不糊成 generate-error', async () => {
    const { call } = harness(async () => ({ ok: false, reason: 'unknown-image', message: '表情包不在池内：查无此图' }));
    const result = await call('?pet=main&image=' + encodeURIComponent('查无此图'));
    const body = (result as { status: number; obj: { ok: boolean; reason?: string } }).obj;
    assert.equal((result as { status: number }).status, 200, '业务失败沿用「HTTP 200 + 失败实体」');
    assert.equal(body.ok, false);
    assert.equal(body.reason, 'unknown-image', '调用方按 reason 分支，不能被归一化掉');
  });
});

describe('handleInteractionRoutes —— /whisper 的来源参数', () => {
  test('kind=whisper 原样透传；缺省或 manual 交给生成层默认的手动语义', async () => {
    const auto = harness(async () => ({ ok: true, text: '好' }));
    await auto.call('?pet=main&kind=whisper');
    assert.equal(auto.calls[0]?.kind, 'whisper');

    for (const query of ['?pet=main', '?pet=main&kind=manual', '?pet=main&kind=unknown']) {
      const manual = harness(async () => ({ ok: true, text: '好' }));
      await manual.call(query);
      assert.equal(manual.calls[0]?.kind, undefined, query + ' 不应被当成周期来源');
    }
  });
});

describe('handleInteractionRoutes —— /whisper 的截图附件', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
  const SHOT: PetImageRef = {
    attachmentId: 'sha256:' + 'b'.repeat(64),
    mediaType: 'image/png',
    bytes: 8,
    width: 8,
    height: 8,
  };
  const screenshotBody = JSON.stringify({ attachment: { mediaType: 'image/png', data: PNG } });

  test('附件合法：保存后把图片引用与 kind 一起交给生成函数', async () => {
    const saved: { data: Uint8Array; mediaType: string }[] = [];
    const sink: PetImageSink = {
      imageLimits: { maxImageBytes: 1024 },
      saveImages: async (inputs) => {
        saved.push(...inputs);
        return [SHOT];
      },
    };
    const { calls, call, warnings } = harness(async () => ({ ok: true, text: '看见啦' }), { sink });
    const result = await call('?pet=main&surface=web&kind=whisper', screenshotBody);

    assert.equal((result as { status: number }).status, 200);
    assert.equal((result as { obj: { ok: boolean } }).obj.ok, true);
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.mediaType, 'image/png');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.screenshot, SHOT);
    assert.equal(calls[0]?.kind, 'whisper');
    assert.equal(calls[0]?.voiceTo, 'web');
    assert.deepEqual(warnings, []);
  });

  test('附件不可用：记录警告并照常按无图生成，不丢这句碎碎念', async () => {
    const { calls, call, warnings } = harness(async () => ({ ok: true, text: '纯文本也照说' }));
    const result = await call('?pet=main', screenshotBody);

    assert.equal((result as { status: number }).status, 200);
    assert.equal((result as { obj: { ok: boolean } }).obj.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.screenshot, undefined);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /碎碎念截图不可用，本次不带截图继续/);
  });

  test('独立模式无附件服务：截图作为内存数据透传，不调用附件保存', async () => {
    const { calls, call, warnings } = harness(async () => ({ ok: true, text: '看见啦' }), { standalone: true });
    const result = await call('?pet=main&surface=web&kind=whisper', screenshotBody);

    assert.equal((result as { status: number }).status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.screenshot, undefined);
    assert.deepEqual(calls[0]?.screenshotImage, { mediaType: 'image/png', data: PNG });
    assert.deepEqual(warnings, []);
  });

  test('请求体不是合法 JSON：按协议错误返回，不调用生成函数', async () => {
    const { calls, call } = harness(async () => ({ ok: true, text: '不该生成' }));
    const result = await call('?pet=main', '{');

    assert.equal((result as { status: number }).status, 400);
    assert.equal((result as { obj: { reason?: string } }).obj.reason, 'invalid-json');
    assert.equal(calls.length, 0);
  });
});
