/**
 * 路由级回归测试：`/dsh-pet-7340/thumb/<petId>/<file>` 的路径安全与素材归属。
 *
 * 为什么单独有这一层：`petId` 是该路由里唯一直接进文件路径的用户输入，必须套用 resolveAsset——
 * Windows 上 `%5C` 解出的反斜杠不会被 `rest.split('/')` 切开，否则 `..\..\` 能越出用户根读盘。
 * 本文件把这条不变式钉在 handler 这一层（而不是只测纯函数），防的就是"以后又有人新写一段手拼路径"。
 *
 * 直接 import 源码（`./index.ts`）而不是 `lib/` 构建产物：测试不依赖 `npm run build`（lib/ 不入库）。
 * 代价：源码形态下模块内的 PACKAGE_ROOT 解析为 `<pkg>/src`，包内 assets 不可达，故本文件只覆盖 thumb
 * 路由；`/config` 的成品契约由 shared/config.test.ts 的守卫与端到端脚本覆盖。
 *
 * 用 Node 内置 test runner（node:test），不引入任何 npm 依赖。
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Writable } from 'node:stream';

import { apply } from './index.ts';
import { NATIVE_MEMORY_ID, resolveChatMemoryProvider } from './chat-memory-provider.ts';

/** 用户根之外的诱饵内容：任何响应体出现它都说明越根读盘成功 */
const SECRET = 'TOP-SECRET-BYTES';
/** pet pack 自己的素材内容 */
const OWN = 'PETPACK-OWN-ASSET';
/** 主素材池内容 */
const MAIN = 'MAIN-POOL-ASSET';
/** 用户表情包目录（共享链）里的图 */
const SHARED_PIC = 'SHARED-MEME-BYTES';
/** 用户 pic 目录里的图：覆盖包内同名通知图标的标记内容 */
const USER_PIC = 'USER-PIC-OVERRIDE';
/** pet pack 独占表情包目录里的图 */
const OWN_PIC = 'PETPACK-OWN-MEME';
/** 中文名 pet pack（仓库明确支持中文名，标识符校验不得用 ASCII 白名单） */
const CN_PET = '测试宠';

type Result = { status: number; body: string };

let dir = '';
let call: (url: string, method?: string, body?: string) => Promise<Result> = () =>
  Promise.reject(new Error('未初始化'));
let savedHome: string | undefined;
let savedElectron: string | undefined;
/** apply() 注册的全部 effect 释放函数（after 里调用：否则常驻定时器会让测试进程不退出） */
const disposers: Array<() => void> = [];
/** apply() 通过 ctx.provide 挂出去的服务（宿主半侧的对外 Cordis 面） */
const provided = new Map<string, unknown>();

/** 最小响应桩：writeHead 记状态码，Writable 收集 body（sendFile 经 pipe 写入） */
class FakeRes extends Writable {
  declare status: number;
  declare chunks: Buffer[];
  constructor() {
    super();
    this.status = 0;
    this.chunks = [];
  }
  writeHead(status: number): this {
    this.status = status;
    return this;
  }
  _write(chunk: Buffer, _enc: BufferEncoding, cb: () => void): void {
    this.chunks.push(Buffer.from(chunk));
    cb();
  }
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-pet-routes-'));
  const home = join(dir, 'home');
  const userRoot = join(home, 'dsh-pet');
  // 合法素材：pet pack 自己的目录（中文名）+ 主素材池
  mkdirSync(join(userRoot, 'pet', `${CN_PET}-animation`), { recursive: true });
  writeFileSync(join(userRoot, 'pet', `${CN_PET}-animation`, 'test.webm'), OWN);
  mkdirSync(join(userRoot, 'main-animation', 'webm'), { recursive: true });
  writeFileSync(join(userRoot, 'main-animation', 'webm', 'mainidle.webm'), MAIN);
  // 表情包：用户目录（共享链）+ pet pack 独占目录（与 <名>-animation/ 同一套素材归属）
  mkdirSync(join(userRoot, 'memes'), { recursive: true });
  writeFileSync(join(userRoot, 'memes', '共用图.png'), SHARED_PIC);
  mkdirSync(join(userRoot, 'pet', `${CN_PET}-memes`), { recursive: true });
  writeFileSync(join(userRoot, 'pet', `${CN_PET}-memes`, '自家图.png'), OWN_PIC);
  // 用户 pic 目录：覆盖包内通知图标（升级重装不会碰用户目录）
  mkdirSync(join(userRoot, 'pic'), { recursive: true });
  writeFileSync(join(userRoot, 'pic', 'notify-done.png'), USER_PIC);
  // 用户根之外的诱饵：目录名以 -animation / -memes 结尾，正是旧漏洞能读到的东西
  mkdirSync(join(dir, 'outside-animation'), { recursive: true });
  writeFileSync(join(dir, 'outside-animation', 'leak.webm'), SECRET);
  mkdirSync(join(dir, 'outside-memes'), { recursive: true });
  writeFileSync(join(dir, 'outside-memes', 'leak.png'), SECRET);
  mkdirSync(join(dir, 'outside-pic'), { recursive: true });
  writeFileSync(join(dir, 'outside-pic', 'leak.png'), SECRET);

  savedHome = process.env.DSH_HOME;
  savedElectron = process.env.DSH_PET_ELECTRON_PATH;
  process.env.DSH_HOME = home;
  // 命中一个已存在的文件：桌面 Helper 无论走哪条分支都不会真的下载/拉起
  process.env.DSH_PET_ELECTRON_PATH = process.execPath;

  let handler: ((req: unknown, res: unknown) => Promise<void>) | undefined;
  const noop = (): void => {};
  apply({
    // 与 DSH 一致：effect 的返回值是释放函数。这里收下来在 after() 里调用——
    // 插件现在有常驻定时器（余额周期刷新），不释放的话测试进程会一直等它（跑完不退出）。
    effect: (fn: () => unknown) => {
      try {
        const dispose = fn();
        if (typeof dispose === 'function') disposers.push(dispose as () => void);
        return dispose;
      } catch {
        /* 源码形态下内置配置不可达，refreshDesktop 会抛给调用方——这里吞掉，不影响路由注册 */
      }
    },
    // 对外 Cordis 服务（第三方注册余额查询）：与 DSH 一致，provide 返回释放函数
    provide: (name: string, value: unknown) => {
      provided.set(name, value);
      return noop;
    },
    on: () => noop,
    webServer: { register: (spec: { handler: typeof handler }) => ((handler = spec.handler), noop) },
    commands: { register: () => noop },
    logger: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} },
    // 固定返回一个"没登记余额接口"的服务商：POST /balance 的路径因此是确定的
    // （resolveBalanceProvider 不命中 → S 里写 ok:false/unsupported，而不是靠抛错走到 fetch-error）
    agentDefaultModel: { currentSelection: () => ({ provider: 'no-such-provider', model: 'x' }) },
    credentials: { resolve: async () => undefined },
    // 模型清单路由的数据源（与 DSH 模型选择器同源的宿主 llm 服务）：一个正常服务商 +
    // 一个列不出模型的服务商（验证单点失败不拖垮整张清单）
    llm: {
      listProviders: () => [
        { id: 'deepseek', name: 'DeepSeek' },
        { id: 'broken', name: 'Broken' },
      ],
      listModels: async (provider: string) => {
        if (provider === 'broken') throw new Error('adapter does not list models');
        return [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }];
      },
    },
  });
  assert.ok(handler, 'apply() 应注册 /dsh-pet-7340 prefix handler'); // 注册失败则整份测试无意义

  call = (url: string, method = 'GET', body?: string) =>
    new Promise<Result>((done) => {
      const res = new FakeRes();
      res.on('finish', () => done({ status: res.status, body: Buffer.concat(res.chunks).toString('utf8') }));
      // 请求桩：'end' 必须回调，否则 host 对 PUT/POST 的 readBody 永远等不到结束事件，
      // 调用方直接挂死。带 body 时先发 'data' 再发 'end'（readBody 两个事件都等）。
      void handler?.(
        {
          method,
          url,
          // 真实 IncomingMessage 恒有 headers；sendFile 用它读 Range
          headers: {},
          on: (event: string, cb: (chunk?: Buffer) => void) => {
            if (event === 'data' && body !== undefined) queueMicrotask(() => cb(Buffer.from(body, 'utf8')));
            if (event === 'end') queueMicrotask(() => cb());
            return undefined;
          },
        },
        res,
      );
    });
});

