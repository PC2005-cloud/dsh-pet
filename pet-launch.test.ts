/**
 * 「跑过去打开应用」的契约测试（src/host/plugin/pet-launch.ts）。
 *
 * 钉住四件事：白名单闸门（只认别名、只认 .lnk/.exe）、走位叶子写对了没有、
 * 「跑」必须带 playbackId 否则渲染端静默不播、聊天意图的接管与回退。
 *
 * 跑法：node --experimental-strip-types --test src/host/plugin/pet-launch.test.ts
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { registerPetLaunchTools, readLaunchWhitelist, resolveDesktopGeometry, resolveLaunchTarget } from './pet-launch.ts';
import { PlaybackStore } from '../playback.ts';
import { PollStateStore, type PetLeafName } from '../state.ts';
import { PoseStore } from '../pose.ts';
import type { ConfigPaths } from '../config.ts';
import type { PetRouteDeps } from '../routes/types.ts';

/** 记录一次 state 写入，供断言用。 */
interface LeafWrite {
  petId: string;
  leaf: string;
  data: Record<string, unknown>;
}

interface Harness {
  deps: PetRouteDeps;
  state: PollStateStore;
  playback: PlaybackStore;
  writes: LeafWrite[];
  tools: Map<string, { execute: (args: Record<string, unknown>, exec?: unknown) => Promise<unknown> }>;
  calls: { chat: string[] };
  lockCalls: { acquire: number; release: number };
  lockHeld: () => boolean;
  cleanup: () => void;
}

