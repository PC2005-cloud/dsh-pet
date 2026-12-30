/**
 * 缺失动画下载：用户目录与包内目录的合并检查、只补缺失且不覆盖、版本后缀、单飞与失败分类。
 *
 * 用真实 tar 在临时目录生成归档，fetch 全部用手写替身，不访问网络。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { c as createTar } from 'tar';
import {
  collectAnimationNames,
  createAnimationDownload,
  fullPackageVersion,
  type AnimationDownloadDeps,
} from './animation-download.ts';

/** 测试用默认配置：3 个动画名。 */
const FIXTURE_ANIMATIONS = {
  idle: ['待机呼吸休闲'],
  turn: ['东张西望'],
  drag: [],
  clicks: ['点击回应-开心跃动'],
  moves: { default: {}, actions: [] },
  categories: [],
  events: {},
};

const ALL_NAMES = ['待机呼吸休闲', '东张西望', '点击回应-开心跃动'];

interface Fixture {
  readonly deps: AnimationDownloadDeps;
  readonly userDir: string;
  readonly bundleDir: string;
}

/** 建临时包目录、用户目录和默认配置；每个用例独立。 */
function makeFixture(t: TestContext, fetchImpl: typeof fetch, version = '0.4.14-no-anim.1'): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-anim-download-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const defaultFile = join(root, 'default.jsonc');
  writeFileSync(defaultFile, JSON.stringify({ animations: FIXTURE_ANIMATIONS }));
  const packageRoot = join(root, 'installed');
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ name: 'dsh-pet', version }));
  const userBase = join(root, 'user', 'main-animation');
  const packageBase = join(packageRoot, 'assets');
  const deps: AnimationDownloadDeps = {
    configPaths: { defaultFile, userFile: join(root, 'main-config.jsonc'), petDir: join(root, 'pet') },
    packageRoot,
    userRootFor: (ext) => join(userBase, ext === '.mov' ? 'mov' : 'webm'),
    assetRootFor: (ext) => join(packageBase, ext === '.mov' ? 'mov' : 'webm'),
    log: {},
    fetchImpl,
  };
  return { deps, userDir: join(userBase, 'webm'), bundleDir: join(packageBase, 'webm') };
}

/** 记录 URL 并按回调响应的 fetch 替身。 */
function recordedFetch(respond: () => Response | Promise<Response>): {
  fetchImpl: typeof fetch;
  calls: string[];
} {
  const calls: string[] = [];
  const impl = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return respond();
  }) as unknown as typeof fetch;
  return { fetchImpl: impl, calls };
}