after(() => {
  // 先释放插件注册的 effect（清掉余额周期定时器），否则测试跑完进程不退出
  for (const dispose of disposers.splice(0)) {
    try {
      dispose();
    } catch {
      /* 释放失败不影响其余清理 */
    }
  }
  if (savedHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedHome;
  if (savedElectron === undefined) delete process.env.DSH_PET_ELECTRON_PATH;
  else process.env.DSH_PET_ELECTRON_PATH = savedElectron;
  rmSync(dir, { recursive: true, force: true });
});

describe('/models 路由 —— 设置页「AI 模型」下拉框的数据源', () => {
  test('每个服务商连同它名下的模型一起返回（与 DSH 模型选择器同源）', async () => {
    const r = await call('/dsh-pet-7340/models');
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body) as {
      providers: Array<{ id: string; name: string; models: Array<{ id: string; name: string }> }>;
    };
    assert.deepEqual(body.providers[0], {
      id: 'deepseek',
      name: 'DeepSeek',
      models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
    });
  });

  test('单个服务商列不出模型 → 只让它空着，不拖垮整张清单', async () => {
    const r = await call('/dsh-pet-7340/models');
    const body = JSON.parse(r.body) as { providers: Array<{ id: string; models: unknown[] }> };
    assert.equal(body.providers.length, 2, '一个服务商列不出模型不得让整个清单变空');
    assert.deepEqual(body.providers[1].models, []);
  });

  test('非 GET → 405（只读端点）', async () => {
    const r = await call('/dsh-pet-7340/models', 'POST');
    assert.equal(r.status, 405);
  });
});

describe('/state + /balance —— 轮询统一状态与余额动作端点', () => {
  test('GET /state 返回 { sections, pets }（初始叶子 counter=0 / data=null）', async () => {
    const r = await call('/dsh-pet-7340/state');
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body) as {
      sections: Record<string, { counter: number; data: unknown }>;
      pets: Record<string, unknown>;
    };
    assert.deepEqual(Object.keys(body.sections).sort(), [
      'balance',
      'config',
      'env',
      'focusSession',
      'menu',
      'notify',
      'workStatus',
    ]);
    assert.equal(body.sections.balance.counter, 0, '没人写过时 counter=0（前端首拉当基线）');
    assert.equal(body.sections.balance.data, null);
    assert.equal(body.sections.config.data, null, '配置变更信号也没人写过（counter=0 / data=null）');
    assert.deepEqual(body.pets, {});
  });

  test('非 GET → 405（只读端点）', async () => {
    assert.equal((await call('/dsh-pet-7340/state', 'POST')).status, 405);
  });

  test('只传 since / 只传 timeout → 200 + bad-request（成对必填，与 /playback 的 wait/timeout 同一套约定）', async () => {
    for (const q of ['since=0', 'timeout=1000']) {
      const r = await call('/dsh-pet-7340/state?' + q);
      assert.equal(r.status, 200, q);
      const body = JSON.parse(r.body) as { ok: boolean; reason: string };
      assert.equal(body.ok, false);
      assert.equal(body.reason, 'bad-request');
    }
  });

  test('非法 since / timeout → 200 + bad-request（非整数、负数、小数、超上限）', async () => {
    for (const q of [
      'since=abc&timeout=1000',
      'since=-1&timeout=1000',
      'since=0&timeout=99999',
      'since=0&timeout=1.5',
    ]) {
      const r = await call('/dsh-pet-7340/state?' + q);
      assert.equal(r.status, 200, q);
      const body = JSON.parse(r.body) as { ok: boolean; reason: string };
      assert.equal(body.ok, false, q);
      assert.equal(body.reason, 'bad-request', q);
    }
  });

  test('since 与当前版本不同 → 立刻返回全量（不挂起）', async () => {
    const r = await call('/dsh-pet-7340/state?since=12345&timeout=10000');
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body) as { counter: number; sections: Record<string, unknown> };
    assert.equal(typeof body.counter, 'number', '响应必须带顶层 counter（调用方拿它当下一拍的 since）');
    assert.ok(body.sections, '立刻返回时同样是全量状态');
  });

  test('since 与当前版本相同 + timeout=0 → 走挂起分支但下一拍就醒（等价"立刻返回"）', async () => {
    const first = JSON.parse((await call('/dsh-pet-7340/state')).body) as { counter: number };
    const r = await call('/dsh-pet-7340/state?since=' + first.counter + '&timeout=0');
    assert.equal(r.status, 200);
    assert.equal((JSON.parse(r.body) as { counter: number }).counter, first.counter, '没人写过 → 版本号不变');
  });

  test('since 与当前版本相同 → **真的挂起**，到点才返回（长轮询的核心行为）', async () => {
    const first = JSON.parse((await call('/dsh-pet-7340/state')).body) as { counter: number };
    const t0 = Date.now();
    const r = await call('/dsh-pet-7340/state?since=' + first.counter + '&timeout=200');
    const elapsed = Date.now() - t0;
    assert.equal(r.status, 200);
    // 没人写叶子 → 只能等超时。这条用例存在的意义就是证明"挂起"不是空话：
    // 其余用例都用 timeout=0，走同一个分支但不会真的等。
    assert.ok(elapsed >= 180, `应当真的挂起约 200ms，实测 ${elapsed}ms`);
  });

  test('POST /balance 是动作端点：只回 { ok: true }，不返回余额数据', async () => {
    const r = await call('/dsh-pet-7340/balance', 'POST');
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.body), { ok: true }, '动作端点不得把余额数据塞进响应');
  });

  test('GET /balance 已删除 → 405（数据只有 /state 一个出口）', async () => {
    assert.equal((await call('/dsh-pet-7340/balance', 'GET')).status, 405);
  });

  test('GET /balance/providers：返回服务商目录，内置按登记顺序排在前', async () => {
    const r = await call('/dsh-pet-7340/balance/providers');
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body) as { ok: boolean; providers: Array<{ id: string; name: string }> };
    assert.equal(body.ok, true);
    assert.deepEqual(
      body.providers.slice(0, 4).map((entry) => entry.id),
      ['opencode-go', 'commandcode', 'deepseek-official', 'deepseek-account'],
      '目录顺序即装配层的登记顺序',
    );
    for (const entry of body.providers) {
      assert.deepEqual(Object.keys(entry).sort(), ['id', 'name'], '目录项只带 id 与 name');
    }
    assert.equal((await call('/dsh-pet-7340/balance/providers', 'POST')).status, 405, '只读端点不接受写');
  });

  test('POST /balance 之后：余额出现在 S 里，且带 manual 标记（前端据此必弹文字说明）', async () => {
    await call('/dsh-pet-7340/balance', 'POST');
    const r = await call('/dsh-pet-7340/state');
    const leaf = (JSON.parse(r.body) as { sections: { balance: { counter: number; data: Record<string, unknown> } } })
      .sections.balance;
    assert.ok(leaf.counter > 0, '动作必须推进 counter（否则前端不会渲染）');
    assert.equal(leaf.data.ok, false, '该服务商没登记余额接口 → 不可用状态也写进 S');
    assert.equal(leaf.data.reason, 'unsupported');
    assert.equal(leaf.data.manual, true, '手动触发的标记必须随数据一起写');
  });

  test('旧的 /balance/trigger 已删除 → 不再是一个端点（落到素材兜底 → 404）', async () => {
    const r = await call('/dsh-pet-7340/balance/trigger');
    assert.notEqual(r.status, 200, '触发计数端点应已删除');
  });
});

