/**
 * `POST /glance` 契约测试：图片准入、manual/auto 的睡觉规则、[SKIP] 透传与并发去重。
 *
 * 直接测导出的路由处理函数，不走 apply()；最小依赖桩同时钉住顺序不变量：
 * 睡着时自动与手动都不看屏幕——不落图、不生成、不叫醒。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { GlanceGenerateResult, GlanceTrigger } from '../glance.ts';
import type { PetImageRef, PetImageSink } from '../image-attachment.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import { handleGlanceRoutes } from './glance.ts';

/** 最小 PNG 头：8 字节，足够走完准入。 */
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BASE64 = PNG_BYTES.toString('base64');

interface HarnessOptions {
  readonly sink?: PetImageSink;
  readonly sleeping?: boolean;
  readonly petId?: string;
  readonly result?: GlanceGenerateResult;
  readonly publish?: (
    petId: string,
    image: PetImageRef,
    trigger: GlanceTrigger,
    shot?: string,
  ) => Promise<GlanceGenerateResult>;
  readonly userRoot?: string;
  readonly attachments?: PetImageSink;
}

interface Harness {
  readonly deps: PetRouteDeps;
  readonly calls: { petId: string; image: PetImageRef; trigger: GlanceTrigger; shot?: string }[];
  readonly wakes: string[];
  readonly sleeping: () => boolean;
}

/** 造最小路由依赖；只有 glance 分支用到的成员是真的，其余按接口形状占位。 */
function makeHarness(options: HarnessOptions = {}): Harness {
  const calls: Harness['calls'] = [];
  const wakes: string[] = [];
  let asleep = options.sleeping === true;
  const petId = options.petId ?? 'main';
  // 每个 harness 一个临时数据根，默认关掉工作区归档（需要归档的用例自己配 save）。
  const userRoot = options.userRoot ?? mkdtempSync(join(tmpdir(), 'dsh-pet-glance-'));
  if (options.userRoot === undefined) {
    writeFileSync(join(userRoot, 'screen-watch.json'), JSON.stringify({ save: { enabled: false } }));
  }
  const deps = {
    configPaths: {},
    userRoot,
    log: { error: () => {}, info: () => {}, warn: () => {}, debug: () => {} },
    requirePet: () => ({ ok: true, petId, entry: 'main', conf: {} }),
    sleep: {
      sleeping: () => asleep,
      wake: (id: string) => {
        wakes.push(id);
        asleep = false;
        return true;
      },
    },
    optionalService: (name: string) =>
      name === 'attachments' ? (options.attachments ?? options.sink) : undefined,
    publishGlance: async (id: string, image: PetImageRef, trigger: GlanceTrigger, shot?: string) => {
      calls.push({ petId: id, image, trigger, ...(shot === undefined ? {} : { shot }) });
      if (options.publish) return options.publish(id, image, trigger, shot);
      return options.result ?? { ok: true as const, text: '在忙呢？' };
    },
  } as unknown as PetRouteDeps;
  return { deps, calls, wakes, sleeping: () => asleep };
}

/** 造附件服务桩。 */
function makeSink(): { sink: PetImageSink; saved: { data: Uint8Array; mediaType: string }[] } {
  const saved: { data: Uint8Array; mediaType: string }[] = [];
  const sink: PetImageSink = {
    imageLimits: { maxImageBytes: 1024 },
    saveImages: async (inputs) => {
      saved.push(...inputs);
      return inputs.map((input) => ({
        attachmentId: 'sha256:' + 'b'.repeat(64),
        mediaType: input.mediaType,
        bytes: input.data.length,
        width: 8,
        height: 8,
      }));
    },
  };
  return { sink, saved };
}

function makeSinkWith(overrides: Partial<PetImageSink>): { sink: PetImageSink; saved: { data: Uint8Array; mediaType: string }[] } {
  const base = makeSink();
  return { sink: { ...base.sink, ...overrides }, saved: base.saved };
}

/** 一次 POST /glance 调用；surface 由 requirePet 桩决定。 */
function postGlance(query: string, body: unknown): RouteInput {
  return {
    url: new URL('http://127.0.0.1/dsh-pet-7340/glance?' + query),
    rest: 'glance',
    method: 'POST',
    body: JSON.stringify(body),
  };
}