/** 把一组包内文件压成 gzip tar（顶层目录是 package/）。 */
function buildArchive(files: Record<string, string>): Buffer {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-anim-archive-test-'));
  try {
    for (const [relative, content] of Object.entries(files)) {
      const path = join(root, relative);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    const archive = join(root, 'fixture.tgz');
    createTar({ cwd: root, gzip: true, file: archive, sync: true }, ['package']);
    return readFileSync(archive);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** 造一个含指定动画的 npm 整包（外加不应被解出的代码与图片）。 */
function animationArchive(names: readonly string[]): Buffer {
  const files: Record<string, string> = {
    'package/index.js': 'code',
    'package/assets/pic/logo.png': 'image',
  };
  for (const name of names) files[`package/assets/webm/${name}.webm`] = `tar:${name}`;
  return buildArchive(files);
}

describe('collectAnimationNames —— 默认配置里的全部动画名', () => {
  test('各池、移动动作、分类、事件、睡觉与玩法都取到；重复去重，非动画字段不取', () => {
    const sample = {
      idle: ['待机呼吸休闲'],
      turn: ['东张西望'],
      drag: ['被鼠标拖拽悬空反馈'],
      clicks: ['点击回应-开心跃动', '点击回应-开心跃动'],
      impacts: ['碰撞回应-眩晕扶额'],
      moves: { default: { minDist: 60 }, actions: [{ name: '螃蟹走路' }, { name: '原地漂浮踏步' }] },
      categories: [
        { id: '小动作', weight: 20, actions: ['悠闲哼歌', '放松'] },
        { id: '玩耍', weight: 20, actions: [] },
      ],
      events: { balance: ['余额-钱袋满溢', ['余额-金袋叮当']], workStatus: ['工作状态-思考冒泡'] },
      sleep: [{ start: ['睡觉-开始'], loop: ['睡觉-循环'], end: ['睡觉-起来'] }],
      baifan: ['开心小跑', '侧身急躁跑', '期待开饭', '吃饭·碗饭', '吃饭团'],
    };
    const names = collectAnimationNames(sample);
    assert.equal(names.length, 20, '重复的点击回应只保留一次，category id 不算动画名');
    for (const expected of [
      '待机呼吸休闲',
      '被鼠标拖拽悬空反馈',
      '碰撞回应-眩晕扶额',
      '螃蟹走路',
      '悠闲哼歌',
      '余额-金袋叮当',
      '工作状态-思考冒泡',
      '睡觉-起来',
      '吃饭团',
    ]) {
      assert.ok(names.includes(expected), `应包含 ${expected}`);
    }
    assert.equal(names.includes('小动作'), false, '分类展示名不是动画名');
  });
});

describe('fullPackageVersion —— 无动画版本的完整包版本还原', () => {
  test('完整版原样，无动画默认版去掉后缀，带序号版同样去掉', () => {
    assert.equal(fullPackageVersion('0.4.14'), '0.4.14');
    assert.equal(fullPackageVersion('0.4.14-no-anim'), '0.4.14');
    assert.equal(fullPackageVersion('0.4.14-no-anim.2'), '0.4.14');
  });
});

describe('createAnimationDownload —— 已完整时不联网', () => {
  test('完整版包内已有全部动画 → already-complete，没有请求', async (t) => {
    const fetch = recordedFetch(() => new Response('', { status: 500 }));
    const { deps, bundleDir } = makeFixture(t, fetch.fetchImpl);
    mkdirSync(bundleDir, { recursive: true });
    for (const name of ALL_NAMES) writeFileSync(join(bundleDir, `${name}.webm`), 'bundled');

    const outcome = await createAnimationDownload(deps).download();

    assert.deepEqual(outcome, { ok: true, status: 'already-complete', written: 0 });
    assert.deepEqual(fetch.calls, [], '完整版包内已满足，用户目录为空也不得下载');
  });

  test('用户目录和包内目录合起来齐全 → 不联网', async (t) => {
    const fetch = recordedFetch(() => new Response('', { status: 500 }));
    const { deps, userDir, bundleDir } = makeFixture(t, fetch.fetchImpl);
    mkdirSync(userDir, { recursive: true });
    mkdirSync(bundleDir, { recursive: true });
    writeFileSync(join(userDir, `${ALL_NAMES[0]}.webm`), 'user');
    writeFileSync(join(bundleDir, `${ALL_NAMES[1]}.webm`), 'bundled');
    writeFileSync(join(bundleDir, `${ALL_NAMES[2]}.webm`), 'bundled');

    const outcome = await createAnimationDownload(deps).download();

    assert.deepEqual(outcome, { ok: true, status: 'already-complete', written: 0 });
    assert.deepEqual(fetch.calls, [], '合起来齐全就不该下载');
  });
});

describe('createAnimationDownload —— 缺失时补齐', () => {
  test('只写缺失文件：保留用户同名文件，不写包内其它目录，版本剥离后缀', async (t) => {
    const archive = animationArchive(ALL_NAMES);
    const fetch = recordedFetch(() => new Response(archive, { status: 200 }));
    const { deps, userDir, bundleDir } = makeFixture(t, fetch.fetchImpl);
    mkdirSync(userDir, { recursive: true });
    writeFileSync(join(userDir, `${ALL_NAMES[0]}.webm`), 'user-custom');

    const outcome = await createAnimationDownload(deps).download();

    assert.deepEqual(outcome, { ok: true, status: 'downloaded', written: 2 });
    assert.deepEqual(fetch.calls, ['https://registry.npmjs.org/dsh-pet/-/dsh-pet-0.4.14.tgz']);
    assert.equal(readFileSync(join(userDir, `${ALL_NAMES[0]}.webm`), 'utf8'), 'user-custom', '同名用户文件不得覆盖');
    assert.equal(readFileSync(join(userDir, `${ALL_NAMES[1]}.webm`), 'utf8'), `tar:${ALL_NAMES[1]}`);
    assert.equal(readFileSync(join(userDir, `${ALL_NAMES[2]}.webm`), 'utf8'), `tar:${ALL_NAMES[2]}`);
    assert.deepEqual(
      readdirSync(userDir).sort(),
      ALL_NAMES.map((name) => `${name}.webm`).sort(),
      '用户目录不得出现包内代码或图片',
    );
    assert.equal(existsSync(bundleDir), false, '下载不得写入包内素材目录');
  });

  test('并发调用只发一次请求，共享结果；完成后第三次调用直接是已完整', async (t) => {
    const archive = animationArchive(ALL_NAMES);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      await gate;
      return new Response(archive, { status: 200 });
    }) as unknown as typeof fetch;
    const { deps } = makeFixture(t, fetchImpl);
    const service = createAnimationDownload(deps);

    const first = service.download();
    const second = service.download();
    assert.equal(calls, 1, '并发调用必须共享同一次下载');
    release();
    const [a, b] = await Promise.all([first, second]);

    assert.deepEqual(a, { ok: true, status: 'downloaded', written: 3 });
    assert.deepEqual(b, a);
    assert.equal(calls, 1);
    assert.deepEqual(await service.download(), { ok: true, status: 'already-complete', written: 0 });
    assert.equal(calls, 1, '已完整后不得再次下载');
  });
});

describe('createAnimationDownload —— 失败分类', () => {
  test('下载非 2xx → download-failed，不创建用户动画目录', async (t) => {
    const fetch = recordedFetch(() => new Response('', { status: 404 }));
    const { deps, userDir } = makeFixture(t, fetch.fetchImpl);

    const outcome = await createAnimationDownload(deps).download();

    assert.deepEqual(outcome, { ok: false, reason: 'download-failed', message: '动画包下载失败' });
    assert.equal(fetch.calls.length, 1);
    assert.equal(existsSync(userDir), false);
  });

  test('包内缺应有动画 → install-failed', async (t) => {
    const archive = animationArchive(ALL_NAMES.slice(0, 2));
    const fetch = recordedFetch(() => new Response(archive, { status: 200 }));
    const { deps } = makeFixture(t, fetch.fetchImpl);

    const outcome = await createAnimationDownload(deps).download();

    assert.deepEqual(outcome, { ok: false, reason: 'install-failed', message: '动画素材写入失败' });
  });

  test('默认配置不可读 → generate-error，不发网络请求', async (t) => {
    const fetch = recordedFetch(() => new Response('', { status: 500 }));
    const { deps } = makeFixture(t, fetch.fetchImpl);
    rmSync(deps.configPaths.defaultFile);

    const outcome = await createAnimationDownload(deps).download();

    assert.deepEqual(outcome, { ok: false, reason: 'generate-error', message: '读取动画配置失败' });
    assert.deepEqual(fetch.calls, []);
  });

  test('默认配置的动画清单为空 → generate-error', async (t) => {
    const fetch = recordedFetch(() => new Response('', { status: 500 }));
    const { deps } = makeFixture(t, fetch.fetchImpl);
    writeFileSync(deps.configPaths.defaultFile, JSON.stringify({ animations: { idle: [] } }));

    const outcome = await createAnimationDownload(deps).download();

    assert.deepEqual(outcome, { ok: false, reason: 'generate-error', message: '读取动画配置失败' });
    assert.deepEqual(fetch.calls, []);
  });
});