describe('轮询统一后删掉的旧端点 —— 不得复活', () => {
  // 这些端点已全部并入 GET /state，不再有独立的客户端轮询循环，旧端点不得复活。
  // 保留这条守卫是为了防止"顺手又加回一个 /xxx 轮询端点"（那正是这次要消灭的东西）。
  // 注意 /broadcast 不在此列：它是 POST 写入端点（见下方专门的分组），这里的守卫只要求它不再是一个 GET 读端点。
  for (const path of ['/dsh-pet-7340/notify']) {
    test(`${path} 已删除（GET 不再是端点）`, async () => {
      const r = await call(path);
      assert.notEqual(r.status, 200, `${path} 应已并入 /state`);
    });
  }

  test('/work-status 的 GET 读端点已删除（现在是 POST/DELETE 写端点）', async () => {
    assert.equal((await call('/dsh-pet-7340/work-status')).status, 405);
  });

  test('/broadcast 的 GET 读端点已删除（数据只有 /state 一个出口）', async () => {
    assert.equal((await call('/dsh-pet-7340/broadcast')).status, 405);
  });

  test('/whisper 只接受 POST（读端点已删，GET 不再返回文本）', async () => {
    assert.equal((await call('/dsh-pet-7340/whisper?pet=main', 'GET')).status, 405);
  });

  test('/whisper/trigger 已删除（手动碎碎念并入 POST /whisper）', async () => {
    const r = await call('/dsh-pet-7340/whisper/trigger?pet=main');
    assert.notEqual(r.status, 200);
  });
});

describe('/broadcast —— 第三方投喂（POST 写入端点，issue #76）', () => {
  // 覆盖范围说明：本文件在源码形态下 PACKAGE_ROOT 解析为 <pkg>/src，包内 assets 不可达，
  // 因此 readAllConfig 必然抛错——"成功写进 pets.<id>.say"那条路径在这里测不了。
  // 校验规则（宠物存在/配图在池内）由 broadcast.test.ts 的决策层单测覆盖；
  // 这里只钉路由层的行为契约：方法、JSON 解析、短路顺序、配置不可达时的显式失败。

  test('POST 空文本 → HTTP 200 + ok:false/bad-request（不读配置就能判定的失败先短路）', async () => {
    const r = await call('/dsh-pet-7340/broadcast?pet=main', 'POST', JSON.stringify({ text: '   ' }));
    assert.equal(r.status, 200, '业务失败走 200 + ok:false，与 /chat 同一口径');
    const body = JSON.parse(r.body) as { ok: boolean; reason: string };
    assert.equal(body.ok, false);
    assert.equal(body.reason, 'bad-request', '空文本必须在读配置之前就被拦下');
  });

  test('text 非字符串（数字/对象/缺字段）→ 同样 bad-request', async () => {
    for (const payload of [{ text: 123 }, { text: {} }, { text: null }, {}]) {
      const r = await call('/dsh-pet-7340/broadcast?pet=main', 'POST', JSON.stringify(payload));
      assert.equal(r.status, 200);
      assert.equal((JSON.parse(r.body) as { reason: string }).reason, 'bad-request', JSON.stringify(payload));
    }
  });

  test('请求体不是合法 JSON → 400（与 /config 的解析失败同一处理）', async () => {
    const r = await call('/dsh-pet-7340/broadcast?pet=main', 'POST', '{ 不是 json');
    assert.equal(r.status, 400);
    assert.match(r.body, /invalid JSON body/);
  });

  test('配置不可达时不静默：显式 ok:false/generate-error（不假装投喂成功）', async () => {
    const r = await call('/dsh-pet-7340/broadcast?pet=main', 'POST', JSON.stringify({ text: '该喝水了' }));
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body) as { ok: boolean; reason: string };
    assert.equal(body.ok, false, '读不到配置绝不能回 ok:true——否则调用方以为气泡已投喂');
    assert.equal(body.reason, 'generate-error');
  });

  test('非法 duration → bad-request，且**在读配置之前**就短路（不是 generate-error）', async () => {
    // 与本文件里"配置不可达"这一前提配合：若 duration 校验被放到读配置之后，
    // 这几条会变成 generate-error——断言 reason 就同时钉住了短路顺序。
    for (const duration of [-1, -0.5, '3000', {}, [], true]) {
      const r = await call('/dsh-pet-7340/broadcast?pet=main', 'POST', JSON.stringify({ text: '该喝水了', duration }));
      assert.equal(r.status, 200, `duration=${JSON.stringify(duration)}`);
      assert.equal(
        (JSON.parse(r.body) as { reason: string }).reason,
        'bad-request',
        `duration=${JSON.stringify(duration)} 应在读配置前被拦下`,
      );
    }
  });
});

describe('/bubble/clear —— 清空气泡（POST 写入端点，issue #122 第 5 条）', () => {
  // 覆盖范围同 /broadcast：源码形态下 readAllConfig 必然抛错，"成功写进 pets.<id>.say"
  // 那条路径在这里测不了（宠物选择由 broadcast.test.ts 的 decideBubbleClear 单测覆盖）。
  // 这里只钉路由层契约：方法、无请求体、失败口径。

  test('GET → 405（清空是动作端点，不是读端点）', async () => {
    assert.equal((await call('/dsh-pet-7340/bubble/clear?pet=main')).status, 405);
  });

  test('无请求体也照常受理（不像 /broadcast 那样要求 JSON body）', async () => {
    const r = await call('/dsh-pet-7340/bubble/clear?pet=main', 'POST');
    assert.notEqual(r.status, 400, '本端点不解析请求体，不该因为"没给 body"而 400');
  });

  test('配置不可达时不静默：显式 ok:false/generate-error（不假装气泡已清空）', async () => {
    const r = await call('/dsh-pet-7340/bubble/clear?pet=main', 'POST');
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body) as { ok: boolean; reason: string };
    assert.equal(body.ok, false, '读不到配置绝不能回 ok:true——否则调用方以为气泡已收起');
    assert.equal(body.reason, 'generate-error');
  });
});

describe('/anim —— 点播动画（POST 写入端点）', () => {
  // 覆盖范围同 /broadcast：源码形态下 PACKAGE_ROOT 解析为 <pkg>/src，readAllConfig 必然抛错，
  // 因此"成功写进 pets.<id>.anim"那条路径在这里测不了（名字校验与宠物选择由 anim.test.ts
  // 的决策层单测覆盖）。这里只钉路由层契约：方法、JSON 解析、失败口径。

  test('GET → 405（点播是动作端点，不是读端点）', async () => {
    assert.equal((await call('/dsh-pet-7340/anim?pet=main')).status, 405);
  });

  test('请求体不是合法 JSON → 400', async () => {
    const r = await call('/dsh-pet-7340/anim?pet=main', 'POST', '{ 不是 json');
    assert.equal(r.status, 400);
    assert.match(r.body, /invalid JSON body/);
  });

  test('配置不可达时不静默：显式 ok:false/generate-error（不假装已点播）', async () => {
    const r = await call('/dsh-pet-7340/anim?pet=main', 'POST', JSON.stringify({ name: '东张西望' }));
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body) as { ok: boolean; reason: string };
    assert.equal(body.ok, false, '读不到配置绝不能回 ok:true——否则调用方以为动画已点播');
    assert.equal(body.reason, 'generate-error');
  });
});

