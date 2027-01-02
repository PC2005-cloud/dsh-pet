/**
 * host 配置合并单元测试 —— 钉住 animations.events 槽位「string | string[]」校验：
 * 数组槽位（档内随机候选）必须放行；空字符串 / 空数组 / 数字 / 对象等非法槽位
 * 必须整段回退内置默认（否则会导致 events 全丢）。
 *
 * 走完整的 readAllConfig 管线（内置默认 + 用户主配置合并，与生产同一路径），
 * 不单独导出校验函数。用临时目录隔离真实文件。
 *
 * 跑法：node --experimental-strip-types --test src/host/config.test.ts
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  migrateUserConfig,
  readAllConfig,
  readUserConfig,
  removeRoundsByTs,
  saveUserConfig,
  sliceMemoryRounds,
  syncUserConfigFromDefault,
  userConfigUnparsable,
  type ConfigPaths,
} from './config.ts';

/** 内置默认配置的完整最小形态（animations 整段必须合法——合并是整段替换/整段回退） */
const BASE = {
  pets: [
    {
      id: 'main',
      name: '主宠',
      size: 462,
      balanceEnabled: false,
      whisperEnabled: false,
      workStatusEnabled: false,
      fixedEnabled: false,
      display: 'web',
      position: { corner: 'bottom-right', marginX: 40, marginY: 40 },
    },
  ],
  animations: {
    idle: ['待机'],
    turn: ['转向'],
    drag: ['拖拽'],
    clicks: ['点击'],
    moves: {
      default: { minDist: 100, maxDist: 300, margin: 100, leadSec: 0.2, tailSec: 0.2 },
      actions: [{ name: '走动', params: {} }],
    },
    categories: [],
    events: {
      balance: ['余额A'],
      whisper: ['碎碎念A'],
      workStatus: ['工作A', '工作B'],
    },
  },
  animationWeights: { idle: 10, turn: 5, move: 5 },
  physics: {
    gravity: 1400,
    restitution: 0.78,
    groundFriction: 2.5,
    ceilingBounce: true,
    throwPower: 1.0,
    petCollision: false,
  },
  whisperPrompt: '你是桌面宠物',
  chatMemoryRounds: 4,
  notificationsEnabled: true,
  eventsRefreshSec: { balance: 1800, whisper: 300 },
  workStatusTexts: [['在干活']],
};

/** 与 BASE.animations 同构、仅替换 events 的用户层 animations（顶层字段整段替换，故必须完整） */
function animationsWithEvents(events: unknown): Record<string, unknown> {
  return { ...BASE.animations, events };
}

interface Suite {
  overlay: Record<string, unknown>;
  /** 期望合并后 events.workStatus 与哪个对象一致 */
  expectWorkStatus: unknown[];
}