/** 一次 GET /glance-shot 调用。 */
function getShot(name: string, method = 'GET'): RouteInput {
  return {
    url: new URL('http://127.0.0.1/dsh-pet-7340/glance-shot?name=' + encodeURIComponent(name)),
    rest: 'glance-shot',
    method,
  };
}

const SHOT = { attachment: { mediaType: 'image/png', data: PNG_BASE64 } };

/** 从 RouteResult 里取 JSON 体（断言用）。 */
function jsonBody(result: Awaited<ReturnType<typeof handleGlanceRoutes>>): Record<string, unknown> {
  assert.equal(result?.kind, 'json');
  return (result as { obj: Record<string, unknown> }).obj;
}

describe('POST /glance', () => {
  test('manual：图片落盘 → publishGlance 收到引用与 manual → 返回文本', async () => {
    const { sink, saved } = makeSink();
    const h = makeHarness({ sink });
    const body = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=manual', SHOT)));
    assert.deepEqual(body, { ok: true, text: '在忙呢？' });
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.mediaType, 'image/png');
    assert.deepEqual([...saved[0]!.data], [...PNG_BYTES]);
    assert.deepEqual(h.calls.map((c) => [c.petId, c.trigger]), [['main', 'manual']]);
    assert.equal(h.calls[0]?.image.attachmentId, 'sha256:' + 'b'.repeat(64));
    assert.deepEqual(h.wakes, []);
  });

  test('trigger 缺省按 manual 处理（主人显式入口不能因为漏参被迫保持安静）', async () => {
    const h = makeHarness({ sink: makeSink().sink });
    const body = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop', SHOT)));
    assert.equal(body.ok, true);
    assert.equal(h.calls[0]?.trigger, 'manual');
  });

  test('auto：模型 SKIP → 响应 {ok:true,skipped:true}，不伪造文本', async () => {
    const h = makeHarness({ sink: makeSink().sink, result: { ok: true, skipped: true } });
    const body = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=auto', SHOT)));
    assert.deepEqual(body, { ok: true, skipped: true });
    assert.equal(h.calls[0]?.trigger, 'auto');
  });

  test('auto 且桌宠在睡：直接 sleeping，不落图、不生成、不叫醒', async () => {
    const { sink, saved } = makeSink();
    const h = makeHarness({ sink, sleeping: true });
    const body = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=auto', SHOT)));
    assert.equal(body.ok, false);
    assert.equal(body.reason, 'sleeping');
    assert.equal(h.calls.length, 0);
    assert.equal(saved.length, 0);
    assert.deepEqual(h.wakes, []);
  });

  test('manual 且桌宠在睡：同样拒绝 sleeping，不落图、不生成、不叫醒', async () => {
    const { sink, saved } = makeSink();
    const h = makeHarness({ sink, sleeping: true });
    const body = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=manual', SHOT)));
    assert.equal(body.ok, false);
    assert.equal(body.reason, 'sleeping');
    assert.equal(h.calls.length, 0);
    assert.equal(saved.length, 0);
    assert.deepEqual(h.wakes, []);
    assert.equal(h.sleeping(), true);
  });

  test('trigger 非法 / 缺 attachment / 错误方法 → 直接拒绝', async () => {
    const h = makeHarness({ sink: makeSink().sink });
    const badTrigger = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=cheat', SHOT)));
    assert.equal(badTrigger.reason, 'bad-request');

    const noShot = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=manual', {})));
    assert.equal(noShot.reason, 'bad-request');

    const wrongMethod = await handleGlanceRoutes(h.deps, {
      url: new URL('http://127.0.0.1/dsh-pet-7340/glance?pet=main&surface=desktop'),
      rest: 'glance',
      method: 'GET',
    });
    assert.equal(wrongMethod?.kind, 'json');
    assert.equal((wrongMethod as { status?: number }).status, 405);
    assert.equal(h.calls.length, 0);
  });

  test('没有附件服务 → bad-request，不调用 publishGlance', async () => {
    const h = makeHarness({ sink: undefined });
    const body = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=manual', SHOT)));
    assert.equal(body.reason, 'bad-request');
    assert.match(String(body.message), /不支持图片/);
    assert.equal(h.calls.length, 0);
  });

  test('生成失败：reason 原样透传', async () => {
    const h = makeHarness({
      sink: makeSink().sink,
      result: { ok: false, reason: 'provider-missing', message: '当前对话未配置模型' },
    });
    const body = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=manual', SHOT)));
    assert.deepEqual(body, { ok: false, reason: 'provider-missing', message: '当前对话未配置模型' });
  });

  test('同一只宠物正在看时并发请求 → glance-busy，只生成一次', async () => {
    let release!: (value: GlanceGenerateResult) => void;
    const gate = new Promise<GlanceGenerateResult>((resolve) => {
      release = resolve;
    });
    const h = makeHarness({
      sink: makeSink().sink,
      petId: 'concurrent-pet',
      publish: () => gate,
    });
    const first = handleGlanceRoutes(h.deps, postGlance('pet=concurrent-pet&surface=desktop&trigger=manual', SHOT));
    // 让第一条请求先走到 publishGlance（图片准入是异步的）。
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = jsonBody(
      await handleGlanceRoutes(h.deps, postGlance('pet=concurrent-pet&surface=desktop&trigger=manual', SHOT)),
    );
    assert.equal(second.ok, false);
    assert.equal(second.reason, 'glance-busy');
    release({ ok: true, text: '看清了' });
    const firstBody = jsonBody(await first);
    assert.deepEqual(firstBody, { ok: true, text: '看清了' });
    assert.equal(h.calls.length, 1);
  });

  test('用完即删：glance 结束后调用附件服务的 imageHostPath 并删掉这个对象', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-att-'));
    const objectPath = join(dir, 'object-noext');
    writeFileSync(objectPath, 'stored-image-bytes');
    const { sink } = makeSinkWith({ imageHostPath: () => objectPath });
    const h = makeHarness({ sink });
    const body = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=manual', SHOT)));
    assert.equal(body.ok, true);
    assert.equal(existsSync(objectPath), false, 'DSH 附件库里的临时对象应被删掉');
  });

  test('工作区归档：save.enabled 时把截图按时间另存到配置目录，文件名带 manual', async () => {
    const userRoot = mkdtempSync(join(tmpdir(), 'dsh-pet-root-'));
    const shotsDir = join(tmpdir(), 'dsh-pet-shots-' + Date.now());
    writeFileSync(
      join(userRoot, 'screen-watch.json'),
      JSON.stringify({ save: { enabled: true, dir: shotsDir } }),
    );
    const h = makeHarness({ sink: makeSink().sink, userRoot });
    const body = jsonBody(await handleGlanceRoutes(h.deps, postGlance('pet=main&surface=desktop&trigger=manual', SHOT)));
    assert.equal(body.ok, true);
    const files = readdirSync(shotsDir).filter((name) => name.includes('_manual.'));
    assert.equal(files.length, 1);
    assert.match(files[0]!, /^\d{4}-\d{2}-\d{2}_\d{6}_manual\.png$/);
    assert.deepEqual([...readFileSync(join(shotsDir, files[0]!))], [...PNG_BYTES]);
    assert.equal(h.calls[0]?.shot, files[0], 'publishGlance 应收到归档文件名，写消息历史回看用');

    // GET /glance-shot 能按归档名取回这张图
    const served = await handleGlanceRoutes(h.deps, getShot(files[0]!));
    assert.equal(served?.kind, 'file');
    assert.equal((served as { file?: string }).file, join(shotsDir, files[0]!));
    assert.equal((served as { contentType?: string }).contentType, 'image/png');
  });

  test('GET /glance-shot：非法名/不存在 → 404，POST → 405', async () => {
    const h = makeHarness({ sink: makeSink().sink });
    const bad = await handleGlanceRoutes(h.deps, getShot('../screen-watch.json'));
    assert.equal(bad?.kind, 'text');
    assert.equal((bad as { status?: number }).status, 404);
    const missing = await handleGlanceRoutes(h.deps, getShot('2026-12-31_000000_auto.jpg'));
    assert.equal((missing as { status?: number }).status, 404);
    const wrongMethod = await handleGlanceRoutes(h.deps, getShot('2026-12-31_000000_auto.jpg', 'POST'));
    assert.equal(wrongMethod?.kind, 'json');
    assert.equal((wrongMethod as { status?: number }).status, 405);
  });
});