describe('/position + /throw —— 位置与抛掷指令（POST 写入端点）', () => {
  // 覆盖范围同 /anim：源码形态下 PACKAGE_ROOT 解析为 <pkg>/src，readAllConfig 必然抛错，
  // 因此"成功写进 pets.<id>.position / pets.<id>.throw"那条路径在这里测不了（参数校验、坐标夹取
  // 与宠物解析由 motion-cue.test.ts 的决策层单测覆盖）。这里只钉路由层契约：方法、JSON 解析、失败口径。

  test('GET → 405（两条都是动作端点，不是读端点）', async () => {
    assert.equal((await call('/dsh-pet-7340/position?pet=main')).status, 405);
    assert.equal((await call('/dsh-pet-7340/throw?pet=main')).status, 405);
  });

  test('请求体不是合法 JSON → 400', async () => {
    for (const path of ['position', 'throw']) {
      const r = await call(`/dsh-pet-7340/${path}?pet=main`, 'POST', '{ 不是 json');
      assert.equal(r.status, 400, path);
      assert.match(r.body, /invalid JSON body/);
    }
  });

  test('配置不可达时不静默：显式 ok:false/generate-error（不假装已挪位 / 已抛出）', async () => {
    const pos = await call(
      '/dsh-pet-7340/position?pet=main',
      'POST',
      JSON.stringify({ x: 0.5, y: 0.5, mode: 'spring' }),
    );
    assert.equal(pos.status, 200);
    const posBody = JSON.parse(pos.body) as { ok: boolean; reason: string };
    assert.equal(posBody.ok, false, '读不到配置绝不能回 ok:true——否则调用方以为宠物已经挪过去了');
    assert.equal(posBody.reason, 'generate-error');

    const thr = await call('/dsh-pet-7340/throw?pet=main', 'POST', JSON.stringify({ angle: 45, power: 1 }));
    assert.equal(thr.status, 200);
    const thrBody = JSON.parse(thr.body) as { ok: boolean; reason: string };
    assert.equal(thrBody.ok, false, '读不到配置绝不能回 ok:true——否则调用方以为宠物已经飞出去了');
    assert.equal(thrBody.reason, 'generate-error');
  });

  test('空请求体（不是对象）→ 不抛，走失败口径', async () => {
    const r = await call('/dsh-pet-7340/position?pet=main', 'POST', 'null');
    assert.equal(r.status, 200);
    assert.equal((JSON.parse(r.body) as { ok: boolean }).ok, false);
  });
});

describe('thumb 路由 —— 合法路径照常（修复不得误杀）', () => {
  test('pet pack 自己的素材：中文名 petId 正常返回', async () => {
    const r = await call(`/dsh-pet-7340/thumb/${encodeURIComponent(CN_PET)}/test.webm`);
    assert.equal(r.status, 200);
    assert.equal(r.body, OWN);
  });

  test('主素材链：main 素材根仍可读', async () => {
    const r = await call('/dsh-pet-7340/thumb/main/mainidle.webm');
    assert.equal(r.status, 200);
    assert.equal(r.body, MAIN);
  });

  test('不存在的素材根 → 404（行为与"没有独立素材目录"一致）', async () => {
    const r = await call('/dsh-pet-7340/thumb/nosuchpet/x.webm');
    assert.equal(r.status, 404);
  });
});

describe('thumb 路由 —— petId 不得当路径片段（PR #53 的不变式）', () => {
  test('%5C 反斜杠穿越（Windows）→ 400，且绝不读到用户根之外', async () => {
    const r = await call('/dsh-pet-7340/thumb/..%5C..%5C..%5Coutside/leak.webm');
    assert.equal(r.status, 400);
    assert.equal(r.body.includes(SECRET), false, '越根内容不得出现在响应体里');
  });

  test('%2F 正斜杠被切成多段：petId 只剩「..」，标识符规则当场拒 → 400', async () => {
    // 注意与 %5C 的区别：正斜杠参与 split('/')，petId 只剩 '..'。点号本身是合法标识符字符，
    // 但 '.' 与 '..' 作为目录名会把素材根顶到上一层，所以 isValidPetId 单独拦掉——早于第二层
    // resolveExisting 的根内校验（名称段的穿越仍由那层兜住，见下一条用例）。
    const r = await call('/dsh-pet-7340/thumb/..%2F..%2F..%2Foutside/leak.webm');
    assert.equal(r.status, 400);
    assert.equal(r.body.includes(SECRET), false);
  });

  test('冒号 / 控制字符同样按非法标识符拒绝', async () => {
    for (const bad of ['C%3A%5CWindows', '%00null']) {
      const r = await call(`/dsh-pet-7340/thumb/${bad}/leak.webm`);
      assert.equal(r.status, 400, `petId=${bad} 应 400`);
    }
  });

  test('双重编码不会被二次解码（只 decode 一次）→ 404 且不越根', async () => {
    // %255C 解一次为字面量 "%5C"（含 % 属合法标识符字符），join 后不构成分隔符 → 走兜底链
    const r = await call('/dsh-pet-7340/thumb/..%255C..%255C..%255Coutside/leak.webm');
    assert.equal(r.status, 404);
    assert.equal(r.body.includes(SECRET), false);
  });

  test('fileName 段同样不可穿越（防线不是只守住 petId）', async () => {
    const r = await call('/dsh-pet-7340/thumb/main/..%2F..%2F..%2Foutside%2Fleak.webm');
    assert.equal(r.status, 404);
    assert.equal(r.body.includes(SECRET), false);
  });
});

describe('pic/memes 路由 —— 表情包素材归属（与 thumb 同一套语义）', () => {
  test('种类独占：pet/<素材根>-memes/ 里的图按 <素材根>/<名> 取到（中文素材根照常）', async () => {
    const r = await call(`/dsh-pet-7340/pic/memes/${encodeURIComponent(CN_PET)}/${encodeURIComponent('自家图')}.png`);
    assert.equal(r.status, 200);
    assert.equal(r.body, OWN_PIC);
  });

  test('非独占：走用户目录 → 包内目录的回落链（main 与未知素材根同一口径）', async () => {
    for (const root of ['main', 'nosuchpet']) {
      const r = await call(`/dsh-pet-7340/pic/memes/${root}/${encodeURIComponent('共用图')}.png`);
      assert.equal(r.status, 200, `素材根 ${root} 应走回落链`);
      assert.equal(r.body, SHARED_PIC);
    }
  });

  test('旧的两段形式 /pic/memes/<名>.png 保留（= 素材根 main 的回落链）', async () => {
    const r = await call(`/dsh-pet-7340/pic/memes/${encodeURIComponent('共用图')}.png`);
    assert.equal(r.status, 200);
    assert.equal(r.body, SHARED_PIC);
  });

  test('独占就是独占：种类自己的目录里没有 → 404，绝不回落到用户/包内目录', async () => {
    // 共用图 只存在于用户目录；该种类有独立的 -memes 目录 → 只查它，不混用
    const r = await call(`/dsh-pet-7340/pic/memes/${encodeURIComponent(CN_PET)}/${encodeURIComponent('共用图')}.png`);
    assert.equal(r.status, 404);
    assert.equal(r.body.includes(SHARED_PIC), false, '独占目录命中时不得回落到共享目录');
  });

  test('不存在的图 → 404', async () => {
    assert.equal((await call('/dsh-pet-7340/pic/memes/main/nope.png')).status, 404);
  });

  test('通知图标（/pic/<名>.png）不被 memes 分支吞掉：两层都没有 → 404', async () => {
    // 源码形态下包内 assets 不可达、用户 pic 目录里也没有 logo.png → 404
    assert.equal((await call('/dsh-pet-7340/pic/logo.png')).status, 404);
  });
});

describe('pic 路由 —— 静态图的用户层覆盖（插件升级不冲掉自定义图标）', () => {
  test('用户 pic 目录有同名文件：优先于包内，返回用户那份', async () => {
    const r = await call('/dsh-pet-7340/pic/notify-done.png');
    assert.equal(r.status, 200);
    assert.equal(r.body, USER_PIC);
  });

  test('用户层同样不可穿越：反斜杠 ../ 不越出用户根', async () => {
    const r = await call('/dsh-pet-7340/pic/..%5C..%5Coutside-pic%5Cleak.png');
    assert.equal(r.status, 404);
    assert.equal(r.body.includes(SECRET), false, '越根内容不得出现在响应体里');
  });
});

describe('/logo —— 插件 logo（对话面板的宠物头像）', () => {
  test('只接受裸路径：多一段就 400，不把 assets 根开放成静态目录', async () => {
    assert.equal((await call('/dsh-pet-7340/logo/x.png')).status, 400);
  });

  test('源码形态下包内 assets 不可达 → 404（真实安装里读 assets/logo.png）', async () => {
    assert.equal((await call('/dsh-pet-7340/logo')).status, 404);
  });
});