/** 建一套临时配置 + 假宿主依赖；`apps` 直接写进白名单。 */
function harness(apps: Record<string, string>, extra: Record<string, unknown> = {}): Harness {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-launch-'));
  const configPaths: ConfigPaths = {
    defaultFile: join(dir, 'default.jsonc'),
    userFile: join(dir, 'main-config.jsonc'),
    petDir: join(dir, 'pet'),
  };
  writeFileSync(
    configPaths.defaultFile,
    JSON.stringify({
      pets: [
        {
          id: 'main',
          name: 'M',
          display: 'desktop',
          size: 462,
          position: { corner: 'top-right', marginX: 24, marginY: 100 },
        },
      ],
      animations: {
        idle: ['待机呼吸休闲'],
        baifan: ['开心小跑', '侧身急躁跑'],
        clicks: ['点击回应-开心跃动'],
        moves: { default: {}, actions: [] },
      },
    }),
  );
  writeFileSync(
    join(dir, 'launch-whitelist.json'),
    JSON.stringify({
      version: 1,
      apps,
      // 让测试跑得快：整套手感参数都走白名单，改完即生效。
      runBaseMs: 60,
      runPerPx: 0.01,
      runMaxMs: 120,
      detourSide: 420,
      ...extra,
    }),
    'utf8',
  );

  const state = new PollStateStore();
  const playback = new PlaybackStore();
  const pose = new PoseStore();
  const writes: LeafWrite[] = [];
  const tools = new Map<string, { execute: (args: Record<string, unknown>, exec?: unknown) => Promise<unknown> }>();
  const calls: { chat: string[] } = { chat: [] };
  const lockCalls = { acquire: 0, release: 0 };
  let lockHeld = false;

  // 记下每次写叶子：契约测试主要靠它断言"写了什么"，比读回渲染端状态直接。
  const writePet = state.writePet.bind(state);
  state.writePet = ((petId: string, leaf: PetLeafName, data: unknown): void => {
    writes.push({ petId, leaf, data: data as Record<string, unknown> });
    writePet(petId, leaf, data);
  }) as typeof state.writePet;

  const chatWithPet = async (_petId: string, text: string) => {
    calls.chat.push(text);
    return { ok: true, text: '宠物自己的回复' };
  };

  const ctx = {
    inject: (_services: string[], callback: (toolContext: unknown) => void) =>
      callback({
        get: () => ({
          register: (definition: { name: string }) => {
            tools.set(definition.name, definition as unknown as {
              execute: (args: Record<string, unknown>, exec?: unknown) => Promise<unknown>;
            });
          },
        }),
        effect: (fn: () => unknown) => fn(),
      }),
  };

  const deps = {
    ctx,
    state,
    playback,
    pose,
    configPaths,
    chatWithPet,
    userRoot: dir,
    log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    sleep: { sleeping: () => false, wake: () => {} },
    lock: {
      // 专注模式靠"占锁"让她闭嘴（loops.ts 看到锁就跳过这只宠物的碎碎念）
      acquire: (args: { ttl?: unknown }) => {
        lockCalls.acquire += 1;
        lockHeld = true;
        return {
          ok: true,
          petId: 'main',
          lockId: 'lk-test',
          expiresAt: Date.now() + Number(args?.ttl ?? 0),
        };
      },
      release: () => {
        lockCalls.release += 1;
        lockHeld = false;
        return { ok: true, petId: 'main', released: true };
      },
      locked: () => lockHeld,
    },
  } as unknown as PetRouteDeps;

  registerPetLaunchTools(deps);

  return {
    deps,
    state,
    playback,
    writes,
    tools,
    calls,
    lockCalls,
    lockHeld: () => lockHeld,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** 造一个真实存在的假可执行文件（只校验存在性与扩展名）。 */
function fakeExe(dir: string): string {
  const file = join(dir, 'demo.exe');
  writeFileSync(file, 'MZ');
  return file;
}

/** 造一个"桌面目录"，里面放几个快捷方式/可执行文件。 */
function fakeDesktop(names: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-desktop-'));
  for (const name of names) writeFileSync(join(dir, name), 'MZ');
  return dir;
}

/** 覆盖写白名单（保留原始结构，只换内容）。 */
function writeWhitelist(userRoot: string, data: Record<string, unknown>): void {
  writeFileSync(join(userRoot, 'launch-whitelist.json'), JSON.stringify(data), 'utf8');
}

/** 读回白名单里的 apps。 */
function readApps(userRoot: string): Record<string, string> {
  const parsed = JSON.parse(readFileSync(join(userRoot, 'launch-whitelist.json'), 'utf8')) as {
    apps?: Record<string, string>;
  };
  return parsed.apps ?? {};
}

describe('白名单与目标解析', () => {
  test('白名单不存在时写一份空模板', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-wl-'));
    const read = readLaunchWhitelist(dir);
    assert.equal(read.ok, true);
    assert.deepEqual(read.ok ? read.apps : null, {});
    rmSync(dir, { recursive: true, force: true });
  });

  test('只接受 .lnk / .exe，且路径必须存在', () => {
    assert.equal(resolveLaunchTarget('C:\\Windows\\System32\\calc.txt').code, 'UNSUPPORTED_EXTENSION');
    assert.equal(resolveLaunchTarget('C:\\nope\\nope.exe').code, 'PATH_MISSING');
  });

  test('桌面空间默认按 helper 的 1920×1080 算', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-hull-'));
    const geometry = resolveDesktopGeometry(dir);
    assert.deepEqual(geometry.hull, { x: 0, y: 0, width: 1920, height: 1080 });
    assert.equal(geometry.source, 'nominal-1920x1080');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('工具：pet_launch / pet_walk / pet_open', () => {
  test('pet_launch 只认白名单别名', async () => {
    const h = harness({});
    try {
      const result = (await h.tools.get('pet_launch')!.execute({ app: '不存在的应用' })) as { ok: boolean; code: string };
      assert.equal(result.ok, false);
      assert.equal(result.code, 'NOT_IN_WHITELIST');
    } finally {
      h.cleanup();
    }
  });

  test('pet_walk 写一条 line 模式的 position 叶子', async () => {
    const h = harness({});
    try {
      const result = await h.tools.get('pet_walk')!.execute({ x: 0.5, y: 0.4, durationMs: 300, unit: 'ratio' });
      assert.equal((result as { ok: boolean }).ok, true);
      const position = h.writes.find((w) => w.leaf === 'position');
      assert.ok(position, '必须写 position 叶子');
      assert.equal(position.data.mode, 'line');
      assert.equal(position.data.x, 0.5);
      assert.equal(position.data.y, 0.4);
    } finally {
      h.cleanup();
    }
  });

  test('pet_open 默认「跑」：先点播动画（必须带 playbackId）再分段移动', async () => {
    const h = harness({});
    // 先给一个起点：没有实况时退回状态里的上一次位置。
    h.state.writePet('main', 'position', { x: 0.92, y: 0.5 });
    try {
      const demo = fakeExe(h.deps.userRoot);
      writeFileSync(
        join(h.deps.userRoot, 'launch-whitelist.json'),
        JSON.stringify({ apps: { 演示: demo }, runBaseMs: 60, runPerPx: 0.01, runMaxMs: 120 }),
        'utf8',
      );
      h.writes.length = 0;
      const result = (await h.tools.get('pet_open')!.execute({ app: '演示', dryRun: true })) as {
        ok: boolean;
        travel: string;
        glide?: { anim?: string; segments: number };
      };
      assert.equal(result.ok, true);
      assert.equal(result.travel, 'run');
      const anim = h.writes.find((w) => w.leaf === 'anim');
      assert.ok(anim, '「跑」必须写 anim 叶子');
      assert.equal(anim.data.name, '侧身急躁跑');
      assert.equal(typeof anim.data.playbackId, 'string', 'anim 必须带 playbackId，否则渲染端静默不播');
      assert.ok(['left', 'right'].includes(String(anim.data.facing)), '必须给出朝向');
      const segments = h.writes.filter((w) => w.leaf === 'position');
      assert.equal(segments.length, 6, '分段线插值必须是 6 段');
    } finally {
      h.cleanup();
    }
  });

  test('pet_open travel=walk：纯滑行，不点播动画', async () => {
    const h = harness({});
    h.state.writePet('main', 'position', { x: 0.92, y: 0.5 });
    try {
      const demo = fakeExe(h.deps.userRoot);
      writeFileSync(join(h.deps.userRoot, 'launch-whitelist.json'), JSON.stringify({ apps: { 演示: demo } }), 'utf8');
      h.writes.length = 0;
      const result = (await h.tools.get('pet_open')!.execute({
        app: '演示',
        travel: 'walk',
        durationMs: 300,
        dryRun: true,
      })) as { ok: boolean };
      assert.equal(result.ok, true);
      assert.equal(h.writes.filter((w) => w.leaf === 'anim').length, 0, 'walk 不该动动画');
      assert.equal(h.writes.filter((w) => w.leaf === 'position').length, 1, 'walk 只有一条直线');
    } finally {
      h.cleanup();
    }
  });

  test('confirmFirstTime 为 true 时首次启动需要确认，不会自己放行', async () => {
    const h = harness({}, { confirmFirstTime: true });
    try {
      const demo = fakeExe(h.deps.userRoot);
      writeFileSync(
        join(h.deps.userRoot, 'launch-whitelist.json'),
        JSON.stringify({ apps: { 演示: demo }, confirmFirstTime: true }),
        'utf8',
      );
      h.writes.length = 0;
      const result = (await h.tools.get('pet_open')!.execute({ app: '演示', dryRun: true })) as {
        ok: boolean;
        code: string;
      };
      assert.equal(result.ok, false);
      assert.equal(result.code, 'CONFIRM_REQUIRED');
      assert.equal(h.writes.length, 0, '未确认前不该走位');
    } finally {
      h.cleanup();
    }
  });
});

describe('宠物聊天里的「打开 X」', () => {
  test('命中别名时接管：回一句自己的话，不再交给宠物大脑', async () => {
    const h = harness({ 演示: join(tmpdir(), 'no-such-thing.exe') });
    try {
      const reply = (await h.deps.chatWithPet('main', '打开演示')) as { ok: boolean; text: string };
      assert.equal(reply.ok, true);
      assert.match(reply.text, /跑过去|打开/);
      assert.deepEqual(h.calls.chat, [], '命中意图后不该再调宠物的对话大脑');
    } finally {
      h.cleanup();
    }
  });

  test('否定句 / 没有动词时交还给宠物大脑', async () => {
    const h = harness({ 演示: join(tmpdir(), 'no-such-thing.exe') });
    try {
      await h.deps.chatWithPet('main', '别打开演示');
      await h.deps.chatWithPet('main', '演示是什么');
      assert.deepEqual(h.calls.chat, ['别打开演示', '演示是什么']);
    } finally {
      h.cleanup();
    }
  });
});

describe('桌面识别：她自己去找软件', () => {
  test('问「桌面上有啥」时反问，不念一串清单', async () => {
    const h = harness({}, { desktopDirs: [fakeDesktop(['微信.exe', '元宝.exe', '控制面板.exe'])] });
    try {
      const reply = (await h.deps.chatWithPet('main', '你桌面上都有啥？')) as { text: string };
      assert.match(reply.text, /你想开哪个|说要开哪个|说个名字/);
      assert.deepEqual(h.calls.chat, [], '这是她自己的话，不该交给对话大脑');
    } finally {
      h.cleanup();
    }
  });

  test('白名单没有但桌面唯一命中：直接打开并记住，不再多问一句', async () => {
    const desktop = fakeDesktop(['演示.exe']);
    // confirmFirstTime 挡住真正的启动：这条测试只关心"直接放行 + 记住"，不真的起进程
    const h = harness({}, { desktopDirs: [desktop], confirmFirstTime: true });
    try {
      const reply = (await h.deps.chatWithPet('main', '打开演示')) as { text: string };
      assert.match(reply.text, /找到啦|走/);
      assert.equal(readApps(h.deps.userRoot)['演示'], join(desktop, '演示.exe'));
    } finally {
      h.cleanup();
    }
  });

  test('桌面有多个相近名字时才问"哪一个"，说名字就开', async () => {
    const desktop = fakeDesktop(['微信读书.exe', '微信输入法.exe']);
    const h = harness({}, { desktopDirs: [desktop], confirmFirstTime: true });
    try {
      const ask = (await h.deps.chatWithPet('main', '打开微信')) as { text: string };
      assert.match(ask.text, /好几个|哪一个/);
      assert.deepEqual(readApps(h.deps.userRoot), {}, '还没挑之前不该写白名单');
      const pick = (await h.deps.chatWithPet('main', '微信输入法')) as { text: string };
      assert.match(pick.text, /微信输入法/);
      assert.equal(readApps(h.deps.userRoot)['微信输入法'], join(desktop, '微信输入法.exe'));
    } finally {
      h.cleanup();
    }
  });

  test('多候选时摇头就撤掉，不记也不打开', async () => {
    const desktop = fakeDesktop(['微信读书.exe', '微信输入法.exe']);
    const h = harness({}, { desktopDirs: [desktop] });
    try {
      await h.deps.chatWithPet('main', '打开微信');
      const reply = (await h.deps.chatWithPet('main', '不是')) as { text: string };
      assert.match(reply.text, /不动它/);
      assert.deepEqual(readApps(h.deps.userRoot), {});
    } finally {
      h.cleanup();
    }
  });

  test('桌面也没有时，她说一声、不写白名单', async () => {
    const h = harness({}, { desktopDirs: [fakeDesktop(['微信.exe'])] });
    try {
      const reply = (await h.deps.chatWithPet('main', '打开一个不存在的东西')) as { text: string };
      assert.match(reply.text, /没找到|没看到/);
      assert.deepEqual(readApps(h.deps.userRoot), {});
    } finally {
      h.cleanup();
    }
  });

  test('「老样子」打开历史里最常开的那个', async () => {
    const desktop = fakeDesktop(['演示.exe']);
    const h = harness({}, { desktopDirs: [desktop], confirmFirstTime: true });
    try {
      const whitelistFile = join(h.deps.userRoot, 'launch-whitelist.json');
      const parsed = JSON.parse(readFileSync(whitelistFile, 'utf8')) as Record<string, unknown>;
      parsed['apps'] = { 演示: join(desktop, '演示.exe') };
      writeFileSync(whitelistFile, JSON.stringify(parsed), 'utf8');
      writeFileSync(
        join(h.deps.userRoot, 'launch-history.json'),
        JSON.stringify({
          version: 1,
          launches: [
            { app: '演示', ts: 1 },
            { app: '演示', ts: 2 },
            { app: '从没进过白名单的', ts: 3 },
          ],
        }),
        'utf8',
      );
      const reply = (await h.deps.chatWithPet('main', '老样子')) as { text: string };
      assert.match(reply.text, /还是演示/);
    } finally {
      h.cleanup();
    }
  });
});

describe('关闭她开过的东西 + 回顾', () => {
  test('pet_close 没有启动记录时拒绝，不猜也不杀', async () => {
    const demo = fakeExe(mkdtempSync(join(tmpdir(), 'dsh-pet-close-')));
    const h = harness({ 演示: demo });
    try {
      const result = (await h.tools.get('pet_close')!.execute({ app: '演示' })) as {
        ok: boolean;
        code?: string;
      };
      assert.equal(result.ok, false);
      assert.equal(result.code, 'NOT_OURS');
    } finally {
      h.cleanup();
    }
  });

  test('pet_close 遇到已经不存在的 pid 时如实说"已经关掉了"', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-close2-'));
    const demo = fakeExe(dir);
    const h = harness({ 演示: demo });
    try {
      writeFileSync(
        join(h.deps.userRoot, 'launch-history.json'),
        JSON.stringify({
          version: 1,
          launches: [{ app: '演示', target: demo, pid: 999999, ts: Date.now() }],
        }),
        'utf8',
      );
      const result = (await h.tools.get('pet_close')!.execute({ app: '演示' })) as {
        ok: boolean;
        alreadyStopped?: boolean;
        code?: string;
      };
      // 沙箱里 tasklist 不可用时也必须"拒绝而不是乱杀"
      assert.ok(
        (result.ok === true && result.alreadyStopped === true) ||
          result.code === 'PROCESS_TABLE_UNAVAILABLE',
        JSON.stringify(result),
      );
    } finally {
      h.cleanup();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('「关掉 X」在聊天里被接管，回一句再去关', async () => {
    const h = harness({ 演示: join(tmpdir(), 'no-such-thing.exe') });
    try {
      const reply = (await h.deps.chatWithPet('main', '关掉演示')) as { text: string };
      assert.match(reply.text, /关掉|好/);
      assert.deepEqual(h.calls.chat, [], '命中关闭意图后不该再交给对话大脑');
    } finally {
      h.cleanup();
    }
  });

  test('「我刚才开了什么」念最近三条', async () => {
    const h = harness({ 演示: join(tmpdir(), 'no-such-thing.exe') });
    try {
      const now = Date.now();
      writeFileSync(
        join(h.deps.userRoot, 'launch-history.json'),
        JSON.stringify({
          version: 1,
          launches: [
            { app: '演示', target: 'C:\\demo.exe', pid: 1, ts: now - 60_000 },
            { app: '演示', target: 'C:\\demo.exe', pid: 2, ts: now - 30_000 },
          ],
        }),
        'utf8',
      );
      const reply = (await h.deps.chatWithPet('main', '你刚才都开了什么呀')) as { text: string };
      assert.match(reply.text, /开了演示/);
      assert.match(reply.text, /:/);
    } finally {
      h.cleanup();
    }
  });
});

describe('工作陪伴：现在在干嘛 / 专注模式', () => {
  test('「我现在在干嘛」报前台窗口（读不到也要好好说话）', async () => {
    const h = harness({});
    try {
      const reply = (await h.deps.chatWithPet('main', '我现在在干嘛呀')) as { text: string };
      assert.match(reply.text, /在「|看不到/);
      assert.deepEqual(h.calls.chat, [], '这是她自己的观察，不该交给对话大脑');
    } finally {
      h.cleanup();
    }
  });

  test('「专注 5 分钟」会占锁（碎碎念循环看到锁就跳过她）', async () => {
    const h = harness({});
    try {
      const reply = (await h.deps.chatWithPet('main', '我要专注 5 分钟')) as { text: string };
      assert.match(reply.text, /不吵你/);
      assert.equal(h.lockCalls.acquire, 1);
      assert.equal(h.lockHeld(), true);
    } finally {
      h.cleanup();
    }
  });

  test('「专注半小时」认成 30 分钟；「还剩多久」报剩余；「结束专注」放锁', async () => {
    const h = harness({});
    try {
      const start = (await h.deps.chatWithPet('main', '陪我专注半小时')) as { text: string };
      assert.match(start.text, /30 分钟/);
      const left = (await h.deps.chatWithPet('main', '还剩多久呀')) as { text: string };
      assert.match(left.text, /还剩/);
      const stop = (await h.deps.chatWithPet('main', '结束专注')) as { text: string };
      assert.match(stop.text, /不专注/);
      assert.equal(h.lockCalls.release, 1);
      assert.equal(h.lockHeld(), false);
    } finally {
      h.cleanup();
    }
  });
});

describe('站位偏移', () => {
  test('白名单的 standOffsetX 会把站位往右挪（她个子高，别压住图标列）', async () => {
    const demoDir = mkdtempSync(join(tmpdir(), 'dsh-pet-stand-'));
    const demo = fakeExe(demoDir);
    const h = harness({ 演示: demo }, { standOffsetX: 520, standOffsetY: 0 });
    try {
      h.state.writePet('main', 'position', { x: 0.95, y: 0.5 });
      h.writes.length = 0;
      const result = (await h.tools.get('pet_open')!.execute({
        app: '演示',
        dryRun: true,
      })) as { ok: boolean; dip?: { x: number } };
      assert.equal(result.ok, true);
      // 默认图标区 x=40 DIP，加上白名单的 520 → 560；默认 110 时只有 150，正好压在图标列上
      assert.equal(result.dip?.x, 560, 'offset 没生效：' + JSON.stringify(result.dip));
    } finally {
      h.cleanup();
      rmSync(demoDir, { recursive: true, force: true });
    }
  });
});