function cases(suite: Suite): void {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-config-test-'));
  try {
    const paths: ConfigPaths = {
      defaultFile: join(dir, 'default.jsonc'),
      userFile: join(dir, 'main-config.jsonc'),
      petDir: join(dir, 'pet'), // 不存在 = 无文件宠物，scanPetFiles 兜底
    };
    writeFileSync(paths.defaultFile, JSON.stringify(BASE));
    writeFileSync(paths.userFile, JSON.stringify(suite.overlay));
    const merged = readAllConfig(paths);
    const workStatus = (merged.main.animations as Record<string, unknown>).events as {
      workStatus: unknown[];
    };
    assert.deepEqual(workStatus.workStatus, suite.expectWorkStatus);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('readAllConfig —— events 槽位 string | string[] 校验', () => {
  test('字符串槽位原样放行（原行为不变）', () => {
    cases({
      overlay: { animations: animationsWithEvents({ workStatus: ['工作A', '工作B'] }) },
      expectWorkStatus: ['工作A', '工作B'],
    });
  });

  test('数组槽位放行（档内随机候选，完整向后兼容字符串）', () => {
    cases({
      overlay: {
        animations: animationsWithEvents({
          balance: BASE.animations.events.balance, // 既有规则：events.balance 必填非空数组（用户改 workStatus 会保留）
          whisper: BASE.animations.events.whisper,
          workStatus: [['工作思考', '开始工作'], '认真工作', '长时间工作看表', '工作被打扰', '工作结束', '摸鱼被抓'],
        }),
      },
      expectWorkStatus: [['工作思考', '开始工作'], '认真工作', '长时间工作看表', '工作被打扰', '工作结束', '摸鱼被抓'],
    });
  });

  test('空字符串槽位非法 → animations 整段回退默认', () => {
    cases({
      overlay: { animations: animationsWithEvents({ workStatus: ['工作A', ''] }) },
      expectWorkStatus: BASE.animations.events.workStatus,
    });
  });

  test('空数组槽位非法 → 整段回退默认', () => {
    cases({
      overlay: { animations: animationsWithEvents({ workStatus: [['工作A'], []] }) },
      expectWorkStatus: BASE.animations.events.workStatus,
    });
  });

  test('数组内空字符串成员非法 → 整段回退默认', () => {
    cases({
      overlay: { animations: animationsWithEvents({ workStatus: [['工作A', ''], '工作B'] }) },
      expectWorkStatus: BASE.animations.events.workStatus,
    });
  });

  test('数字/对象槽位非法 → 整段回退默认', () => {
    for (const bad of [42 as unknown, { name: 'x' } as unknown, null as unknown, true as unknown]) {
      cases({
        overlay: { animations: animationsWithEvents({ workStatus: [bad, '工作B'] }) },
        expectWorkStatus: BASE.animations.events.workStatus,
      });
    }
  });
});

describe('readAllConfig —— events 缺失仍回退默认（既有行为不回退）', () => {
  test('用户层完全没写 animations → 用内置默认', () => {
    cases({
      overlay: { whisperPrompt: '改个提示词' },
      expectWorkStatus: BASE.animations.events.workStatus,
    });
  });
});

describe('readAllConfig —— animations.sleep（可选段）校验', () => {
  /** 用给定 sleep 覆盖内置默认的 animations，读回成品里 main 条目的 animations */
  function mergedAnimations(sleep: unknown): Record<string, unknown> {
    const animations = sleep === undefined ? BASE.animations : { ...BASE.animations, sleep };
    return readAllConfig(withBase({}, { animations })).main.animations as Record<string, unknown>;
  }

  test('合法的一整套原样保留（start / loop / end 三个候选数组）', () => {
    const sleep = [{ start: ['蹲-开始'], loop: ['蹲-循环'], end: ['蹲-起来'] }];
    assert.deepEqual(mergedAnimations(sleep).sleep, sleep);
  });

  test('不写 sleep：合法，该条目只是没有睡觉功能（其余动画不受影响）', () => {
    const anim = mergedAnimations(undefined);
    assert.equal(anim.sleep, undefined);
    assert.deepEqual(anim.idle, BASE.animations.idle);
  });

  test('非法形态整段回退默认：空套数组 / 空段 / 缺段 / 空串成员 / 非字符串成员 / 非数组', () => {
    const bad: unknown[] = [
      [],
      [{ start: [], loop: ['蹲-循环'], end: ['蹲-起来'] }],
      [{ start: ['蹲-开始'], loop: ['蹲-循环'] }],
      [{ start: ['蹲-开始'], loop: ['蹲-循环'], end: [''] }],
      [{ start: ['蹲-开始'], loop: ['蹲-循环'], end: [1] }],
      'sleep',
    ];
    for (const sleep of bad) {
      assert.deepEqual(mergedAnimations(sleep), BASE.animations, `非法 sleep 必须整段回退：${JSON.stringify(sleep)}`);
    }
  });

  test('种类文件自己写 animations 但不写 sleep：合法，只是该种类没有睡觉功能', () => {
    const paths = withBase({});
    mkdirSync(paths.petDir, { recursive: true });
    writeFileSync(
      join(paths.petDir, 'pig-config.json'),
      JSON.stringify({
        pets: [{ id: 'pig1', name: '猪', display: 'web' }],
        animations: BASE.animations,
        animationWeights: BASE.animationWeights,
      }),
    );
    const pig = readAllConfig(paths).pig.animations as Record<string, unknown>;
    assert.equal(pig.sleep, undefined);
    assert.deepEqual(pig.idle, BASE.animations.idle, '没写 sleep 不得让整份 animations 失效');
  });
});

describe('readAllConfig —— animations.baifan（内置玩法动画，可选段）校验', () => {
  /** 用给定 baifan 覆盖内置默认的 animations，读回成品里 main 条目的 animations */
  function mergedAnimations(baifan: unknown): Record<string, unknown> {
    const animations = baifan === undefined ? BASE.animations : { ...BASE.animations, baifan };
    return readAllConfig(withBase({}, { animations })).main.animations as Record<string, unknown>;
  }

  /** 合法的五个槽位（顺序即玩法契约，见 shared/types 的 Animations） */
  const SLOTS = ['跑向底部', '侧身追', '期待', '吃碗饭', '吃饭团'];

  test('合法的五个名字原样保留', () => {
    assert.deepEqual(mergedAnimations(SLOTS).baifan, SLOTS);
  });

  test('不写 baifan：合法，该条目只是没有这个玩法（其余动画不受影响）', () => {
    const anim = mergedAnimations(undefined);
    assert.equal(anim.baifan, undefined);
    assert.deepEqual(anim.idle, BASE.animations.idle);
  });

  test('非法形态整段回退默认：少一个 / 多一个 / 空串 / 非字符串 / 非数组', () => {
    const bad: unknown[] = [
      ['跑向底部', '侧身追', '期待', '吃碗饭'],
      [...SLOTS, '吃饭团'],
      ['跑向底部', '侧身追', '期待', '吃碗饭', ''],
      ['跑向底部', '侧身追', '期待', '吃碗饭', 1],
      'baifan',
    ];
    for (const baifan of bad) {
      assert.deepEqual(
        mergedAnimations(baifan),
        BASE.animations,
        `非法 baifan 必须整段回退：${JSON.stringify(baifan)}`,
      );
    }
  });
});

/** 跑一趟 readAllConfig：base 为内置默认（可注入表情包开关），overlay 为用户层 */
function withBase(baseExtra: Record<string, unknown>, overlay?: Record<string, unknown>): ConfigPaths {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-config-test-'));
  const paths: ConfigPaths = {
    defaultFile: join(dir, 'default.jsonc'),
    userFile: join(dir, 'main-config.jsonc'),
    petDir: join(dir, 'pet'),
  };
  writeFileSync(paths.defaultFile, JSON.stringify({ ...BASE, ...baseExtra }));
  if (overlay) writeFileSync(paths.userFile, JSON.stringify(overlay));
  return paths;
}

/** 跑一趟 saveUserConfig：返回写入用户层的对象（null = 被 sanitize 拒绝） */
function saveOnce(body: Record<string, unknown>, existing?: Record<string, unknown>): Record<string, unknown> | null {
  return saveUserConfig(body, existing) as Record<string, unknown> | null;
}

/** 建一套路径：默认文件 = BASE；用户层原文由调用方给（可带注释） */
function pathsWithUser(raw: string | null): { paths: ConfigPaths; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-user-config-'));
  const paths: ConfigPaths = {
    defaultFile: join(dir, 'default.jsonc'),
    userFile: join(dir, 'main-config.jsonc'),
    legacyUserFile: join(dir, 'main-config.json'),
    petDir: join(dir, 'pet'),
  };
  writeFileSync(paths.defaultFile, JSON.stringify(BASE));
  if (raw !== null) writeFileSync(paths.userFile, raw);
  return { paths, dir };
}

describe('migrateUserConfig —— 老用户 main-config.json → main-config.jsonc', () => {
  /** 只在旧路径写一份用户层（模拟升级前的老用户） */
  function legacyOnly(raw: string): { paths: ConfigPaths; dir: string } {
    const { paths, dir } = pathsWithUser(null);
    writeFileSync(paths.legacyUserFile as string, raw);
    return { paths, dir };
  }

  test('旧文件存在、新文件不存在 → 重命名（内容一字不动），旧文件消失', () => {
    const raw = '// 老用户的配置\n{\n  "physics": ' + JSON.stringify(BASE.physics) + '\n}\n';
    const { paths, dir } = legacyOnly(raw);
    try {
      const logs: string[] = [];
      assert.equal(
        migrateUserConfig(paths, (m) => logs.push(m)),
        true,
      );
      assert.equal(existsSync(paths.legacyUserFile as string), false, '旧文件应已重命名走');
      assert.equal(readFileSync(paths.userFile, 'utf8'), raw, '新文件内容必须与旧文件逐字节一致');
      assert.equal(logs.length, 1, '迁移应留一条日志');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('新文件已存在 → 什么都不做（绝不用旧文件覆盖新文件）', () => {
    const { paths, dir } = pathsWithUser('{ "physics": ' + JSON.stringify(BASE.physics) + ' }\n');
    try {
      writeFileSync(paths.legacyUserFile as string, '{ "physics": { "gravity": 1 } }');
      assert.equal(migrateUserConfig(paths), false);
      assert.equal(existsSync(paths.legacyUserFile as string), true, '旧文件保持原样');
      assert.equal(readUserConfig(paths)?.physics !== undefined, true, '生效的仍是新文件');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('旧文件不存在 → 什么都不做（首次使用）', () => {
    const { paths, dir } = pathsWithUser(null);
    try {
      assert.equal(migrateUserConfig(paths), false);
      assert.equal(existsSync(paths.userFile), false, '不凭空造文件');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('未迁移（迁移失败/未跑）时读取回落旧路径：配置照样生效', () => {
    const { paths, dir } = legacyOnly('{ "physics": ' + JSON.stringify(BASE.physics) + ' }\n');
    try {
      assert.equal(readUserConfig(paths)?.physics !== undefined, true, '读回落旧 .json');
      assert.equal(userConfigUnparsable(paths), false, '旧路径合法 → 不是损坏');
      assert.deepEqual(readAllConfig(paths).main.physics, BASE.physics);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('userConfigUnparsable —— 保存前的损坏预检（损坏时必须弹窗，不许静默丢配置）', () => {
  test('真损坏（语法错误）→ true：宿主据此回 409，不写盘', () => {
    const { paths, dir } = pathsWithUser('{ "physics": { 这不是 JSON');
    try {
      assert.equal(userConfigUnparsable(paths), true);
      assert.equal(readUserConfig(paths), undefined, '前置：损坏时确实读不出既有字段（白名单重建会丢内容）');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('带注释但合法（同步写入的原文）→ false：不是损坏，正常保存', () => {
    const { paths, dir } = pathsWithUser('// 注释\n{\n  "physics": ' + JSON.stringify(BASE.physics) + '\n}\n');
    try {
      assert.equal(userConfigUnparsable(paths), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('文件不存在 → false：首次保存没有东西可丢，不打扰用户', () => {
    const { paths, dir } = pathsWithUser(null);
    try {
      assert.equal(userConfigUnparsable(paths), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('readUserConfig —— 用户层读取必须容忍 JSONC 注释（保存丢字段的回归）', () => {
  test('「同步」写入的带注释原文：readUserConfig 解析得出（严格 JSON.parse 会 undefined）', () => {
    const { paths, dir } = pathsWithUser(
      '// 顶部注释\n{\n  /* 块注释 */\n  "physics": ' + JSON.stringify(BASE.physics) + '\n}\n',
    );
    try {
      assert.throws(() => JSON.parse(readFileSync(paths.userFile, 'utf8')), '前置：严格 JSON.parse 确实读不了');
      const existing = readUserConfig(paths);
      assert.ok(existing, '带注释的用户层必须能被 readUserConfig 解析');
      assert.deepEqual(existing.physics, BASE.physics);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('带注释的用户层 + 保存：高级字段（animations/physics/memes）全部保留', () => {
    const { paths, dir } = pathsWithUser(
      '// 用户手改的配置\n{\n' +
        '  "animations": ' +
        JSON.stringify(BASE.animations) +
        ',\n  "physics": ' +
        JSON.stringify(BASE.physics) +
        ',\n  "memes": { "可爱": "我改过的描述" }\n}\n',
    );
    try {
      const out = saveUserConfig({ pets: PETS, notificationsEnabled: true }, readUserConfig(paths)) as Record<
        string,
        unknown
      >;
      assert.deepEqual(out.animations, BASE.animations, 'animations 不得在保存时丢失');
      assert.deepEqual(out.physics, BASE.physics, 'physics 不得在保存时丢失');
      assert.deepEqual(out.memes, { 可爱: '我改过的描述' }, '手写的 memes 不得在保存时丢失');
      assert.equal(out.notificationsEnabled, true, '白名单字段仍以请求体为准');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('用户层不存在 / 损坏 → undefined（按无既有字段处理，不阻塞保存）', () => {
    const missing = pathsWithUser(null);
    try {
      assert.equal(readUserConfig(missing.paths), undefined);
    } finally {
      rmSync(missing.dir, { recursive: true, force: true });
    }
    const broken = pathsWithUser('{ 这不是 JSON');
    try {
      assert.equal(readUserConfig(broken.paths), undefined);
    } finally {
      rmSync(broken.dir, { recursive: true, force: true });
    }
  });
});

describe('saveUserConfig —— 系统托盘开关（trayEnabled）', () => {
  test('非法值整包拒绝（与其它全局布尔同口径，不静默丢用户输入）', () => {
    assert.equal(saveUserConfig({ pets: PETS, trayEnabled: 'false' }, undefined), null);
    assert.equal(saveUserConfig({ pets: PETS, trayEnabled: 0 }, undefined), null);
  });

  test('请求体没带 → 透传磁盘旧值（不得把用户关掉的托盘又打开）', () => {
    const out = saveUserConfig({ pets: PETS }, { trayEnabled: false }) as Record<string, unknown>;
    assert.equal(out.trayEnabled, false);
  });

  test('请求体带了 → 以请求体为准', () => {
    const out = saveUserConfig({ pets: PETS, trayEnabled: false }, { trayEnabled: true }) as Record<string, unknown>;
    assert.equal(out.trayEnabled, false);
  });
});

describe('saveUserConfig —— 桌面窗口置顶开关（alwaysOnTop）', () => {
  test('非法值整包拒绝（与其它全局布尔同口径）', () => {
    assert.equal(saveUserConfig({ pets: PETS, alwaysOnTop: 'false' }, undefined), null);
    assert.equal(saveUserConfig({ pets: PETS, alwaysOnTop: 0 }, undefined), null);
  });

  test('请求体没带 → 透传磁盘旧值（不得把用户关闭的置顶重新打开）', () => {
    const out = saveUserConfig({ pets: PETS }, { alwaysOnTop: false }) as Record<string, unknown>;
    assert.equal(out.alwaysOnTop, false);
  });

  test('请求体带了 → 以请求体为准', () => {
    const out = saveUserConfig({ pets: PETS, alwaysOnTop: false }, { alwaysOnTop: true }) as Record<string, unknown>;
    assert.equal(out.alwaysOnTop, false);
  });
});

describe('saveUserConfig —— 显示任务栏开关（showInTaskbar）', () => {
  test('非法值整包拒绝（与其它全局布尔同口径）', () => {
    assert.equal(saveUserConfig({ pets: PETS, showInTaskbar: 'true' }, undefined), null);
    assert.equal(saveUserConfig({ pets: PETS, showInTaskbar: 1 }, undefined), null);
  });

  test('请求体没带 → 透传磁盘旧值（不得把用户开启的显示任务栏又关闭）', () => {
    const out = saveUserConfig({ pets: PETS }, { showInTaskbar: true }) as Record<string, unknown>;
    assert.equal(out.showInTaskbar, true);
  });

  test('请求体带了 → 以请求体为准', () => {
    const out = saveUserConfig({ pets: PETS, showInTaskbar: true }, { showInTaskbar: false }) as Record<
      string,
      unknown
    >;
    assert.equal(out.showInTaskbar, true);
  });
});

describe('saveUserConfig —— 独立模式端口（port 白名单 + 透传保留）', () => {
  test('合法端口落盘', () => {
    assert.equal(saveOnce({ pets: PETS, port: 17340 })?.port, 17340);
  });

  test('非法值整包拒绝（与读取侧同一套范围）', () => {
    for (const port of [0, 65536, -1, 1.5, '17340', null]) {
      assert.equal(saveOnce({ pets: PETS, port }), null, JSON.stringify(port));
    }
  });

  test('请求体没带 → 透传磁盘旧值；磁盘也没有时不凭空写入', () => {
    const kept = saveOnce({ pets: PETS }, { pets: PETS, port: 20000 });
    assert.equal(kept?.port, 20000);
    assert.equal('port' in (saveOnce({ pets: PETS }) ?? {}), false);
  });

  test('请求体带了 → 以请求体为准', () => {
    const out = saveOnce({ pets: PETS, port: 17340 }, { pets: PETS, port: 20000 });
    assert.equal(out?.port, 17340);
  });
});

describe('saveUserConfig —— 悬浮显示名字开关（nameTooltipEnabled）', () => {
  test('非法值整包拒绝（与其它全局布尔同口径）', () => {
    assert.equal(saveUserConfig({ pets: PETS, nameTooltipEnabled: 'false' }, undefined), null);
    assert.equal(saveUserConfig({ pets: PETS, nameTooltipEnabled: 1 }, undefined), null);
  });

  test('请求体没带 → 透传磁盘旧值（不得把用户关掉的提示又打开）', () => {
    const out = saveUserConfig({ pets: PETS }, { nameTooltipEnabled: false }) as Record<string, unknown>;
    assert.equal(out.nameTooltipEnabled, false);
  });

  test('请求体带了 → 以请求体为准', () => {
    const out = saveUserConfig({ pets: PETS, nameTooltipEnabled: false }, { nameTooltipEnabled: true }) as Record<
      string,
      unknown
    >;
    assert.equal(out.nameTooltipEnabled, false);
  });
});

describe('saveUserConfig —— 自动化任务静默开关（automationSilent）', () => {
  test('非法值整包拒绝（与其它全局布尔同口径）', () => {
    assert.equal(saveUserConfig({ pets: PETS, automationSilent: 'false' }, undefined), null);
    assert.equal(saveUserConfig({ pets: PETS, automationSilent: 1 }, undefined), null);
  });

  test('请求体没带 → 透传磁盘旧值', () => {
    const out = saveUserConfig({ pets: PETS }, { automationSilent: true }) as Record<string, unknown>;
    assert.equal(out.automationSilent, true);
  });

  test('请求体带了 → 以请求体为准', () => {
    const out = saveUserConfig({ pets: PETS, automationSilent: true }, { automationSilent: false }) as Record<
      string,
      unknown
    >;
    assert.equal(out.automationSilent, true);
  });
});

describe('saveUserConfig —— 一级菜单（menu）', () => {
  test('非法值整包拒绝：不是字符串数组、或元素为空串，都当没写', () => {
    assert.equal(saveUserConfig({ pets: PETS, menu: 'chat' }, undefined), null);
    assert.equal(saveUserConfig({ pets: PETS, menu: [1] }, undefined), null);
    assert.equal(saveUserConfig({ pets: PETS, menu: ['  '] }, undefined), null);
  });

  test('请求体没带 → 透传磁盘旧值（设置页不碰它时不该丢用户的自定义菜单）', () => {
    const out = saveUserConfig({ pets: PETS }, { menu: ['chat'] }) as Record<string, unknown>;
    assert.deepEqual(out.menu, ['chat']);
  });

  test('请求体带了 → 以请求体为准；空数组是有效值（恢复默认）', () => {
    const out = saveUserConfig({ pets: PETS, menu: [] }, { menu: ['chat'] }) as Record<string, unknown>;
    assert.deepEqual(out.menu, [], '空数组代表「没配过」，不能被当成没传而保留旧值');
  });
});

describe('saveUserConfig —— 天气城市覆盖（environmentCity）', () => {
  test('非法值整包拒绝：非字符串与超长都不收', () => {
    assert.equal(saveUserConfig({ pets: PETS, environmentCity: 42 }, undefined), null);
    assert.equal(saveUserConfig({ pets: PETS, environmentCity: '城'.repeat(33) }, undefined), null);
  });

  test('空串是有效值：清空 = 恢复自动定位，必须落盘', () => {
    const out = saveUserConfig(
      { pets: PETS, environmentCity: '' },
      {
        environmentCity: '南京市',
      },
    ) as Record<string, unknown>;
    assert.equal(out.environmentCity, '');
  });

  test('请求体带了 → 去首尾空白后写入', () => {
    const out = saveUserConfig({ pets: PETS, environmentCity: '  扬州市  ' }, undefined) as Record<string, unknown>;
    assert.equal(out.environmentCity, '扬州市');
  });

  test('请求体没带 → 透传磁盘旧值（不得把用户填的城市抹掉）', () => {
    const out = saveUserConfig({ pets: PETS }, { environmentCity: '扬州市' }) as Record<string, unknown>;
    assert.equal(out.environmentCity, '扬州市');
  });
});

describe('readAllConfig —— 天气城市覆盖（只读 main）', () => {
  test('用户层写了 → 取用户层的值', () => {
    const merged = readAllConfig(withBase({ environmentCity: '' }, { environmentCity: '扬州市' }));
    assert.equal(merged.main.environmentCity, '扬州市');
  });

  test('用户层没写 → 取内置默认（空串 = 跟随 IP 自动定位）', () => {
    const merged = readAllConfig(withBase({ environmentCity: '' }));
    assert.equal(merged.main.environmentCity, '');
  });

  test('用户层写了非法值 → 告警并回退默认', () => {
    const merged = readAllConfig(withBase({ environmentCity: '' }, { environmentCity: 42 }));
    assert.equal(merged.main.environmentCity, '');
  });
});

describe('readAllConfig —— 唤起协议名（只读 main）', () => {
  test('用户层写了协议名 → 取用户层的值', () => {
    const merged = readAllConfig(withBase({ revealScheme: 'dsh' }, { revealScheme: 'lobsterai' }));
    assert.equal(merged.main.revealScheme, 'lobsterai');
  });

  test('用户层没写 → 取内置默认 dsh', () => {
    const merged = readAllConfig(withBase({ revealScheme: 'dsh' }));
    assert.equal(merged.main.revealScheme, 'dsh');
  });

  test('整条 URL / 大写 / 空串 / 非字符串 → 告警并回退默认', () => {
    for (const bad of ['dsh://open', 'Dsh', 'dsh open', '', 42]) {
      const merged = readAllConfig(withBase({ revealScheme: 'dsh' }, { revealScheme: bad }));
      assert.equal(merged.main.revealScheme, 'dsh', `非法值 ${JSON.stringify(bad)} 应回退默认`);
    }
  });
});

describe('saveUserConfig —— 唤起协议名不是白名单字段', () => {
  test('请求体没带 → 从磁盘原样透传（设置页保存不得抹掉手改的键）', () => {
    const out = saveUserConfig({ pets: PETS }, { revealScheme: 'lobsterai' }) as Record<string, unknown>;
    assert.equal(out.revealScheme, 'lobsterai');
  });
});

describe('saveUserConfig —— 长期记忆（memory 整段）', () => {
  const MEMORY = {
    provider: 'powercontext',
    powercontext: { endpoint: 'http://127.0.0.1:8000', token: 'tk', optimizeQuery: true },
  };

  test('非法值整包拒绝：缺 provider、缺 powercontext、地址非 http(s)、开关非布尔都不收', () => {
    assert.equal(saveUserConfig({ pets: PETS, memory: { provider: 'native' } }, undefined), null);
    assert.equal(saveUserConfig({ pets: PETS, memory: { ...MEMORY, provider: '   ' } }, undefined), null);
    assert.equal(
      saveUserConfig(
        { pets: PETS, memory: { ...MEMORY, powercontext: { endpoint: 'x', token: '', optimizeQuery: false } } },
        undefined,
      ),
      null,
    );
    assert.equal(
      saveUserConfig(
        { pets: PETS, memory: { ...MEMORY, powercontext: { ...MEMORY.powercontext, optimizeQuery: 'yes' } } },
        undefined,
      ),
      null,
    );
    assert.equal(saveUserConfig({ pets: PETS, memory: 'powercontext' }, undefined), null);
  });

  test('整段 trim 后落盘，请求体多带的键不写进用户层', () => {
    const out = saveUserConfig(
      {
        pets: PETS,
        memory: {
          provider: ' powercontext ',
          powercontext: { endpoint: ' http://127.0.0.1:8000 ', token: ' tk ', optimizeQuery: true, extra: 1 },
          extra: 2,
        },
      },
      undefined,
    ) as Record<string, unknown>;
    assert.deepEqual(out.memory, MEMORY);
  });

  test('请求体没带 → 透传磁盘旧值（不得把已配的记忆段抹掉）', () => {
    const out = saveUserConfig({ pets: PETS }, { memory: MEMORY }) as Record<string, unknown>;
    assert.deepEqual(out.memory, MEMORY);
  });
});

describe('readAllConfig —— 长期记忆', () => {
  const BASE = { memory: { provider: 'native', powercontext: { endpoint: '', token: '', optimizeQuery: false } } };

  test('用户层写了 → 取用户层的值', () => {
    const merged = readAllConfig(
      withBase(BASE, {
        memory: {
          provider: 'powercontext',
          powercontext: { endpoint: 'http://127.0.0.1:8000', token: 'tk', optimizeQuery: false },
        },
      }),
    );
    assert.deepEqual(merged.main.memory, {
      provider: 'powercontext',
      powercontext: { endpoint: 'http://127.0.0.1:8000', token: 'tk', optimizeQuery: false },
    });
  });

  test('用户层写了非法值 → 告警并回退内置默认（整段替换，不逐子键补）', () => {
    const merged = readAllConfig(withBase(BASE, { memory: { provider: 'powercontext' } }));
    assert.deepEqual(merged.main.memory, BASE.memory);
  });
});
describe('JSONC 配置读取：字符串中的注释标记与转义', () => {
  const prompts = [
    '请原样解释 // 示例 这段文字',
    '请原样解释 /* 示例 */ 这段文字',
    '链接 https://example.test/a//b?q=/*text*/',
    '请解释 "引号内的 // 内容" 和 /* 内容 */',
    String.raw`反斜杠 \\ 与转义引号 \" 后面的 // 内容`,
    '结尾反斜杠 \\',
  ];

  for (const whisperPrompt of prompts) {
    test(`读取与合并原样保留 ${JSON.stringify(whisperPrompt)}`, () => {
      const overlay = { whisperPrompt, metadata: { '/* 字段名 */': '// 字段值' } };
      const { paths, dir } = pathsWithUser('// 外部行注释\n' + JSON.stringify(overlay) + '\n/* 外部块注释 */');
      try {
        assert.deepEqual(readUserConfig(paths), overlay);
        assert.equal(userConfigUnparsable(paths), false);
        assert.equal(readAllConfig(paths).main.whisperPrompt, whisperPrompt);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  test('注释中的引号和注释标记不影响 CRLF、CR 与文件末尾行注释', () => {
    const { paths, dir } = pathsWithUser(
      '// " /* 行注释\r\n{\r  /* " // 块注释\r\n */ "chatMemoryRounds": 3\r}\r// 文件末尾',
    );
    try {
      assert.deepEqual(readUserConfig(paths), { chatMemoryRounds: 3 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('读取后保存保留提示词内容及高级配置', () => {
    const overlay = { whisperPrompt: '解释 // 和 /* */', physics: BASE.physics, animations: BASE.animations };
    const { paths, dir } = pathsWithUser(JSON.stringify(overlay));
    try {
      const out = saveUserConfig({ pets: BASE.pets }, readUserConfig(paths)) as Record<string, unknown>;
      assert.equal(out.whisperPrompt, overlay.whisperPrompt);
      assert.deepEqual(out.physics, overlay.physics);
      assert.deepEqual(out.animations, overlay.animations);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  for (const raw of ['{"chatMemoryRounds": 1/* 注释 */2}', '{"chatMemoryRounds": 3} /* 未结束']) {
    test(`拒绝损坏的配置 ${raw}`, () => {
      const { paths, dir } = pathsWithUser(raw);
      try {
        assert.equal(readUserConfig(paths), undefined);
        assert.equal(userConfigUnparsable(paths), true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});

const PETS = BASE.pets;

describe('saveUserConfig pet IDs', () => {
  test('rejects repeated IDs before writing a configuration that would lose a pet', () => {
    assert.equal(
      saveOnce({
        pets: [
          { ...PETS[0], name: 'first' },
          { ...PETS[0], name: 'second' },
        ],
      }),
      null,
    );
  });

  test('rejects IDs that collide after the same trimming used during reads', () => {
    assert.equal(
      saveOnce({
        pets: [
          { ...PETS[0], id: ' main ' },
          { ...PETS[0], id: 'main' },
        ],
      }),
      null,
    );
  });

  test('rejects blank and non-string IDs instead of writing unreadable entries', () => {
    for (const id of ['', '   ', '\t\n', 42, true, null, {}, ['main']]) {
      assert.equal(saveOnce({ pets: [{ ...PETS[0], id }] }), null, JSON.stringify(id));
    }
  });

  test('canonical IDs survive a save/read round trip, including Chinese IDs', () => {
    const clean = saveOnce({
      pets: [
        { ...PETS[0], id: ' main ' },
        { ...PETS[0], id: ' 副宠 ' },
      ],
    });
    assert.ok(clean);
    const pets = clean.pets as Record<string, unknown>[];
    assert.deepEqual(
      pets.map((p) => p.id),
      ['main', '副宠'],
    );
    const paths = withBase({}, clean);
    try {
      assert.deepEqual(
        (readAllConfig(paths).main.pets as Record<string, unknown>[]).map((p) => p.id),
        ['main', '副宠'],
      );
    } finally {
      rmSync(dirname(paths.defaultFile), { recursive: true, force: true });
    }
  });

  test('keeps distinct case-sensitive IDs and allows matching display names', () => {
    const clean = saveOnce({
      pets: [
        { ...PETS[0], id: 'Blue' },
        { ...PETS[0], id: 'blue' },
      ],
    });
    assert.ok(clean);
    assert.deepEqual(
      (clean.pets as Record<string, unknown>[]).map((p) => p.id),
      ['Blue', 'blue'],
    );
  });

  test('retains the ID length limit and path character restrictions', () => {
    assert.ok(saveOnce({ pets: [{ ...PETS[0], id: 'a'.repeat(64) }] }));
    for (const id of ['a'.repeat(65), 'pet/name', 'pet\\name', 'pet:name', 'pet\0name']) {
      assert.equal(saveOnce({ pets: [{ ...PETS[0], id }] }), null);
    }
  });
});

describe('saveUserConfig —— 表情包配图开关（白名单 + 透传保留）', () => {
  test('两个配图开关随请求体写入', () => {
    const out = saveOnce({ pets: PETS, whisperImageEnabled: true, chatImageEnabled: true });
    assert.equal(out?.whisperImageEnabled, true);
    assert.equal(out?.chatImageEnabled, true);
  });

  test('未传开关时不写入（不凭空造字段）', () => {
    const out = saveOnce({ pets: PETS });
    assert.equal('whisperImageEnabled' in (out ?? {}), false);
    assert.equal('chatImageEnabled' in (out ?? {}), false);
  });

  test('开关传非布尔 → 整体拒绝（宿主回 400）', () => {
    assert.equal(saveOnce({ pets: PETS, whisperImageEnabled: 'yes' }), null);
    assert.equal(saveOnce({ pets: PETS, chatImageEnabled: 1 }), null);
  });

  test('手写的 memes 映射表被透传保留（设置页保存不抹掉）', () => {
    const memes = { 可爱: '我改过的描述' };
    const out = saveOnce({ pets: PETS, whisperImageEnabled: false }, { pets: PETS, memes });
    assert.deepEqual(out?.memes, memes);
  });

  test('请求体的开关值覆盖磁盘旧值（不被 existing 反向覆盖）', () => {
    const out = saveOnce(
      { pets: PETS, whisperImageEnabled: true },
      { pets: PETS, whisperImageEnabled: false, chatImageEnabled: true },
    );
    assert.equal(out?.whisperImageEnabled, true); // 请求体优先
    assert.equal(out?.chatImageEnabled, true); // 未传的旧值仍透传保留
  });
});

describe('saveUserConfig —— 对话动作联动开关（白名单 + 透传保留）', () => {
  test('随请求体写入，缺省不凭空造字段', () => {
    const out = saveOnce({ pets: PETS, chatAnimationEnabled: false });
    assert.equal(out?.chatAnimationEnabled, false);
    assert.equal('chatAnimationEnabled' in (saveOnce({ pets: PETS }) ?? {}), false);
  });

  test('传非布尔 → 整体拒绝（宿主回 400）', () => {
    assert.equal(saveOnce({ pets: PETS, chatAnimationEnabled: 'yes' }), null);
  });

  test('请求体传了就覆盖磁盘旧值', () => {
    const out = saveOnce({ pets: PETS, chatAnimationEnabled: true }, { pets: PETS, chatAnimationEnabled: false });
    assert.equal(out?.chatAnimationEnabled, true);
  });
});

describe('readAllConfig —— 对话动作联动开关合并（用户层可覆盖 / 非法回退默认）', () => {
  test('内置默认 true；用户层写 false → 读 false', () => {
    assert.equal(readAllConfig(withBase({ chatAnimationEnabled: true })).main.chatAnimationEnabled, true);
    assert.equal(
      readAllConfig(withBase({ chatAnimationEnabled: true }, { chatAnimationEnabled: false })).main
        .chatAnimationEnabled,
      false,
    );
  });

  test('用户层写了非法值 → 回退内置默认', () => {
    assert.equal(
      readAllConfig(withBase({ chatAnimationEnabled: true }, { chatAnimationEnabled: 'yes' })).main
        .chatAnimationEnabled,
      true,
    );
  });
});

describe('readAllConfig —— 表情包开关合并（缺失取默认 / 非法回退默认）', () => {
  test('内置默认有值 → 用户层没写时读得到', () => {
    const merged = readAllConfig(withBase({ whisperImageEnabled: true, chatImageEnabled: false }));
    assert.equal(merged.main.whisperImageEnabled, true);
    assert.equal(merged.main.chatImageEnabled, false);
  });

  test('用户层写了非法值 → 回退内置默认', () => {
    const merged = readAllConfig(
      withBase({ whisperImageEnabled: true, chatImageEnabled: false }, { whisperImageEnabled: 'yes' }),
    );
    assert.equal(merged.main.whisperImageEnabled, true); // 回退默认 true
  });
});

describe('saveUserConfig / readAllConfig —— 碎碎念屏幕截图开关', () => {
  test('保存：随请求体写入；未传不凭空造字段；非布尔整体拒绝', () => {
    const out = saveOnce({ pets: PETS, whisperScreenshotEnabled: true });
    assert.equal(out?.whisperScreenshotEnabled, true);
    assert.equal('whisperScreenshotEnabled' in (saveOnce({ pets: PETS }) ?? {}), false);
    assert.equal(saveOnce({ pets: PETS, whisperScreenshotEnabled: 'yes' }), null);
  });

  test('保存：请求体传了覆盖磁盘旧值；未传时旧值透传保留', () => {
    const out = saveOnce(
      { pets: PETS, whisperScreenshotEnabled: true },
      { pets: PETS, whisperScreenshotEnabled: false },
    );
    assert.equal(out?.whisperScreenshotEnabled, true);
    const kept = saveOnce({ pets: PETS }, { pets: PETS, whisperScreenshotEnabled: true });
    assert.equal(kept?.whisperScreenshotEnabled, true);
  });

  test('读取：内置默认 false；用户层可改 true；非法值回退内置默认', () => {
    assert.equal(readAllConfig(withBase({ whisperScreenshotEnabled: false })).main.whisperScreenshotEnabled, false);
    assert.equal(
      readAllConfig(withBase({ whisperScreenshotEnabled: false }, { whisperScreenshotEnabled: true })).main
        .whisperScreenshotEnabled,
      true,
    );
    assert.equal(
      readAllConfig(withBase({ whisperScreenshotEnabled: false }, { whisperScreenshotEnabled: 'yes' })).main
        .whisperScreenshotEnabled,
      false,
    );
  });
});

describe('saveUserConfig —— 抛掷锁定开关（白名单 + 透传保留）', () => {
  test('随请求体写入', () => {
    const out = saveOnce({ pets: PETS, confineToScreen: true });
    assert.equal(out?.confineToScreen, true);
  });

  test('未传时不写入（不凭空造字段）', () => {
    const out = saveOnce({ pets: PETS });
    assert.equal('confineToScreen' in (out ?? {}), false);
  });

  test('传非布尔 → 整体拒绝（宿主回 400）', () => {
    assert.equal(saveOnce({ pets: PETS, confineToScreen: 'yes' }), null);
  });

  test('请求体的值覆盖磁盘旧值；未传时透传磁盘旧值', () => {
    const overwritten = saveOnce({ pets: PETS, confineToScreen: true }, { pets: PETS, confineToScreen: false });
    assert.equal(overwritten?.confineToScreen, true); // 请求体优先
    const kept = saveOnce({ pets: PETS }, { pets: PETS, confineToScreen: true });
    assert.equal(kept?.confineToScreen, true); // 未传的旧值仍透传保留
  });
});

describe('saveUserConfig —— 宠物固定 fixedEnabled（per-pet 白名单）', () => {
  /** 取落盘后的第 n 只宠物 */
  const petAt = (out: Record<string, unknown> | null, n = 0): Record<string, unknown> =>
    (out?.pets as Record<string, unknown>[])[n];

  test('随请求体逐宠物写入（不在白名单就会被保存悄悄丢掉——physics 的老 bug 同款）', () => {
    const out = saveOnce({ pets: [{ ...PETS[0], fixedEnabled: true }] });
    assert.equal(petAt(out).fixedEnabled, true, 'fixedEnabled 必须在 saveUserConfig 的白名单里');
  });

  test('未传时落盘即缺失（读取侧取内置默认，不凭空造值）', () => {
    // 显式构造一只「没写 fixedEnabled」的宠物：落盘对象里该键为 undefined（JSON.stringify 丢弃），
    // 合并读取时再由内置默认补上——设置页不传它时不得凭空写一个 false 进去
    const bare: Record<string, unknown> = { ...PETS[0] };
    delete bare.fixedEnabled;
    assert.equal(petAt(saveOnce({ pets: [bare] })).fixedEnabled, undefined);
  });

  test('传非布尔 → 整体拒绝（宿主回 400）', () => {
    assert.equal(saveOnce({ pets: [{ ...PETS[0], fixedEnabled: 'yes' }] }), null);
  });

  test('逐实例独立：一只 true 一只 false 都按各自的值落盘', () => {
    const out = saveOnce({
      pets: [
        { ...PETS[0], id: 'a', fixedEnabled: true },
        { ...PETS[0], id: 'b', fixedEnabled: false },
      ],
    });
    const pets = out?.pets as Record<string, unknown>[];
    assert.equal(pets.find((p) => p.id === 'a')?.fixedEnabled, true);
    assert.equal(pets.find((p) => p.id === 'b')?.fixedEnabled, false);
  });
});

describe('readAllConfig —— 实例级人设 whisperPrompt（实例覆盖 / 不填生效值）', () => {
  const petAt = (merged: Record<string, Record<string, unknown>>, n = 0): Record<string, unknown> =>
    (merged.main.pets as Record<string, unknown>[])[n];

  test('实例写了 → 原样带出（消费端据此取代条目人设）', () => {
    const merged = readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], whisperPrompt: '我是猫娘' }] }));
    assert.equal(petAt(merged).whisperPrompt, '我是猫娘');
    // 条目级那份仍在：两者靠 petPersona 二选一，合并器不做合并
    assert.equal(merged.main.whisperPrompt, BASE.whisperPrompt);
  });

  test('没写 → 结果里**没有**该键（回落条目由消费端做，合并器不填生效值）', () => {
    // 合并器一旦把条目人设填进每只实例，/pet-display（拿合并结果回调 saveUserConfig 写盘）
    // 就会把"跟随条目"固化成显式覆盖，之后改条目人设这些实例不再跟着变——这条钉住它。
    const pet = petAt(readAllConfig(withBase({})));
    assert.equal('whisperPrompt' in pet, false);
  });

  test('空串 / 纯空白 → 当没写（设置页清空输入框后提交的就是空串）', () => {
    for (const value of ['', '   \n\t ']) {
      const pet = petAt(readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], whisperPrompt: value }] })));
      assert.equal('whisperPrompt' in pet, false, `${JSON.stringify(value)} 应被当作没写`);
    }
  });

  test('显式写了非字符串 → 当没写，不抛错（脏值绝不进渲染层）', () => {
    for (const value of [42, { a: 1 }, ['x'], true]) {
      const pet = petAt(readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], whisperPrompt: value }] })));
      assert.equal('whisperPrompt' in pet, false, `${JSON.stringify(value)} 应被忽略`);
    }
  });

  test('逐实例独立：两只宠物各写各的，不互相传染', () => {
    const merged = readAllConfig(
      withBase(
        {},
        {
          pets: [
            { ...BASE.pets[0], id: 'a', whisperPrompt: 'A 的人设' },
            { ...BASE.pets[0], id: 'b' },
          ],
        },
      ),
    );
    const pets = merged.main.pets as Record<string, unknown>[];
    assert.equal(pets.find((p) => p.id === 'a')?.whisperPrompt, 'A 的人设');
    assert.equal('whisperPrompt' in (pets.find((p) => p.id === 'b') as Record<string, unknown>), false);
  });
});

describe('saveUserConfig —— 实例级人设 whisperPrompt（白名单 + 清空 = 删除覆盖）', () => {
  const petAt = (out: Record<string, unknown> | null, n = 0): Record<string, unknown> =>
    (out?.pets as Record<string, unknown>[])[n];

  test('非空字符串 → trim 后落盘（不在白名单就会被保存悄悄丢掉——physics 的老 bug 同款）', () => {
    const out = saveOnce({ pets: [{ ...PETS[0], whisperPrompt: '  我是猫娘\n' }] });
    assert.equal(petAt(out).whisperPrompt, '我是猫娘', 'whisperPrompt 必须在 saveUserConfig 的白名单里');
  });

  test('空串 / 纯空白 → 不写该键（= 删除这只宠物的覆盖、回落条目）', () => {
    for (const value of ['', '   ']) {
      assert.equal(
        'whisperPrompt' in petAt(saveOnce({ pets: [{ ...PETS[0], whisperPrompt: value }] })),
        false,
        `${JSON.stringify(value)} 不该落盘`,
      );
    }
  });

  test('未传 → 不凭空造字段（旧客户端 / 设置页不传时不得写一个空人设）', () => {
    assert.equal('whisperPrompt' in petAt(saveOnce({ pets: [{ ...PETS[0] }] })), false);
  });

  test('传了非字符串 → 整体拒绝（宿主回 400，不静默丢用户输入）', () => {
    assert.equal(saveOnce({ pets: [{ ...PETS[0], whisperPrompt: 42 }] }), null);
  });

  test('/pet-display 式往返：合并结果直接喂回 save，人设不丢（也不会被写成空串）', () => {
    const merged = readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], whisperPrompt: '我是猫娘' }] }));
    const layerPets = merged.main.pets as Record<string, unknown>[];
    assert.equal(petAt(saveOnce({ pets: layerPets })).whisperPrompt, '我是猫娘');
  });
});

describe('配置合并与保存 —— sizePercent（合法才落键，缺省按默认 20 消费）', () => {
  const petAt = (merged: Record<string, Record<string, unknown>>): Record<string, unknown> =>
    (merged.main.pets as Record<string, unknown>[])[0];

  test('实例写了合法百分比 → 原样带出', () => {
    const pet = petAt(readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], sizePercent: 40 }] })));
    assert.equal(pet.sizePercent, 40);
  });

  test('没写 → 不落键（渲染侧按默认 20，文件不长多余的键；无用户层时形状也一致）', () => {
    assert.equal('sizePercent' in petAt(readAllConfig(withBase({}))), false);
  });

  test('非数字或小于 1 → 不落键并告警，不抛错', () => {
    for (const value of [0, -5, '40', null, { a: 1 }, true]) {
      const pet = petAt(readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], sizePercent: value }] })));
      assert.equal('sizePercent' in pet, false, `${JSON.stringify(value)} 应被忽略`);
    }
  });

  test('边界值与超过 100 都合法（不设上限）', () => {
    for (const value of [1, 100, 150]) {
      const pet = petAt(readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], sizePercent: value }] })));
      assert.equal(pet.sizePercent, value);
    }
  });

  test('saveUserConfig：合法百分比落盘（不在白名单就会被保存悄悄丢掉）', () => {
    const out = saveOnce({ pets: [{ ...PETS[0], sizePercent: 40 }] });
    assert.equal((out?.pets as Record<string, unknown>[])[0].sizePercent, 40);
  });

  test('saveUserConfig：未传 → 不凭空造字段', () => {
    const out = saveOnce({ pets: PETS });
    assert.equal('sizePercent' in (out?.pets as Record<string, unknown>[])[0], false);
  });

  test('saveUserConfig：传了非法值 → 整体拒绝（宿主回 400，不静默丢输入）', () => {
    for (const value of [0, -1, '40']) {
      assert.equal(saveOnce({ pets: [{ ...PETS[0], sizePercent: value }] }), null, `${JSON.stringify(value)} 应被拒绝`);
    }
  });

  test('合并结果直接喂回 save：百分比往返不丢', () => {
    const merged = readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], sizePercent: 40 }] }));
    const layerPets = merged.main.pets as Record<string, unknown>[];
    assert.equal((saveOnce({ pets: layerPets })?.pets as Record<string, unknown>[])[0].sizePercent, 40);
  });
});

describe('saveUserConfig —— 物理参数 physics（白名单 + 透传保留）', () => {
  const PHYS: Record<string, unknown> = BASE.physics;

  test('整段随请求体写入（设置页「物理」区）', () => {
    const out = saveOnce({ pets: PETS, physics: PHYS });
    assert.deepEqual(out?.physics, PHYS, 'physics 必须按请求体整段写入');
  });

  test('未传时透传磁盘旧值；磁盘上也没有则不凭空造字段', () => {
    const kept = saveOnce({ pets: PETS }, { pets: PETS, physics: { ...PHYS, gravity: 2000 } });
    assert.deepEqual(kept?.physics, { ...PHYS, gravity: 2000 }, '未传 physics 时必须原样保留磁盘上的手改值');
    assert.equal('physics' in (saveOnce({ pets: PETS }) ?? {}), false, '磁盘上也没有时不得凭空写入');
  });

  test('请求体覆盖磁盘旧值（与四个全局开关同一语义）', () => {
    const out = saveOnce({ pets: PETS, physics: { ...PHYS, throwPower: 2 } }, { pets: PETS, physics: PHYS });
    assert.equal((out?.physics as Record<string, unknown>).throwPower, 2);
  });

  test('hapticEnabled：缺键合法（旧配置按默认开），非布尔整段拒绝', () => {
    const missing: Record<string, unknown> = { ...PHYS };
    delete missing.hapticEnabled;
    const kept = saveOnce({ pets: PETS, physics: missing });
    assert.ok(kept, '缺键不该被整段拒绝');
    assert.equal('hapticEnabled' in (kept?.physics as Record<string, unknown>), false, '没写就不凭空补键');
    assert.ok(saveOnce({ pets: PETS, physics: { ...PHYS, hapticEnabled: false } }), '显式关了要能落盘');
    assert.equal(saveOnce({ pets: PETS, physics: { ...PHYS, hapticEnabled: 'yes' } }), null);
  });

  test('tiltGravity / shakeThrow：缺键合法（走默认），非布尔整段拒绝', () => {
    const missing: Record<string, unknown> = { ...PHYS };
    delete missing.tiltGravity;
    delete missing.shakeThrow;
    assert.ok(saveOnce({ pets: PETS, physics: missing }), '缺键不该被整段拒绝');
    assert.ok(saveOnce({ pets: PETS, physics: { ...PHYS, tiltGravity: true } }), '单独开倾斜要能落盘');
    assert.ok(saveOnce({ pets: PETS, physics: { ...PHYS, shakeThrow: true } }), '单独开摇一摇要能落盘');
    assert.equal(saveOnce({ pets: PETS, physics: { ...PHYS, tiltGravity: 'on' } }), null);
    assert.equal(saveOnce({ pets: PETS, physics: { ...PHYS, shakeThrow: 1 } }), null);
  });

  test('flightTilt：缺键合法（旧配置按默认开），非布尔整段拒绝', () => {
    const missing: Record<string, unknown> = { ...PHYS };
    delete missing.flightTilt;
    const kept = saveOnce({ pets: PETS, physics: missing });
    assert.ok(kept, '缺键不该被整段拒绝');
    assert.equal('flightTilt' in (kept?.physics as Record<string, unknown>), false, '没写就不凭空补键');
    assert.ok(saveOnce({ pets: PETS, physics: { ...PHYS, flightTilt: false } }), '显式关了要能落盘');
    assert.equal(saveOnce({ pets: PETS, physics: { ...PHYS, flightTilt: 'off' } }), null);
  });

  test('非法值 → 整体拒绝（宿主回 400；与读取侧 physicsValid 同一套规则）', () => {
    const bad: Array<[string, unknown]> = [
      ['restitution > 1', { ...PHYS, restitution: 1.5 }],
      ['restitution < 0', { ...PHYS, restitution: -0.1 }],
      ['gravity 负数', { ...PHYS, gravity: -1 }],
      ['groundFriction 负数', { ...PHYS, groundFriction: -1 }],
      ['throwPower = 0', { ...PHYS, throwPower: 0 }],
      ['gravity 非数字', { ...PHYS, gravity: 'fast' }],
      [
        '缺 ceilingBounce',
        { gravity: 1400, restitution: 0.78, groundFriction: 2.5, throwPower: 1, petCollision: false },
      ],
      ['ceilingBounce 非布尔', { ...PHYS, ceilingBounce: 1 }],
      ['physics 非对象', 'yes'],
    ];
    for (const [name, value] of bad) {
      assert.equal(saveOnce({ pets: PETS, physics: value }), null, `${name} 必须被拒绝`);
    }
  });
});

describe('saveUserConfig —— 动作频率 animationWeights（白名单 + 透传保留）', () => {
  const WEIGHTS = { idle: 30, turn: 5, move: 5 };

  test('整段随请求体写入（设置页「动作频率」卡）', () => {
    const out = saveOnce({ pets: PETS, animationWeights: WEIGHTS });
    assert.deepEqual(out?.animationWeights, WEIGHTS, 'animationWeights 必须按请求体整段写入');
  });

  test('未传时透传磁盘旧值；磁盘上也没有则不凭空造字段', () => {
    const kept = saveOnce({ pets: PETS }, { pets: PETS, animationWeights: WEIGHTS });
    assert.deepEqual(kept?.animationWeights, WEIGHTS, '未传时必须原样保留磁盘上的手改值');
    assert.equal('animationWeights' in (saveOnce({ pets: PETS }) ?? {}), false, '磁盘上也没有时不得凭空写入');
  });

  test('数值归一化：字符串也按数字落盘', () => {
    const out = saveOnce({ pets: PETS, animationWeights: { idle: '30', turn: 5, move: 5 } });
    assert.deepEqual(out?.animationWeights, WEIGHTS);
  });

  test('非法值 → 整体拒绝（负数与非对象是脏值）', () => {
    assert.equal(saveOnce({ pets: PETS, animationWeights: { idle: -1, turn: 5, move: 5 } }), null);
    assert.equal(saveOnce({ pets: PETS, animationWeights: '30' }), null);
  });
});

describe('saveUserConfig —— 碎碎念 / 对话模型（白名单 + 透传保留）', () => {
  const WM = { provider: 'deepseek', model: 'deepseek-chat' };
  const CM = { provider: 'opencode', model: 'big-model' };

  test('整段随请求体写入（设置页「AI 模型」两个下拉框）', () => {
    const out = saveOnce({ pets: PETS, whisperModel: WM, chatModel: CM });
    assert.deepEqual(out?.whisperModel, WM, 'whisperModel 必须按请求体写入');
    assert.deepEqual(out?.chatModel, CM, 'chatModel 必须按请求体写入');
  });

  test('留空（跟随当前对话）也是合法值，照常落盘', () => {
    const empty = { provider: '', model: '' };
    const out = saveOnce({ pets: PETS, whisperModel: empty, chatModel: empty });
    assert.deepEqual(out?.whisperModel, empty);
    assert.deepEqual(out?.chatModel, empty);
  });

  test('未传时透传磁盘旧值；磁盘上也没有则不凭空造字段', () => {
    const kept = saveOnce({ pets: PETS }, { pets: PETS, whisperModel: WM, chatModel: CM });
    assert.deepEqual(kept?.whisperModel, WM, '未传时必须原样保留磁盘上的手改值');
    assert.deepEqual(kept?.chatModel, CM);
    const fresh = saveOnce({ pets: PETS }) ?? {};
    assert.equal('whisperModel' in fresh, false, '磁盘上也没有时不得凭空写入');
    assert.equal('chatModel' in fresh, false);
  });

  test('请求体覆盖磁盘旧值（与四个全局开关同一语义）', () => {
    const out = saveOnce({ pets: PETS, whisperModel: WM }, { pets: PETS, whisperModel: CM });
    assert.deepEqual(out?.whisperModel, WM);
  });

  test('落盘时归一化：两侧空白 trim，请求体多带的键不写进用户层', () => {
    const out = saveOnce({
      pets: PETS,
      whisperModel: { provider: ' deepseek ', model: ' deepseek-chat ', reasoningEffort: 'high' },
    });
    assert.deepEqual(out?.whisperModel, WM, '只保留 provider/model 两个 trim 过的字符串');
  });

  test('非法值 → 整体拒绝（宿主回 400；与读取侧 modelSelectionValid 同一套规则）', () => {
    const bad: Array<[string, unknown]> = [
      ['只填服务商', { provider: 'deepseek', model: '' }],
      ['只填模型', { provider: '', model: 'deepseek-chat' }],
      ['缺 model 字段', { provider: 'deepseek' }],
      ['provider 非字符串', { provider: 1, model: 'deepseek-chat' }],
      ['model 非字符串', { provider: 'deepseek', model: null }],
      ['字符串', 'deepseek/deepseek-chat'],
      ['数组', ['deepseek', 'deepseek-chat']],
      ['null', null],
    ];
    for (const [name, value] of bad) {
      assert.equal(saveOnce({ pets: PETS, whisperModel: value }), null, `whisperModel ${name} 必须被拒绝`);
      assert.equal(saveOnce({ pets: PETS, chatModel: value }), null, `chatModel ${name} 必须被拒绝`);
    }
  });
});

describe('saveUserConfig —— 语音细分开关（白名单 + 透传保留）', () => {
  test('随请求体写入（设置页「音效与语音」卡的两个开关）', () => {
    const out = saveOnce({ pets: PETS, voiceWhisperEnabled: true, voiceTodoEnabled: true });
    assert.equal(out?.voiceWhisperEnabled, true);
    assert.equal(out?.voiceTodoEnabled, true);
  });

  test('false 是合法值，照常落盘', () => {
    const out = saveOnce({ pets: PETS, voiceWhisperEnabled: false, voiceTodoEnabled: false });
    assert.equal(out?.voiceWhisperEnabled, false, 'false 不能被当成「没传」而走透传');
    assert.equal(out?.voiceTodoEnabled, false);
  });

  test('未传时透传磁盘旧值；磁盘上也没有则不凭空造字段', () => {
    const kept = saveOnce({ pets: PETS }, { pets: PETS, voiceWhisperEnabled: true, voiceTodoEnabled: true });
    assert.equal(kept?.voiceWhisperEnabled, true, '未传时必须原样保留磁盘上的手改值');
    assert.equal(kept?.voiceTodoEnabled, true);
    const fresh = saveOnce({ pets: PETS }) ?? {};
    assert.equal('voiceWhisperEnabled' in fresh, false, '磁盘上也没有时不得凭空写入');
    assert.equal('voiceTodoEnabled' in fresh, false);
  });

  test('非布尔 → 整体拒绝（宿主回 400；与读取侧 topFieldValid 同一套规则）', () => {
    for (const value of ['true', 1, null, {}, []]) {
      assert.equal(
        saveOnce({ pets: PETS, voiceWhisperEnabled: value }),
        null,
        `voiceWhisperEnabled ${JSON.stringify(value)} 必须被拒绝`,
      );
      assert.equal(
        saveOnce({ pets: PETS, voiceTodoEnabled: value }),
        null,
        `voiceTodoEnabled ${JSON.stringify(value)} 必须被拒绝`,
      );
    }
  });
});

describe('saveUserConfig —— 工作状态播报开关（白名单 + 透传保留）', () => {
  test('随请求体写入（设置页「音效与语音」卡的第四个开关）', () => {
    const out = saveOnce({ pets: PETS, voiceNotifyEnabled: true });
    assert.equal(out?.voiceNotifyEnabled, true);
  });

  test('false 是合法值，照常落盘', () => {
    const out = saveOnce({ pets: PETS, voiceNotifyEnabled: false });
    assert.equal(out?.voiceNotifyEnabled, false, 'false 不能被当成「没传」而走透传');
  });

  test('未传时透传磁盘旧值；磁盘上也没有则不凭空造字段', () => {
    const kept = saveOnce({ pets: PETS }, { pets: PETS, voiceNotifyEnabled: true });
    assert.equal(kept?.voiceNotifyEnabled, true, '未传时必须原样保留磁盘上的手改值');
    const fresh = saveOnce({ pets: PETS }) ?? {};
    assert.equal('voiceNotifyEnabled' in fresh, false, '磁盘上也没有时不得凭空写入');
  });

  test('非布尔 → 整体拒绝（与读取侧 topFieldValid 同一套规则）', () => {
    for (const value of ['true', 1, null, {}, []]) {
      assert.equal(
        saveOnce({ pets: PETS, voiceNotifyEnabled: value }),
        null,
        `voiceNotifyEnabled ${JSON.stringify(value)} 必须被拒绝`,
      );
    }
  });
});

describe('saveUserConfig —— 对话历史条数 chatMemoryRounds（白名单 + 透传保留）', () => {
  test('随请求体写入（设置页「AI 模型与对话上下文」的数字输入框）', () => {
    const out = saveOnce({ pets: PETS, chatMemoryRounds: 9 });
    assert.equal(out?.chatMemoryRounds, 9, 'chatMemoryRounds 必须在 saveUserConfig 的白名单里');
  });

  test('0 是合法值（= 不带历史进上下文），照常落盘', () => {
    assert.equal(saveOnce({ pets: PETS, chatMemoryRounds: 0 })?.chatMemoryRounds, 0);
  });

  test('落盘时归一化成数字（"9" → 9，与读取侧 topFieldValid 同一口径）', () => {
    assert.equal(saveOnce({ pets: PETS, chatMemoryRounds: '9' })?.chatMemoryRounds, 9);
  });

  test('未传时透传磁盘旧值；磁盘上也没有则不凭空造字段', () => {
    const kept = saveOnce({ pets: PETS }, { pets: PETS, chatMemoryRounds: 3 });
    assert.equal(kept?.chatMemoryRounds, 3, '未传时必须原样保留磁盘上的手改值');
    assert.equal('chatMemoryRounds' in (saveOnce({ pets: PETS }) ?? {}), false, '磁盘上也没有时不得凭空写入');
  });

  test('请求体覆盖磁盘旧值（与四个全局开关同一语义）', () => {
    const out = saveOnce({ pets: PETS, chatMemoryRounds: 9 }, { pets: PETS, chatMemoryRounds: 3 });
    assert.equal(out?.chatMemoryRounds, 9, '请求体优先，不被 existing 反向覆盖');
  });

  test('非法值 → 整体拒绝（宿主回 400；与读取侧 topFieldValid 同一套规则）', () => {
    const bad: Array<[string, unknown]> = [
      ['负数', -1],
      ['非数字字符串', 'many'],
      ['对象', { rounds: 5 }],
      ['Infinity', Infinity],
      ['NaN', NaN],
    ];
    for (const [name, value] of bad) {
      assert.equal(saveOnce({ pets: PETS, chatMemoryRounds: value }), null, `${name} 必须被拒绝`);
    }
  });
});

describe('saveUserConfig —— 笔记面板缩放 notePanelScale（白名单 + 透传保留）', () => {
  test('随请求体写入（设置页「外观与字体」的三档选择）', () => {
    const out = saveOnce({ pets: PETS, notePanelScale: 1.25 });
    assert.equal(out?.notePanelScale, 1.25, 'notePanelScale 必须在 saveUserConfig 的白名单里');
  });

  test('落盘时归一化成数字（"1.25" → 1.25）', () => {
    assert.equal(saveOnce({ pets: PETS, notePanelScale: '1.25' })?.notePanelScale, 1.25);
  });

  test('越界但为正的值照常写入：夹取是消费者的事，保存时拒收反而更难用', () => {
    assert.equal(saveOnce({ pets: PETS, notePanelScale: 2 })?.notePanelScale, 2);
  });

  test('0 与负数非法，整包保存被拒（返回 null）', () => {
    assert.equal(saveOnce({ pets: PETS, notePanelScale: 0 }), null);
    assert.equal(saveOnce({ pets: PETS, notePanelScale: -1 }), null);
  });

  test('未传时透传磁盘旧值', () => {
    const kept = saveOnce({ pets: PETS }, { pets: PETS, notePanelScale: 0.85 });
    assert.equal(kept?.notePanelScale, 0.85, '请求体没带时要保留磁盘上的值');
  });

  test('请求体优先，不被 existing 反向覆盖（曾经的真实 bug：档位改不动）', () => {
    // 回归：outConfig 里写过 notePanelScale，却忘了登记进 bodyOwned，透传循环于是用磁盘旧值把它盖回去。
    // 症状是设置页保存后档位又弹回原来的值，而且再也改不动。
    // 注意必须带 existing —— 不带时那个循环根本不跑，正是这条盲区让 bug 溜过了门禁。
    const out = saveOnce({ pets: PETS, notePanelScale: 1 }, { pets: PETS, notePanelScale: 1.25 });
    assert.equal(out?.notePanelScale, 1, '提交 1 就必须存成 1，不能被磁盘上的 1.25 覆盖');
    const back = saveOnce({ pets: PETS, notePanelScale: 1.25 }, { pets: PETS, notePanelScale: 1 });
    assert.equal(back?.notePanelScale, 1.25, '反方向同样成立');
  });
});

describe('saveUserConfig —— 对话配图张数上限 chatImageLimit（白名单 + 透传保留）', () => {
  test('随请求体写入（设置页「AI 模型与对话上下文」的数字输入框）', () => {
    const out = saveOnce({ pets: PETS, chatImageLimit: 8 });
    assert.equal(out?.chatImageLimit, 8, 'chatImageLimit 必须在 saveUserConfig 的白名单里');
  });

  test('0 是合法值（= 不限制，全部发给模型），照常落盘', () => {
    assert.equal(saveOnce({ pets: PETS, chatImageLimit: 0 })?.chatImageLimit, 0);
  });

  test('落盘时归一化成数字（"8" → 8，与读取侧 topFieldValid 同一口径）', () => {
    assert.equal(saveOnce({ pets: PETS, chatImageLimit: '8' })?.chatImageLimit, 8);
  });

  test('未传时透传磁盘旧值；磁盘上也没有则不凭空造字段', () => {
    const kept = saveOnce({ pets: PETS }, { pets: PETS, chatImageLimit: 3 });
    assert.equal(kept?.chatImageLimit, 3, '未传时必须原样保留磁盘上的手改值');
    assert.equal('chatImageLimit' in (saveOnce({ pets: PETS }) ?? {}), false, '磁盘上也没有时不得凭空写入');
  });

  test('请求体覆盖磁盘旧值（与四个全局开关同一语义）', () => {
    const out = saveOnce({ pets: PETS, chatImageLimit: 8 }, { pets: PETS, chatImageLimit: 3 });
    assert.equal(out?.chatImageLimit, 8, '请求体优先，不被 existing 反向覆盖');
  });

  test('非法值 → 整体拒绝（宿主回 400；与读取侧 topFieldValid 同一套规则）', () => {
    const bad: Array<[string, unknown]> = [
      ['负数', -1],
      ['非数字字符串', 'many'],
      ['对象', { n: 3 }],
      ['Infinity', Infinity],
      ['NaN', NaN],
    ];
    for (const [name, value] of bad) {
      assert.equal(saveOnce({ pets: PETS, chatImageLimit: value }), null, `${name} 必须被拒绝`);
    }
  });
});

describe('readAllConfig —— 模型选择合并（缺失取默认 / 非法回退默认）', () => {
  const WM = { provider: 'deepseek', model: 'deepseek-chat' };

  test('内置默认有值 → 用户层没写时读得到（默认 = 都空 = 跟随当前对话）', () => {
    const merged = readAllConfig(withBase({ whisperModel: WM, chatModel: WM }));
    assert.deepEqual(merged.main.whisperModel, WM);
    assert.deepEqual(merged.main.chatModel, WM);
  });

  test('用户层写了 → 覆盖内置默认', () => {
    const merged = readAllConfig(
      withBase({ whisperModel: WM }, { whisperModel: { provider: 'opencode', model: 'big-model' } }),
    );
    assert.deepEqual(merged.main.whisperModel, { provider: 'opencode', model: 'big-model' });
  });

  test('用户层写了非法值 → 回退内置默认（只填一半 / 非字符串 / 非对象）', () => {
    const bad: unknown[] = [
      { provider: 'deepseek', model: '' },
      { provider: '', model: 'deepseek-chat' },
      { provider: 1, model: 'deepseek-chat' },
      'deepseek/deepseek-chat',
      ['deepseek', 'deepseek-chat'],
    ];
    for (const value of bad) {
      const merged = readAllConfig(withBase({ whisperModel: WM }, { whisperModel: value }));
      assert.deepEqual(merged.main.whisperModel, WM, `${JSON.stringify(value)} 应回退内置默认`);
    }
  });
});

describe('readAllConfig —— 抛掷锁定合并（缺失取默认 / 非法回退默认）', () => {
  test('内置默认有值 → 用户层没写时读得到', () => {
    const merged = readAllConfig(withBase({ confineToScreen: false }));
    assert.equal(merged.main.confineToScreen, false);
  });

  test('用户层写了 true → 覆盖内置默认', () => {
    const merged = readAllConfig(withBase({ confineToScreen: false }, { confineToScreen: true }));
    assert.equal(merged.main.confineToScreen, true);
  });

  test('用户层写了非法值 → 回退内置默认', () => {
    const merged = readAllConfig(withBase({ confineToScreen: true }, { confineToScreen: 'yes' }));
    assert.equal(merged.main.confineToScreen, true); // 回退默认 true
  });
});

describe('readAllConfig —— 桌面窗口置顶合并（缺失取默认 / 非法回退默认）', () => {
  test('内置默认有值 → 用户层没写时读得到', () => {
    const merged = readAllConfig(withBase({ alwaysOnTop: true }));
    assert.equal(merged.main.alwaysOnTop, true);
  });

  test('用户层写了 false → 覆盖内置默认', () => {
    const merged = readAllConfig(withBase({ alwaysOnTop: true }, { alwaysOnTop: false }));
    assert.equal(merged.main.alwaysOnTop, false);
  });

  test('用户层写了非法值 → 回退内置默认', () => {
    const merged = readAllConfig(withBase({ alwaysOnTop: false }, { alwaysOnTop: 'yes' }));
    assert.equal(merged.main.alwaysOnTop, false);
  });
});

describe('readAllConfig —— 显示任务栏合并（缺失取默认 / 非法回退默认）', () => {
  test('内置默认关闭 → 用户层没写时读得到 false', () => {
    const merged = readAllConfig(withBase({ showInTaskbar: false }));
    assert.equal(merged.main.showInTaskbar, false);
  });

  test('用户层写了 true → 覆盖内置默认', () => {
    const merged = readAllConfig(withBase({ showInTaskbar: false }, { showInTaskbar: true }));
    assert.equal(merged.main.showInTaskbar, true);
  });

  test('用户层写了非法值 → 回退内置默认', () => {
    const merged = readAllConfig(withBase({ showInTaskbar: true }, { showInTaskbar: 'yes' }));
    assert.equal(merged.main.showInTaskbar, true);
  });
});

describe('readAllConfig —— 独立模式端口合并（缺失取默认 / 非法回退默认）', () => {
  test('内置默认有值 → 用户层没写时读得到', () => {
    const merged = readAllConfig(withBase({ port: 17340 }));
    assert.equal(merged.main.port, 17340);
  });

  test('用户层写了合法值 → 覆盖内置默认', () => {
    const merged = readAllConfig(withBase({ port: 17340 }, { port: 20000 }));
    assert.equal(merged.main.port, 20000);
  });

  test('用户层写了非法值 → 回退内置默认', () => {
    for (const port of [0, 65536, 1.5, '17340', null]) {
      const merged = readAllConfig(withBase({ port: 17340 }, { port }));
      assert.equal(merged.main.port, 17340, JSON.stringify(port));
    }
  });
});

describe('readAllConfig —— 宠物固定合并（缺失取默认 / 非法回退默认 / 逐实例独立）', () => {
  /** 取合并后第 n 只宠物 */
  const petAt = (merged: Record<string, Record<string, unknown>>, n = 0): Record<string, unknown> =>
    (merged.main.pets as Record<string, unknown>[])[n];

  test('内置默认有值 → 用户层没写时读得到（默认 false = 保持原行为）', () => {
    assert.equal(petAt(readAllConfig(withBase({}))).fixedEnabled, false);
  });

  test('用户层写了 true → 覆盖内置默认', () => {
    const merged = readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], fixedEnabled: true }] }));
    assert.equal(petAt(merged).fixedEnabled, true);
  });

  test('用户层写了非法值 → 回退内置默认（告警 + 默认，不让脏值进渲染层）', () => {
    const merged = readAllConfig(withBase({}, { pets: [{ ...BASE.pets[0], fixedEnabled: 'yes' }] }));
    assert.equal(petAt(merged).fixedEnabled, false);
  });

  test('逐实例独立：同一列表里两只宠物各取各的值（不是条目级、不共享）', () => {
    const merged = readAllConfig(
      withBase(
        {},
        {
          pets: [
            { ...BASE.pets[0], id: 'a', fixedEnabled: true },
            { ...BASE.pets[0], id: 'b', fixedEnabled: false },
          ],
        },
      ),
    );
    const pets = merged.main.pets as Record<string, unknown>[];
    assert.equal(pets.find((p) => p.id === 'a')?.fixedEnabled, true);
    assert.equal(pets.find((p) => p.id === 'b')?.fixedEnabled, false);
  });
});