describe('pic/memes 路由 —— 素材根不得当路径片段（与 thumb 同一条不变式）', () => {
  test('%5C 反斜杠穿越（Windows）→ 400，且绝不读到用户根之外', async () => {
    const r = await call('/dsh-pet-7340/pic/memes/..%5C..%5C..%5Coutside-memes/leak.png');
    assert.equal(r.status, 400);
    assert.equal(r.body.includes(SECRET), false, '越根内容不得出现在响应体里');
  });

  test('冒号 / 控制字符同样按非法素材根拒绝', async () => {
    for (const bad of ['C%3A%5CWindows', '%00null']) {
      const r = await call(`/dsh-pet-7340/pic/memes/${bad}/leak.png`);
      assert.equal(r.status, 400, `素材根=${bad} 应 400`);
    }
  });

  test('%2F 正斜杠被切成多段：素材根只剩「..」，标识符规则当场拒 → 400', async () => {
    // 与 thumb 同一条规则：素材根是目录名，'.'/'..' 会被 isValidPetId 拦在这里。
    // 名称段的穿越仍由 resolveExisting 兜住（见下一条）。
    const r = await call('/dsh-pet-7340/pic/memes/..%2F..%2F..%2Foutside-memes/leak.png');
    assert.equal(r.status, 400);
    assert.equal(r.body.includes(SECRET), false);
  });

  test('名称段同样不可穿越（防线不是只守住素材根）', async () => {
    const r = await call('/dsh-pet-7340/pic/memes/main/..%2F..%2F..%2Foutside-memes%2Fleak.png');
    assert.equal(r.status, 404);
    assert.equal(r.body.includes(SECRET), false);
  });

  test('双重编码不会被二次解码（只 decode 一次）→ 404 且不越根', async () => {
    const r = await call('/dsh-pet-7340/pic/memes/..%255C..%255C..%255Coutside-memes/leak.png');
    assert.equal(r.status, 404);
    assert.equal(r.body.includes(SECRET), false);
  });
});

describe('pet 必填 —— 缺省一律 pet-required（issue #122 第 1 条：绝不退到列表第一只）', () => {
  // 与 /broadcast 的 duration 同一处境：pet 空串不必读配置就能拒，所以这一组在"配置不可达"
  // 的源码形态下照样能测——断言 reason 同时钉住了短路顺序（是 pet-required，不是 generate-error）。
  // 决策层那 5 条（/anim、/broadcast、/bubble/clear、/position、/throw）的同一分支由各自的
  // *.test.ts 覆盖：它们的 pet 解析住在决策模块里，路由层拿不到"没读配置"的时机。

  test('/lock 与 /lock/release：不给 pet / 空串 / 全空白 → pet-required', async () => {
    for (const path of ['lock', 'lock/release']) {
      for (const q of ['', '?pet=', '?pet=%20%20']) {
        const r = await call(`/dsh-pet-7340/${path}${q}`, 'POST', '{}');
        assert.equal(r.status, 200, `${path}${q} 业务失败走 200 + ok:false`);
        const body = JSON.parse(r.body) as { ok: boolean; reason: string };
        assert.equal(body.ok, false, `${path}${q}`);
        assert.equal(body.reason, 'pet-required', `${path}${q}`);
      }
    }
  });

  test('/whisper：不给 pet → pet-required（不再拿空串去生成、再写进没人消费的叶子）', async () => {
    const r = await call('/dsh-pet-7340/whisper', 'POST');
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body) as { ok: boolean; reason: string };
    assert.equal(body.ok, false);
    assert.equal(body.reason, 'pet-required');
  });

  test('/chat：不给 pet → pet-required（GET 与 POST 都是）', async () => {
    const g = await call('/dsh-pet-7340/chat');
    assert.equal(g.status, 200);
    assert.equal((JSON.parse(g.body) as { reason: string }).reason, 'pet-required');
    const p = await call('/dsh-pet-7340/chat', 'POST', JSON.stringify({ text: '在吗' }));
    assert.equal(p.status, 200);
    assert.equal((JSON.parse(p.body) as { reason: string }).reason, 'pet-required');
  });

  test('/chat：方法不对仍是 405（pet 校验不抢在协议层错误前面）', async () => {
    assert.equal((await call('/dsh-pet-7340/chat', 'PUT')).status, 405);
    // DELETE 自删除记忆接口起是合法方法（见 chat-delete.test.ts），这里改用同样不被接受的 PATCH
    assert.equal((await call('/dsh-pet-7340/chat', 'PATCH')).status, 405);
  });
});

describe('surface 必填 —— 缺省/非法一律 bad-request，且短路在读盘之前（issue #122 第 1 条）', () => {
  // 与 pet 空串同一处境：surface 的参数级校验放在读配置之前，所以这一组在"配置不可达"的
  // 源码形态下照样能测——断言 reason 同时钉住了短路顺序（是 bad-request，不是 generate-error）。
  test('/lock、/whisper、/chat POST：不给 surface / 非法值 → bad-request', async () => {
    const cases: Array<[string, string, string | undefined]> = [
      ['lock', 'POST', '{}'],
      ['whisper', 'POST', undefined],
      ['chat', 'POST', JSON.stringify({ text: '在吗' })],
    ];
    for (const [path, method, body] of cases) {
      for (const q of ['', '&surface=nope', '&surface=WEB', '&surface=']) {
        const r = await call(`/dsh-pet-7340/${path}?pet=main${q}`, method, body);
        assert.equal(r.status, 200, `${path}${q} 业务失败走 200 + ok:false`);
        const b = JSON.parse(r.body) as { ok: boolean; reason: string };
        assert.equal(b.ok, false, `${path}${q}`);
        assert.equal(b.reason, 'bad-request', `${path}${q} 应是 bad-request（不是 generate-error）`);
      }
    }
  });

  test('/chat GET 与 /lock/release 不校验 surface：照旧走到读配置那一步（generate-error）', async () => {
    // 释放必须永远能成功（否则宠物中途被隐藏就撤不掉锁）；GET 是读记忆，与显示在哪一端无关。
    // 两者都忽略 surface——连非法值也不该报 bad-request。
    const g = await call('/dsh-pet-7340/chat?pet=main&surface=nope');
    assert.equal(g.status, 200);
    assert.equal((JSON.parse(g.body) as { reason: string }).reason, 'generate-error');
    const rel = await call('/dsh-pet-7340/lock/release?pet=main&surface=nope', 'POST', '{}');
    assert.equal(rel.status, 200);
    assert.equal((JSON.parse(rel.body) as { reason: string }).reason, 'generate-error');
  });
});

describe('/pose —— 桌面端实况（GET 查询 / POST 上报），与 surface 无关', () => {
  // 与 /whisper、/chat 的"pet 必填"同一处境：这些断言在"配置不可达"的源码形态下照样成立，
  // 正好钉住短路顺序（pet 先报，surface 根本不参与）。
  test('/pose：不给 pet → pet-required；方法不对 → 405', async () => {
    const r = await call('/dsh-pet-7340/pose');
    assert.equal(r.status, 200);
    assert.equal((JSON.parse(r.body) as { reason: string }).reason, 'pet-required');
    assert.equal((await call('/dsh-pet-7340/pose?pet=main', 'POST')).status, 405);
  });

  test('/pose/report：方法不对 → 405；非法 JSON → 400（协议层错误先于业务）', async () => {
    assert.equal((await call('/dsh-pet-7340/pose/report?pet=main')).status, 405);
    assert.equal((await call('/dsh-pet-7340/pose/report?pet=main', 'POST', '{ 不是 json')).status, 400);
  });

  test('两条都**不校验** surface：连非法值也照旧走到读配置那一步', async () => {
    // 它们是读 / 内部端点（同 GET /chat、GET /playback）——surface 只加在会产生渲染端可见效果
    // 的动作端点上。这条同时钉住"以后别顺手把 surface 加进来"。
    const g = await call('/dsh-pet-7340/pose?pet=main&surface=nope');
    assert.equal(g.status, 200);
    assert.equal((JSON.parse(g.body) as { reason: string }).reason, 'generate-error');
    const p = await call(
      '/dsh-pet-7340/pose/report?pet=main&surface=nope',
      'POST',
      JSON.stringify({ x: 0.5, y: 0.5, facing: 'left' }),
    );
    assert.equal(p.status, 200);
    assert.equal((JSON.parse(p.body) as { reason: string }).reason, 'generate-error');
  });
});

describe('?rounds= —— 非法值 bad-request，合法值不误杀（issue #141）', () => {
  // 源码形态下配置不可达：能报 bad-request 就证明校验抢在读盘之前（否则会是 generate-error）。
  test('非法 → bad-request（负数 / 小数 / 非数字 / 超上限）', async () => {
    for (const bad of ['-1', '1.5', 'abc', '201']) {
      const r = await call(`/dsh-pet-7340/chat?pet=main&rounds=${bad}`);
      const body = JSON.parse(r.body) as { ok: boolean; reason: string };
      assert.equal(body.ok, false, bad);
      assert.equal(body.reason, 'bad-request', bad);
    }
  });

  test('合法 / 空串 / 不传 → 不报 bad-request（本文件里走到 generate-error）', async () => {
    for (const q of ['&rounds=0', '&rounds=3', '&rounds=', '']) {
      const r = await call(`/dsh-pet-7340/chat?pet=main${q}`);
      assert.equal((JSON.parse(r.body) as { reason: string }).reason, 'generate-error', q);
    }
  });
});

describe('/pet-display —— 业务失败 200 + 实体，协议失败用真实状态码', () => {
  test('GET → 405 + method-not-allowed（方法错是协议失败，不由 handler 决定）', async () => {
    const r = await call('/dsh-pet-7340/pet-display');
    assert.equal(r.status, 405);
    assert.equal((JSON.parse(r.body) as { reason: string }).reason, 'method-not-allowed');
  });

  test('请求体不是合法 JSON → 400 + invalid-json（协议失败）', async () => {
    const r = await call('/dsh-pet-7340/pet-display', 'POST', '{ 不是 json');
    assert.equal(r.status, 400);
    assert.equal((JSON.parse(r.body) as { reason: string }).reason, 'invalid-json');
  });

  test('缺 id → 200 + pet-required（与 9 条 ?pet= 路由同一对词汇）', async () => {
    for (const body of [{ display: 'none' }, { id: '   ', display: 'none' }, { display: 'none' }]) {
      const r = await call('/dsh-pet-7340/pet-display', 'POST', JSON.stringify(body));
      assert.equal(r.status, 200, JSON.stringify(body));
      const parsed = JSON.parse(r.body) as { ok: boolean; reason: string };
      assert.equal(parsed.ok, false);
      assert.equal(parsed.reason, 'pet-required');
    }
  });

  test('display 非法 → 200 + bad-request（白名单 web/desktop/both/none）', async () => {
    const r = await call('/dsh-pet-7340/pet-display', 'POST', JSON.stringify({ id: 'main', display: 'nope' }));
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body) as { ok: boolean; reason: string };
    assert.equal(body.ok, false);
    assert.equal(body.reason, 'bad-request');
  });
});

describe('/page-visible —— 页面可见性上报接线', () => {
  test('POST true → 200 回显（说明处理器已进分发链）', async () => {
    const r = await call('/dsh-pet-7340/page-visible', 'POST', JSON.stringify({ visible: true }));
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.body), { ok: true, visible: true });
  });

  test('GET → 405 method-not-allowed（方法错是协议失败）', async () => {
    const r = await call('/dsh-pet-7340/page-visible');
    assert.equal(r.status, 405);
    assert.equal((JSON.parse(r.body) as { reason: string }).reason, 'method-not-allowed');
  });

  test('坏 JSON → 400 invalid-json；非布尔 → 200 bad-request', async () => {
    const broken = await call('/dsh-pet-7340/page-visible', 'POST', '{ 不是 json');
    assert.equal(broken.status, 400);
    assert.equal((JSON.parse(broken.body) as { reason: string }).reason, 'invalid-json');

    const wrong = await call('/dsh-pet-7340/page-visible', 'POST', JSON.stringify({ visible: 'yes' }));
    assert.equal(wrong.status, 200);
    const body = JSON.parse(wrong.body) as { ok: boolean; reason: string };
    assert.equal(body.ok, false);
    assert.equal(body.reason, 'bad-request');
  });
});

describe('/work-status —— 外部写入工作状态', () => {
  type StateBody = {
    sections: {
      workStatus: {
        data: {
          state: string | null;
          task: string | null;
          sessionId: string | null;
          id: string | null;
          protocol: string | null;
        };
      };
    };
  };
  const work = async () => JSON.parse((await call('/dsh-pet-7340/state')).body) as StateBody;

  test('POST 写入 state/task，/state 同步可见', async () => {
    const r = await call('/dsh-pet-7340/work-status', 'POST', JSON.stringify({ state: 'working', task: '编译中' }));
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.body), { state: 'working', task: '编译中', id: null, protocol: null });
    assert.deepEqual((await work()).sections.workStatus.data, {
      state: 'working',
      task: '编译中',
      sessionId: null,
      id: null,
      protocol: null,
    });
  });

  test('省略 task 保留上一次；显式 null / 空串清空', async () => {
    await call('/dsh-pet-7340/work-status', 'POST', JSON.stringify({ state: 'working', task: '保留我' }));

    const keep = await call('/dsh-pet-7340/work-status', 'POST', JSON.stringify({ state: 'result' }));
    assert.deepEqual(JSON.parse(keep.body), { state: 'result', task: '保留我', id: null, protocol: null });

    const nulled = await call('/dsh-pet-7340/work-status', 'POST', JSON.stringify({ state: 'working', task: null }));
    assert.deepEqual(JSON.parse(nulled.body), { state: 'working', task: null, id: null, protocol: null });

    const emptied = await call('/dsh-pet-7340/work-status', 'POST', JSON.stringify({ state: 'working', task: '   ' }));
    assert.deepEqual(JSON.parse(emptied.body), { state: 'working', task: null, id: null, protocol: null });
  });

  test('id/protocol 成对设置、省略保留、成对清空', async () => {
    await call('/dsh-pet-7340/work-status', 'DELETE');
    const set = await call(
      '/dsh-pet-7340/work-status',
      'POST',
      JSON.stringify({ state: 'working', task: '带目标', id: 'thread-1', protocol: 'codex' }),
    );
    assert.deepEqual(JSON.parse(set.body), {
      state: 'working',
      task: '带目标',
      id: 'thread-1',
      protocol: 'codex',
    });
    assert.deepEqual((await work()).sections.workStatus.data, {
      state: 'working',
      task: '带目标',
      sessionId: null,
      id: 'thread-1',
      protocol: 'codex',
    });

    const retarget = await call(
      '/dsh-pet-7340/work-status',
      'POST',
      JSON.stringify({ state: 'working', id: 'thread-2', protocol: 'codex' }),
    );
    assert.deepEqual(JSON.parse(retarget.body), {
      state: 'working',
      task: '带目标',
      id: 'thread-2',
      protocol: 'codex',
    });
    assert.equal((await work()).sections.workStatus.data.id, 'thread-2', '只改目标也要刷新 /state');

    const keep = await call('/dsh-pet-7340/work-status', 'POST', JSON.stringify({ state: 'result' }));
    assert.deepEqual(JSON.parse(keep.body), {
      state: 'result',
      task: '带目标',
      id: 'thread-2',
      protocol: 'codex',
    });

    const cleared = await call(
      '/dsh-pet-7340/work-status',
      'POST',
      JSON.stringify({ state: 'working', id: null, protocol: null }),
    );
    assert.deepEqual(JSON.parse(cleared.body), {
      state: 'working',
      task: '带目标',
      id: null,
      protocol: null,
    });
    assert.deepEqual((await work()).sections.workStatus.data, {
      state: 'working',
      task: '带目标',
      sessionId: null,
      id: null,
      protocol: null,
    });
    await call('/dsh-pet-7340/work-status', 'DELETE');
  });

  test('DELETE 清空回空闲且幂等', async () => {
    await call('/dsh-pet-7340/work-status', 'POST', JSON.stringify({ state: 'success', task: '完成' }));

    const del = await call('/dsh-pet-7340/work-status', 'DELETE');
    assert.equal(del.status, 204);
    assert.equal(del.body, '');
    assert.deepEqual((await work()).sections.workStatus.data, {
      state: null,
      task: null,
      sessionId: null,
      id: null,
      protocol: null,
    });

    const again = await call('/dsh-pet-7340/work-status', 'DELETE');
    assert.equal(again.status, 204);
  });

  test('坏 JSON → 400；业务参数非法 → 200 + bad-request；GET → 405；body 超限 → 413', async () => {
    const malformed = await call('/dsh-pet-7340/work-status', 'POST', '{');
    assert.equal(malformed.status, 400, '坏 JSON 是协议失败');
    assert.equal((JSON.parse(malformed.body) as { reason: string }).reason, 'invalid-json');

    for (const payload of [
      { state: 'nope' },
      { state: 'working', task: 42 },
      { state: 'working', task: 'x'.repeat(41) },
      { state: 'working', id: 'thread-1' },
      { state: 'working', protocol: 'codex' },
      { state: 'working', id: 'thread-1', protocol: null },
      { state: 'working', id: 42, protocol: 'codex' },
      { state: 'working', id: 'thread-1', protocol: '   ' },
    ]) {
      const body = JSON.stringify(payload);
      const r = await call('/dsh-pet-7340/work-status', 'POST', body);
      assert.equal(r.status, 200, body.slice(0, 60));
      const parsed = JSON.parse(r.body) as { ok: boolean; reason: string };
      assert.equal(parsed.ok, false);
      assert.equal(parsed.reason, 'bad-request');
    }
    assert.equal((await call('/dsh-pet-7340/work-status')).status, 405);
    const big = await call(
      '/dsh-pet-7340/work-status',
      'POST',
      JSON.stringify({ state: 'working', task: 'x'.repeat(9000) }),
    );
    assert.equal(big.status, 413);
  });
});