describe('syncUserConfigFromDefault —— 同步（内置默认原文写入用户层）', () => {
  /** 默认文件写入给定原文；用户文件故意放在尚不存在的子目录里（验证父目录自建） */
  function fixture(raw: string): { paths: ConfigPaths; dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-sync-test-'));
    const paths: ConfigPaths = {
      defaultFile: join(dir, 'default.jsonc'),
      userFile: join(dir, 'dsh-pet', 'main-config.jsonc'),
      petDir: join(dir, 'pet'),
    };
    writeFileSync(paths.defaultFile, raw);
    return { paths, dir };
  }

  test('逐字节复制默认文件原文（注释一并保留）', () => {
    const raw = '// 顶部注释\n{\n  "pets": []\n}\n';
    const { paths, dir } = fixture(raw);
    try {
      syncUserConfigFromDefault(paths);
      assert.equal(readFileSync(paths.userFile, 'utf8'), raw, '用户层必须是默认文件的原文（含注释）');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('用户目录不存在 → 自动创建（首次同步即可落盘）', () => {
    const { paths, dir } = fixture(JSON.stringify(BASE, null, 2));
    try {
      assert.equal(existsSync(dirname(paths.userFile)), false, '前置：用户目录本不存在');
      syncUserConfigFromDefault(paths);
      assert.equal(existsSync(paths.userFile), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('同步后的成品 = 没有用户层（与「删除用户配置」等价）', () => {
    const { paths, dir } = fixture(JSON.stringify(BASE, null, 2));
    try {
      const before = readAllConfig(paths); // 无用户层：纯内置默认
      syncUserConfigFromDefault(paths);
      // deepStrictEqual：值/结构必须完全一致。不看键顺序——用户层会走 mergePets 重建实例，
      // 键序被规范化为 id 在前（纯外观差异；已用生产 assets/config.jsonc 实测确认值完全一致）。
      assert.deepStrictEqual(readAllConfig(paths), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('默认文件缺失 → 抛错，且不得留下半个用户层文件（宿主回 500）', () => {
    const { paths, dir } = fixture('{}');
    try {
      rmSync(paths.defaultFile, { force: true });
      assert.throws(() => syncUserConfigFromDefault(paths));
      assert.equal(existsSync(paths.userFile), false, '失败时不得写出用户层文件');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * 文件宠物条目的基座 —— 「全局默认 + 种类可覆盖」。
 *
 * 判据：GLOBAL_DEFAULT_KEYS 列出的字段（physics / animationWeights / confineToScreen /
 * 两个配图开关 / 对话动作联动开关 / chatImageLimit / chatMemoryRounds / whisperModel /
 * chatModel / eventsRefreshSec 等）是用户级「成本 / 偏好 /
 * 环境 / 节奏」参数，用户层写了就对所有条目生效（含 pet pack）；种类文件自己写了就覆盖
 * 自己那份。其余顶层字段（人设 / 表情包 / 动画池 / 文案）的基座仍是内置默认——
 * 一个种类一份人设、一份池、一个表情包目录，各写一份才是 pet pack 的意义。
 */
describe('文件宠物条目 —— 全局默认（用户层作基座）+ 种类可覆盖', () => {
  /** 内置默认必须含全部顶层键：mergeEntry 只遍历 base 的键，缺键则用户层的值也流不进来 */
  const BASE_FULL: Record<string, unknown> = {
    ...BASE,
    whisperImageEnabled: true,
    whisperScreenshotEnabled: false,
    chatImageEnabled: true,
    chatAnimationEnabled: true,
    chatImageLimit: 0,
    confineToScreen: false,
    whisperModel: { provider: '', model: '' },
    chatModel: { provider: '', model: '' },
    memes: { 可爱: '卖萌' },
  };
  /** 一个最小可用的种类文件（不含任何顶层条目级字段，全靠基座） */
  const PACK: Record<string, unknown> = {
    pets: [
      {
        id: 'pig1',
        name: '小猪',
        size: 300,
        balanceEnabled: false,
        display: 'web',
        position: { corner: 'top-left', marginX: 10, marginY: 10 },
      },
    ],
  };

  const rec = (v: unknown): Record<string, unknown> => v as Record<string, unknown>;

  /** 建一套路径：内置默认 = BASE_FULL；可选用户层 + 一个种类文件；跑完 readAllConfig 就清理临时目录 */
  function merged(opts: {
    overlay?: Record<string, unknown>;
    pack?: Record<string, unknown>;
  }): Record<string, Record<string, unknown>> {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-pack-base-'));
    try {
      const petDir = join(dir, 'pet');
      const paths: ConfigPaths = {
        defaultFile: join(dir, 'default.jsonc'),
        userFile: join(dir, 'main-config.jsonc'),
        petDir,
      };
      writeFileSync(paths.defaultFile, JSON.stringify(BASE_FULL));
      if (opts.overlay) writeFileSync(paths.userFile, JSON.stringify(opts.overlay));
      if (opts.pack) {
        mkdirSync(petDir, { recursive: true });
        writeFileSync(join(petDir, 'pig-config.json'), JSON.stringify(opts.pack));
      }
      return readAllConfig(paths);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test('用户层写了这些字段 → 种类条目逐个继承（不再只吃内置默认）', () => {
    const out = merged({
      overlay: {
        physics: { ...(BASE_FULL.physics as Record<string, unknown>), petCollision: true, gravity: 999 },
        animationWeights: { idle: 40, turn: 2, move: 3 },
        confineToScreen: true,
        whisperImageEnabled: false,
        whisperScreenshotEnabled: true,
        chatImageEnabled: false,
        chatAnimationEnabled: false,
        chatImageLimit: 4,
        chatMemoryRounds: 9,
        whisperModel: { provider: 'p1', model: 'm1' },
        chatModel: { provider: 'p2', model: 'm2' },
        eventsRefreshSec: { balance: 900, whisper: 60 },
      },
      pack: PACK,
    });
    const pig = out.pig;
    assert.equal(rec(pig.physics).petCollision, true, 'physics 应继承用户层');
    assert.equal(rec(pig.physics).gravity, 999);
    assert.deepEqual(pig.animationWeights, { idle: 40, turn: 2, move: 3 }, 'animationWeights 应继承用户层');
    assert.equal(pig.confineToScreen, true);
    assert.equal(pig.whisperImageEnabled, false);
    assert.equal(pig.whisperScreenshotEnabled, true, 'whisperScreenshotEnabled 应继承用户层');
    assert.equal(pig.chatImageEnabled, false);
    assert.equal(pig.chatAnimationEnabled, false, 'chatAnimationEnabled 应继承用户层');
    assert.equal(pig.chatImageLimit, 4, 'chatImageLimit 应继承用户层');
    assert.equal(pig.chatMemoryRounds, 9);
    assert.deepEqual(pig.whisperModel, { provider: 'p1', model: 'm1' });
    assert.deepEqual(pig.chatModel, { provider: 'p2', model: 'm2' });
    assert.deepEqual(pig.eventsRefreshSec, { balance: 900, whisper: 60 });
    // 对照：main 条目一直就是用户层（行为不变）
    assert.equal(rec(out.main.physics).gravity, 999);
    assert.deepEqual(out.main.animationWeights, { idle: 40, turn: 2, move: 3 });
    assert.equal(out.main.chatMemoryRounds, 9);
  });

  test('种类文件自己写了 → 覆盖自己那份；没写的仍继承用户层', () => {
    const out = merged({
      overlay: {
        physics: { ...(BASE_FULL.physics as Record<string, unknown>), gravity: 999 },
        confineToScreen: true,
        chatMemoryRounds: 9,
        whisperImageEnabled: false,
        whisperScreenshotEnabled: true,
      },
      pack: {
        ...PACK,
        physics: { ...(BASE_FULL.physics as Record<string, unknown>), gravity: 111 },
        animationWeights: { idle: 5, turn: 5, move: 5 },
        chatMemoryRounds: 2,
        chatImageLimit: 6,
        whisperImageEnabled: true,
        whisperScreenshotEnabled: false,
      },
    });
    const pig = out.pig;
    assert.equal(rec(pig.physics).gravity, 111, '种类自己写了 physics → 用自己那份');
    assert.deepEqual(pig.animationWeights, { idle: 5, turn: 5, move: 5 }, '种类自己写了 animationWeights → 用自己那份');
    assert.equal(pig.chatMemoryRounds, 2, '种类自己写了 chatMemoryRounds → 用自己那份');
    assert.equal(pig.chatImageLimit, 6, '种类自己写了 chatImageLimit → 用自己那份');
    assert.equal(pig.whisperImageEnabled, true, '种类自己写了开关 → 用自己那份');
    assert.equal(pig.whisperScreenshotEnabled, false, '种类自己写了屏幕截图开关 → 用自己那份');
    assert.equal(pig.confineToScreen, true, '种类没写 → 仍继承用户层');
    assert.deepEqual(pig.chatModel, { provider: '', model: '' }, '种类没写 → 继承用户层（这里与默认同值）');
  });

  test('不在白名单的字段：基座仍是内置默认（不继承用户层）', () => {
    const out = merged({
      overlay: {
        whisperPrompt: '用户层的人设',
        chatMemoryRounds: 9,
        memes: { 用户图: '用户层的表情包' },
        workStatusTexts: [['用户层的文案']],
      },
      pack: PACK,
    });
    const pig = out.pig;
    assert.equal(pig.whisperPrompt, BASE.whisperPrompt, '人设：种类用内置默认，不吃用户层');
    assert.deepEqual(pig.memes, BASE_FULL.memes, '表情包：种类用内置默认');
    assert.deepEqual(pig.workStatusTexts, BASE.workStatusTexts, '文案：种类用内置默认');
    // 对照：main 拿到的是用户层那份
    assert.equal(out.main.whisperPrompt, '用户层的人设');
    assert.deepEqual(out.main.memes, { 用户图: '用户层的表情包' });
    // 同一个用户层里，白名单字段照样继承
    assert.equal(pig.chatMemoryRounds, 9);
  });

  test('没有用户层 → 种类就是内置默认（等价于改动前的行为）', () => {
    const out = merged({ pack: PACK });
    const pig = out.pig;
    assert.deepEqual(pig.physics, BASE_FULL.physics);
    assert.equal(pig.confineToScreen, BASE_FULL.confineToScreen);
    assert.equal(pig.whisperImageEnabled, BASE_FULL.whisperImageEnabled);
    assert.equal(pig.whisperScreenshotEnabled, BASE_FULL.whisperScreenshotEnabled);
    assert.deepEqual(pig.chatModel, BASE_FULL.chatModel);
  });

  test('用户层写了非法值 → 跳过该字段，种类仍拿内置默认（不抛错）', () => {
    const out = merged({ overlay: { physics: { gravity: -1 }, confineToScreen: true }, pack: PACK });
    const pig = out.pig;
    assert.deepEqual(pig.physics, BASE_FULL.physics, '非法 physics 不得流进种类基座');
    assert.equal(pig.confineToScreen, true, '同一用户层里的合法字段照常继承');
  });

  test('种类文件写了非法值 → 回退到「用户层那份」而不是内置默认', () => {
    const out = merged({
      overlay: { physics: { ...(BASE_FULL.physics as Record<string, unknown>), petCollision: true } },
      pack: { ...PACK, physics: { gravity: '不是数字' } },
    });
    assert.equal(rec(out.pig.physics).petCollision, true, '非法覆盖 → 回退基座（= 用户层），不是内置默认');
  });

  test('eventsRefreshSec 也进全局默认：用户层写了 → 种类整段继承', () => {
    const out = merged({ overlay: { eventsRefreshSec: { balance: 900, whisper: 60 } }, pack: PACK });
    assert.deepEqual(out.pig.eventsRefreshSec, { balance: 900, whisper: 60 });
    assert.deepEqual(out.main.eventsRefreshSec, { balance: 900, whisper: 60 });
  });

  test('eventsRefreshSec 是整段替换：种类写了自己的，就不再逐键合并基座', () => {
    const out = merged({
      overlay: { eventsRefreshSec: { balance: 900, whisper: 60 } },
      pack: { ...PACK, eventsRefreshSec: { balance: 111 } },
    });
    // 旧的逐键深合并会把基座的 whisper: 60 补回来；整段替换下缺的键就是缺
    assert.deepEqual(out.pig.eventsRefreshSec, { balance: 111 });
  });

  test('eventsRefreshSec 只写一半 → 缺的键不补（消费端各自兜底 1800 / 300）', () => {
    const out = merged({ overlay: { eventsRefreshSec: { whisper: 60 } }, pack: PACK });
    assert.deepEqual(out.pig.eventsRefreshSec, { whisper: 60 });
    assert.equal('balance' in rec(out.pig.eventsRefreshSec), false, '不再自动补 balance');
    assert.deepEqual(out.main.eventsRefreshSec, { whisper: 60 });
  });

  test('eventsRefreshSec 里不认识的键不再被静默丢弃', () => {
    const out = merged({ overlay: { eventsRefreshSec: { balance: 900, foo: 10 } }, pack: PACK });
    assert.deepEqual(out.pig.eventsRefreshSec, { balance: 900, foo: 10 });
  });

  test('eventsRefreshSec 整段非法 → 告警 + 回退基座（种类回到内置默认）', () => {
    for (const bad of [{ whisper: -1 }, { whisper: 'x' }, 'not-an-object', [1, 2]] as unknown[]) {
      const out = merged({ overlay: { eventsRefreshSec: bad }, pack: PACK });
      assert.deepEqual(out.pig.eventsRefreshSec, BASE.eventsRefreshSec, JSON.stringify(bad));
      assert.deepEqual(out.main.eventsRefreshSec, BASE.eventsRefreshSec, JSON.stringify(bad));
    }
  });
});

describe('sliceMemoryRounds —— chatMemoryRounds=0 必须真正不带历史（防 -0 陷阱回归）', () => {
  // 4 条消息 = 2 轮（1 轮 = 1 问 1 答）
  const msgs = ['u1', 'a1', 'u2', 'a2'];

  test('rounds=0 → 空列表（曾因 slice(-0) 返回整个数组而带上全部历史）', () => {
    assert.deepEqual(sliceMemoryRounds(msgs, 0), []);
  });

  test('rounds>0 → 截尾部 rounds 轮', () => {
    assert.deepEqual(sliceMemoryRounds(msgs, 1), ['u2', 'a2']);
    assert.deepEqual(sliceMemoryRounds(msgs, 2), msgs);
  });

  test('rounds 超过消息数 → 全量（不多不少）', () => {
    assert.deepEqual(sliceMemoryRounds(msgs, 99), msgs);
  });

  test('负数 / NaN 兜底按 0 → 空列表（不产出荒谬的 slice 行为）', () => {
    assert.deepEqual(sliceMemoryRounds(msgs, -1), []);
    assert.deepEqual(sliceMemoryRounds(msgs, Number.NaN), []);
  });

  test('rounds 为小数 → 先向下取整再截（与 memoryRounds 的 Math.floor 一致）', () => {
    assert.deepEqual(sliceMemoryRounds(msgs, 1.9), ['u2', 'a2']);
  });

  test('rounds=0 且消息列表原本为空 → 空', () => {
    assert.deepEqual(sliceMemoryRounds([], 0), []);
  });
});

describe('removeRoundsByTs —— 按轮删除（一轮两条共享 ts，成对走）', () => {
  const msgs = [
    { content: 'u1', ts: 1000 },
    { content: 'a1', ts: 1000 },
    { content: 'u2', ts: 2000 },
    { content: 'a2', ts: 2000 },
  ];

  test('命中的轮成对移除，其余原样保留', () => {
    const r = removeRoundsByTs(msgs, [1000]);
    assert.deepEqual(
      r.messages.map((m) => m.content),
      ['u2', 'a2'],
    );
    assert.equal(r.removed, 2);
  });

  test('不存在的 ts → 不改动，removed=0', () => {
    const r = removeRoundsByTs(msgs, [999]);
    assert.deepEqual(r.messages, msgs);
    assert.equal(r.removed, 0);
  });

  test('空集合 → 一条都不删（清空是调用方的另一条分支，不能靠空集合表达）', () => {
    const r = removeRoundsByTs(msgs, []);
    assert.equal(r.messages.length, msgs.length);
    assert.equal(r.removed, 0);
  });

  test('全部命中 → 空列表，removed 等于原长度', () => {
    const r = removeRoundsByTs(msgs, [1000, 2000]);
    assert.deepEqual(r.messages, []);
    assert.equal(r.removed, 4);
  });
});

describe('readAllConfig —— 撞击动画（animations.impacts / physics.impactAnimEnabled）', () => {
  /** 取 main 条目的成品配置 */
  const mainOf = (paths: ConfigPaths): Record<string, unknown> => readAllConfig(paths).main;

  test('合法的 impacts 与 impactAnimEnabled 原样进成品', () => {
    const paths = withBase(
      {},
      {
        animations: { ...BASE.animations, impacts: ['撞击A', '撞击B'] },
        physics: { ...BASE.physics, impactAnimEnabled: false },
      },
    );
    const main = mainOf(paths);
    assert.deepEqual((main.animations as Record<string, unknown>).impacts, ['撞击A', '撞击B']);
    assert.equal((main.physics as Record<string, unknown>).impactAnimEnabled, false);
  });

  test('impacts 含空串 → 整段 animations 非法，回落内置默认', () => {
    const paths = withBase({}, { animations: { ...BASE.animations, impacts: ['撞击A', ''] } });
    assert.equal((mainOf(paths).animations as Record<string, unknown>).impacts, undefined);
  });

  test('impactAnimEnabled 不是布尔 → 整段 physics 非法，回落内置默认', () => {
    const paths = withBase({}, { physics: { ...BASE.physics, impactAnimEnabled: 'yes' } });
    assert.equal((mainOf(paths).physics as Record<string, unknown>).impactAnimEnabled, undefined);
  });
});

describe('saveUserConfig —— 点击音效音量（clickSoundVolume）', () => {
  test('0–1 合法值落盘，未传时保留用户旧值', () => {
    const saved = saveOnce({ pets: PETS, clickSoundVolume: 0.25 });
    assert.equal(saved?.clickSoundVolume, 0.25, 'clickSoundVolume 必须在 saveUserConfig 的白名单里');
    const kept = saveOnce({ pets: PETS }, { clickSoundVolume: 0.8 });
    assert.equal(kept?.clickSoundVolume, 0.8, '请求未带该字段时透传保留');
  });

  test('越界或非数字 → 整体拒绝（与读取侧 topFieldValid 同一套规则）', () => {
    for (const invalid of [-0.01, 1.01, Number.NaN, '0.5']) {
      assert.equal(saveOnce({ pets: PETS, clickSoundVolume: invalid }), null, String(invalid) + ' 应被拒绝');
    }
  });
});

describe('saveUserConfig —— 点击音效文件名（clickSoundName）', () => {
  test('合法文件名落盘，未传时保留用户旧值', () => {
    const saved = saveOnce({ pets: PETS, clickSoundName: 'meow.mp3' });
    assert.equal(saved?.clickSoundName, 'meow.mp3', 'clickSoundName 必须在 saveUserConfig 的白名单里');
    const kept = saveOnce({ pets: PETS }, { clickSoundName: '猫叫.wav' });
    assert.equal(kept?.clickSoundName, '猫叫.wav', '请求未带该字段时透传保留');
  });

  test('路径、不支持的扩展名与非字符串 → 整体拒绝', () => {
    for (const invalid of ['../evil.wav', 'sub/meow.mp3', 'meow.exe', '', 42]) {
      assert.equal(saveOnce({ pets: PETS, clickSoundName: invalid }), null, String(invalid) + ' 应被拒绝');
    }
  });
});