describe('/open-work-target —— 第三方工作目标协议', () => {
  interface TargetApi {
    register: (def: { protocol: string; open: (input: { id: string }) => void | Promise<void> }) => () => void;
    list: () => { protocols: ReadonlyArray<string> };
  }
  const api = (): TargetApi => {
    const value = provided.get('petApi7340') as { openWorkTarget?: TargetApi } | undefined;
    assert.ok(value?.openWorkTarget, 'apply() 必须挂出 petApi7340.openWorkTarget');
    return value.openWorkTarget;
  };

  test('挂出的是 register + list，没有 unregister', () => {
    const target = api() as unknown as Record<string, unknown>;
    assert.equal(typeof target.register, 'function');
    assert.equal(typeof target.list, 'function');
    assert.equal('unregister' in target, false);
  });

  test('通过服务注册后，POST 会等待处理器并回 ok；注销后从目录移除', async () => {
    const seen: string[] = [];
    const dispose = api().register({
      protocol: 'route-test-open',
      open: async ({ id }) => {
        await Promise.resolve();
        seen.push(id);
      },
    });
    try {
      assert.ok(api().list().protocols.includes('route-test-open'));
      const response = await call(
        '/dsh-pet-7340/open-work-target',
        'POST',
        JSON.stringify({ protocol: ' route-test-open ', id: ' thread-1 ' }),
      );
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(response.body), { ok: true });
      assert.deepEqual(seen, ['thread-1'], '处理器收到去掉首尾空白的 id，响应在它完成之后返回');
    } finally {
      dispose();
    }
    assert.equal(api().list().protocols.includes('route-test-open'), false);
  });

  test('业务参数错误走 bad-request，未知协议 unsupported，处理器失败 generate-error', async () => {
    const dispose = api().register({
      protocol: 'route-test-open-fail',
      open: async () => {
        throw new Error('opener failed');
      },
    });
    try {
      for (const payload of [{}, { protocol: 'missing-id' }, { protocol: 42, id: 'x' }, { protocol: 'x', id: '  ' }]) {
        const response = await call('/dsh-pet-7340/open-work-target', 'POST', JSON.stringify(payload));
        assert.equal(response.status, 200);
        const result = JSON.parse(response.body) as { ok: boolean; reason: string };
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'bad-request');
      }

      const missing = await call(
        '/dsh-pet-7340/open-work-target',
        'POST',
        JSON.stringify({ protocol: 'route-test-not-registered', id: 'target-1' }),
      );
      assert.equal(missing.status, 200);
      assert.deepEqual(
        {
          ok: (JSON.parse(missing.body) as { ok: boolean }).ok,
          reason: (JSON.parse(missing.body) as { reason: string }).reason,
        },
        { ok: false, reason: 'unsupported' },
      );

      const failed = await call(
        '/dsh-pet-7340/open-work-target',
        'POST',
        JSON.stringify({ protocol: 'route-test-open-fail', id: 'target-1' }),
      );
      assert.equal(failed.status, 200);
      assert.deepEqual(JSON.parse(failed.body), {
        ok: false,
        reason: 'generate-error',
        message: 'opener failed',
      });
    } finally {
      dispose();
    }
  });

  test('坏 JSON → 400 invalid-json，非对象 → 400，GET → 405', async () => {
    const malformed = await call('/dsh-pet-7340/open-work-target', 'POST', '{');
    assert.equal(malformed.status, 400);
    assert.equal((JSON.parse(malformed.body) as { reason: string }).reason, 'invalid-json');

    const array = await call('/dsh-pet-7340/open-work-target', 'POST', '[]');
    assert.equal(array.status, 400);
    assert.equal((JSON.parse(array.body) as { reason: string }).reason, 'invalid-json');

    assert.equal((await call('/dsh-pet-7340/open-work-target')).status, 405);
  });

  test('GET /work-platforms 返回已注册协议与注册顺序，注销后移除；非 GET → 405', async () => {
    const before = [...api().list().protocols];
    const disposeFirst = api().register({ protocol: 'route-test-platform-a', open: () => undefined });
    const disposeSecond = api().register({ protocol: 'route-test-platform-b', open: () => undefined });
    try {
      const response = await call('/dsh-pet-7340/work-platforms');
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(response.body), {
        ok: true,
        platforms: [...before, 'route-test-platform-a', 'route-test-platform-b'],
      });
      assert.equal((await call('/dsh-pet-7340/work-platforms', 'POST')).status, 405);
    } finally {
      disposeFirst();
      disposeSecond();
    }
    const after = JSON.parse((await call('/dsh-pet-7340/work-platforms')).body) as { platforms: string[] };
    assert.equal(after.platforms.includes('route-test-platform-a'), false);
    assert.equal(after.platforms.includes('route-test-platform-b'), false);
  });

  test('apply() 后工作目录包含内置 codex 协议', async () => {
    const response = await call('/dsh-pet-7340/work-platforms');
    assert.equal(response.status, 200);
    assert.equal((JSON.parse(response.body) as { platforms: string[] }).platforms.includes('codex'), true);
  });
});

describe('对外 Cordis 服务 —— 第三方注册余额查询', () => {
  interface BalanceApi {
    register: (def: {
      id: string;
      name: string;
      credential?: { mode: 'ref'; ref: string } | { mode: 'none' };
      fetch: (ctx: { provider: string; key: string }) => Promise<unknown>;
    }) => () => void;
    list: () => { providers: ReadonlyArray<{ id: string; name: string }> };
  }
  const api = (): BalanceApi => {
    const value = provided.get('petApi7340') as { balance?: BalanceApi } | undefined;
    assert.ok(value?.balance, 'apply() 必须挂出 petApi7340.balance');
    return value.balance;
  };

  test('挂出的是 register + list（没有 unregister：注销走 register 的返回值）', () => {
    const balance = api() as unknown as Record<string, unknown>;
    assert.equal(typeof balance.register, 'function');
    assert.equal(typeof balance.list, 'function');
    assert.equal('unregister' in balance, false);
  });

  test('通过服务注册后 list 可见，调用 disposer 后消失', () => {
    const hasPlugin = (): boolean =>
      api()
        .list()
        .providers.some((entry) => entry.id === 'route-test-plugin');
    const dispose = api().register({
      id: 'route-test-plugin',
      name: 'route-test-plugin 服务商',
      fetch: async ({ provider }) => ({ ok: true, provider, shape: 'points', data: { unit: '积分', total: '1' } }),
    });
    try {
      assert.ok(hasPlugin(), '第三方注册后出现在同一份目录里');
    } finally {
      dispose();
    }
    assert.equal(hasPlugin(), false);
  });
});

describe('对外 Cordis 服务 —— 第三方注册记忆', () => {
  interface MemoryApi {
    register: (def: { id: string; name: string; recall?: () => undefined }) => () => void;
    list: () => { providers: Array<{ id: string; name: string }> };
    resolve: (id: string) => { id: string };
  }
  const api = (): MemoryApi => {
    const value = provided.get('petApi7340') as { memory?: MemoryApi } | undefined;
    assert.ok(value?.memory, 'apply() 必须挂出 petApi7340.memory');
    return value.memory;
  };

  test('挂出的是 register + list + resolve（没有 unregister：注销走 register 的返回值）', () => {
    const memory = api() as unknown as Record<string, unknown>;
    assert.equal(typeof memory.register, 'function');
    assert.equal(typeof memory.list, 'function');
    assert.equal(typeof memory.resolve, 'function');
    assert.equal('unregister' in memory, false);
  });

  test('resolve：已注册的给出那一份实例，未注册的回落内置', () => {
    const def = { id: 'route-test-resolve', name: '解析测试', recall: () => undefined };
    const dispose = api().register(def);
    try {
      assert.equal(api().resolve('route-test-resolve'), def, '拿到的必须是注册时那一份，不是副本');
    } finally {
      dispose();
    }
    assert.equal(api().resolve('route-test-resolve').id, NATIVE_MEMORY_ID);
  });

  test('通过服务注册后 list 与解析都看得到，disposer 后回落内置', () => {
    const def = { id: 'route-test-memory', name: '路由测试', recall: () => undefined };
    const dispose = api().register(def);
    try {
      assert.ok(
        api()
          .list()
          .providers.some((item) => item.id === 'route-test-memory'),
        '注册后必须出现在目录里',
      );
      assert.equal(resolveChatMemoryProvider('route-test-memory'), def, '解析到的必须是服务注册的这一份');
    } finally {
      dispose();
    }
    assert.equal(
      api()
        .list()
        .providers.some((item) => item.id === 'route-test-memory'),
      false,
    );
    assert.equal(resolveChatMemoryProvider('route-test-memory').id, NATIVE_MEMORY_ID);
  });
});

describe('/todos —— 待办清单的完整往返', () => {
  test('新建 → 列表 → 勾选 → 删除', async () => {
    const create = await call('/dsh-pet-7340/todos', 'POST', JSON.stringify({ text: '交周报', dueAt: 1793000000000 }));
    assert.equal(create.status, 200);
    const created = JSON.parse(create.body) as { ok: boolean; todo: { id: string; text: string; dueAt: number } };
    assert.equal(created.ok, true);
    assert.equal(created.todo.text, '交周报');
    assert.equal(created.todo.dueAt, 1793000000000);

    const listed = JSON.parse((await call('/dsh-pet-7340/todos')).body) as { todos: Array<{ id: string }> };
    assert.ok(
      listed.todos.some((todo) => todo.id === created.todo.id),
      '新建的待办必须出现在清单里',
    );

    const patched = JSON.parse(
      (await call('/dsh-pet-7340/todos/' + created.todo.id, 'PATCH', JSON.stringify({ done: true }))).body,
    ) as { ok: boolean; todo: { done: boolean } };
    assert.equal(patched.ok, true);
    assert.equal(patched.todo.done, true);

    const removed = JSON.parse((await call('/dsh-pet-7340/todos/' + created.todo.id, 'DELETE')).body) as {
      removed: number;
    };
    assert.equal(removed.removed, 1);
    const after = JSON.parse((await call('/dsh-pet-7340/todos')).body) as { todos: Array<{ id: string }> };
    assert.equal(
      after.todos.some((todo) => todo.id === created.todo.id),
      false,
      '删除后不得再出现在清单里',
    );
  });
});

describe('/notes —— 笔记清单的完整往返', () => {
  test('新建 → 列表 → 改 → 关联待办 → 删待办后自动解绑 → 删除', async () => {
    // ① 先建一条待办，作为关联目标
    const todoCreated = JSON.parse(
      (await call('/dsh-pet-7340/todos', 'POST', JSON.stringify({ text: '常州大屏改版', dueAt: null }))).body,
    ) as { ok: boolean; todo: { id: string } };
    const todoId = todoCreated.todo.id;

    // ② 建一篇关联它的笔记：空标题必须回落默认文案
    const create = await call(
      '/dsh-pet-7340/notes',
      'POST',
      JSON.stringify({ body: '## 部署\n\n- build-images', category: '部署', todoId }),
    );
    assert.equal(create.status, 200);
    const created = JSON.parse(create.body) as {
      ok: boolean;
      note: { id: string; title: string; body: string; category: string | null; todoId: string | null };
    };
    assert.equal(created.ok, true);
    assert.equal(created.note.title, '未命名笔记');
    assert.equal(created.note.body, '## 部署\n\n- build-images');
    assert.equal(created.note.category, '部署');
    assert.equal(created.note.todoId, todoId);
    const noteId = created.note.id;

    // ③ 清单里能看到它，且正文随清单一次性返回（没有 GET /notes/{id}）
    const listed = JSON.parse((await call('/dsh-pet-7340/notes')).body) as {
      notes: Array<{ id: string; body: string }>;
    };
    const found = listed.notes.find((note) => note.id === noteId);
    assert.ok(found, '新建的笔记必须出现在清单里');
    assert.equal(found?.body, '## 部署\n\n- build-images');

    // ④ 待办那条要带上 noteCount（宿主 join 得出，不落盘）
    const todosWithCount = JSON.parse((await call('/dsh-pet-7340/todos')).body) as {
      todos: Array<{ id: string; noteCount: number }>;
    };
    assert.equal(
      todosWithCount.todos.find((todo) => todo.id === todoId)?.noteCount,
      1,
      '被笔记关联的待办必须带上 noteCount',
    );

    // ⑤ 改笔记
    const patched = JSON.parse(
      (await call('/dsh-pet-7340/notes/' + noteId, 'PATCH', JSON.stringify({ title: '部署命令', isPinned: true })))
        .body,
    ) as { ok: boolean; note: { title: string; isPinned: boolean } };
    assert.equal(patched.ok, true);
    assert.equal(patched.note.title, '部署命令');
    assert.equal(patched.note.isPinned, true);

    // ⑥ 删掉待办：笔记留下、关联被清掉
    assert.equal(JSON.parse((await call('/dsh-pet-7340/todos/' + todoId, 'DELETE')).body).removed as number, 1);
    const afterDetach = JSON.parse((await call('/dsh-pet-7340/notes')).body) as {
      notes: Array<{ id: string; todoId: string | null }>;
    };
    const detached = afterDetach.notes.find((note) => note.id === noteId);
    assert.ok(detached, '删待办不得连带删掉笔记');
    assert.equal(detached?.todoId, null, '删待办后必须解绑');

    // ⑦ 删笔记
    const removed = JSON.parse((await call('/dsh-pet-7340/notes/' + noteId, 'DELETE')).body) as {
      removed: number;
    };
    assert.equal(removed.removed, 1);
    const after = JSON.parse((await call('/dsh-pet-7340/notes')).body) as { notes: Array<{ id: string }> };
    assert.equal(
      after.notes.some((note) => note.id === noteId),
      false,
      '删除后不得再出现在清单里',
    );
  });
});
