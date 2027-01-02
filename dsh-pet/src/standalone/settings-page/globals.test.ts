/**
 * 独立模式设置页全局开关的窗口置顶项：缺省按 true 展示，显式 false 保留，
 * 保存体带出该字段，且全局卡片确实渲染了这个开关。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

import { POWERCONTEXT_MEMORY_ID } from '../../shared/memory.ts';
import { coreScript } from './script/core.ts';
import { globalsScript } from './script/globals.ts';
import { overlayScript } from './script/overlay.ts';
import { petsScript } from './script/pets.ts';
import { widgetsScript } from './script/widgets.ts';

interface FakeNode {
  nodeType: number;
  id?: string;
  attrs: Record<string, string>;
  className?: string;
  textContent?: string;
  value?: string;
  hidden?: boolean;
  disabled?: boolean;
  listeners: Record<string, () => void>;
  children: FakeNode[];
  firstElementChild: FakeNode | null;
  setAttribute(name: string, value: string): void;
  addEventListener(name: string, listener: () => void): void;
  append(...kids: FakeNode[]): void;
}

interface Probe {
  state: {
    globals: Record<string, unknown>;
    defaults?: Record<string, unknown> | null;
    pets: Record<string, unknown[]>;
    soundFiles?: string[] | null;
    meta?: Record<string, unknown> | null;
    voiceOptions?: unknown[] | null;
    speechProviders?: unknown[] | null;
    memoryProviders?: unknown[] | null;
  };
  pickGlobals(main: Record<string, unknown>, trackPhysicsSource?: boolean): Record<string, unknown>;
  petsBody(): Record<string, unknown>;
  globalFlagsCard(): FakeNode;
  voiceCard(): FakeNode;
  fontCard(): FakeNode;
  modelCard(): FakeNode;
  memoryCard(): FakeNode;
  balanceCard(): FakeNode;
  physicsCard(): FakeNode;
  motionCard(): FakeNode;
  environmentCard(): FakeNode;
  portCard(): FakeNode;
  resetGlobalFlagsDefaults(source: Record<string, unknown>): void;
  resetVoiceDefaults(source: Record<string, unknown>): void;
  resetFontDefaults(source: Record<string, unknown>): void;
  resetModelDefaults(source: Record<string, unknown>): void;
  resetMemoryDefaults(source: Record<string, unknown>): void;
  resetPhysicsDefaults(source: Record<string, unknown>): void;
  resetMotionDefaults(source: Record<string, unknown>): void;
  resetEnvironmentDefaults(source: Record<string, unknown>): void;
  resetPortDefaults(source: Record<string, unknown>): void;
}

/** 最小假 DOM：只够脚本创建节点并渲染全局开关卡。 */
function probe(): Probe {
  const node = (): FakeNode => ({
    nodeType: 1,
    attrs: {},
    children: [],
    listeners: {},
    get firstElementChild() {
      return this.children[0] ?? null;
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    addEventListener(name, listener) {
      this.listeners[name] = listener;
    },
    append(...kids) {
      this.children.push(...kids.filter(Boolean));
    },
  });
  const document = {
    createElement: node,
    createElementNS: node,
    createTextNode: () => ({ nodeType: 3 }),
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const script = [
    coreScript('/dsh-pet-7340', {
      voices: [],
      defaultVoice: 'edge/zh-CN-XiaoyiNeural',
      defaultClickSoundName: 'click-duck.wav',
      fonts: [],
      displays: [],
      corners: [],
      portMin: 1,
      portMax: 65535,
      physics: {},
      font: {},
      weights: { idle: 10, turn: 5, move: 5 },
      powerContextProviderId: POWERCONTEXT_MEMORY_ID,
    }),
    overlayScript(),
    widgetsScript(),
    globalsScript(),
    petsScript(),
    'globalThis.__probe = { state, pickGlobals, petsBody, globalFlagsCard, voiceCard, fontCard, modelCard, memoryCard, balanceCard, physicsCard, motionCard, environmentCard, portCard, resetGlobalFlagsDefaults, resetVoiceDefaults, resetFontDefaults, resetModelDefaults, resetMemoryDefaults, resetPhysicsDefaults, resetMotionDefaults, resetEnvironmentDefaults, resetPortDefaults };',
  ].join('\n');
  const context: Record<string, unknown> = {
    document,
    location: { hash: '' },
    history: { replaceState() {} },
    URLSearchParams,
  };
  runInNewContext(script, context);
  return context.__probe as Probe;
}

function walk(node: FakeNode, out: FakeNode[] = []): FakeNode[] {
  out.push(node);
  for (const kid of node.children) if (kid?.nodeType === 1) walk(kid, out);
  return out;
}

describe('独立模式 全局开关 —— 窗口置顶', () => {
  test('读取：缺省保持置顶，显式 false 原样带出', () => {
    const api = probe();
    assert.equal(api.pickGlobals({}).alwaysOnTop, true);
    assert.equal(api.pickGlobals({ alwaysOnTop: false }).alwaysOnTop, false);
  });

  test('保存体带上 alwaysOnTop 的当前草稿值', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ alwaysOnTop: false });
    api.state.pets = { main: [] };
    assert.equal(api.petsBody().alwaysOnTop, false);
  });

  test('全局卡片渲染窗口置顶开关', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({});
    const ids = walk(api.globalFlagsCard())
      .map((item) => item.attrs.id)
      .filter(Boolean);
    assert.ok(ids.includes('g-always-on-top'), '全局卡片必须包含窗口置顶开关');
  });
});

describe('独立模式 全局开关 —— 显示任务栏', () => {
  test('读取：缺省关闭，显式 true 原样带出', () => {
    const api = probe();
    assert.equal(api.pickGlobals({}).showInTaskbar, false);
    assert.equal(api.pickGlobals({ showInTaskbar: true }).showInTaskbar, true);
  });

  test('保存体带上 showInTaskbar 的当前草稿值', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ showInTaskbar: true });
    api.state.pets = { main: [] };
    assert.equal(api.petsBody().showInTaskbar, true);
  });

  test('全局卡片渲染显示任务栏开关', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({});
    const ids = walk(api.globalFlagsCard())
      .map((item) => item.attrs.id)
      .filter(Boolean);
    assert.ok(ids.includes('g-show-in-taskbar'), '全局卡片必须包含显示任务栏开关');
  });
});

describe('独立模式端口', () => {
  test('读取：合法端口原样带出，缺失或非法时为 null', () => {
    const api = probe();
    assert.equal(api.pickGlobals({ port: 17340 }).port, 17340);
    for (const port of [undefined, 0, 65536, 1.5, '17340']) {
      assert.equal(api.pickGlobals({ port }).port, null, String(port));
    }
  });

  test('保存体带上当前端口', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ port: 20000 });
    api.state.pets = { main: [] };
    assert.equal(api.petsBody().port, 20000);
  });

  test('端口卡片渲染输入框，恢复默认只回填 port', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ port: 20000 });
    const ids = walk(api.portCard())
      .map((item) => item.attrs.id)
      .filter(Boolean);
    assert.ok(ids.includes('g-port'), '独立模式卡片必须包含端口输入框');
    api.resetPortDefaults({ port: 17340 });
    assert.equal(api.state.globals.port, 17340);
  });

  test('端口输入非法立即提示并将草稿置为无效，改回合法值后恢复', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ port: 17340 });
    const nodes = walk(api.portCard());
    const input = nodes.find((item) => item.attrs.id === 'g-port');
    const feedback = nodes.find((item) => item.className === 'dsh-pet-cfg__msg');
    assert.ok(input && feedback);

    input.value = '70000';
    input.listeners.input();
    assert.equal(api.state.globals.port, null);
    assert.equal(feedback.hidden, false);
    assert.match(feedback.textContent ?? '', /65535/);

    input.value = '20000';
    input.listeners.input();
    assert.equal(api.state.globals.port, 20000);
    assert.equal(feedback.hidden, true);
  });
});

describe('独立模式 全局开关 —— 碎碎念屏幕截图', () => {
  test('读取：缺省关闭，显式 true 原样带出', () => {
    const api = probe();
    assert.equal(api.pickGlobals({}).whisperScreenshotEnabled, false);
    assert.equal(api.pickGlobals({ whisperScreenshotEnabled: true }).whisperScreenshotEnabled, true);
  });

  test('保存体带上 whisperScreenshotEnabled 的当前草稿值', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ whisperScreenshotEnabled: true });
    api.state.pets = { main: [] };
    assert.equal(api.petsBody().whisperScreenshotEnabled, true);
  });

  test('碎碎念屏幕截图开关放在对话上下文卡，不留在全局卡', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({});
    const ids = walk(api.modelCard())
      .map((item) => item.attrs.id)
      .filter(Boolean);
    assert.ok(ids.includes('g-whisper-screenshot'), '对话上下文卡必须包含碎碎念屏幕截图开关');
    const globalIds = walk(api.globalFlagsCard())
      .map((item) => item.attrs.id)
      .filter(Boolean);
    assert.equal(globalIds.includes('g-whisper-screenshot'), false, '全局卡只保留 8 个全局开关');
  });
});

describe('独立模式 全局开关 —— 三组布局', () => {
  test('按通知、交互、桌面窗口分组，四个对话开关挪到对话上下文卡', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({});
    const card = api.globalFlagsCard();
    const titles = walk(card)
      .filter((item) => item.className === 'dsh-pet-cfg__globalGroupTitle')
      .map((item) => item.textContent);
    assert.deepEqual(titles, ['通知与静默', '交互与显示', '桌面窗口']);
    const groupCount = walk(card).filter((item) => item.className === 'dsh-pet-cfg__globalGroup').length;
    assert.equal(groupCount, 3);
    const ids = walk(card)
      .map((item) => item.attrs.id)
      .filter(Boolean);
    for (const id of [
      'g-notify',
      'g-notify-focused',
      'g-auto-silent',
      'g-name-tip',
      'g-confine',
      'g-always-on-top',
      'g-show-in-taskbar',
      'g-tray',
    ]) {
      assert.ok(ids.includes(id), '全局卡缺少 ' + id);
    }
    for (const id of ['g-whisper-image', 'g-whisper-screenshot', 'g-chat-image', 'g-chat-anim']) {
      assert.equal(ids.includes(id), false, '对话开关不应留在全局卡：' + id);
    }
  });
});

describe('独立模式 音效与语音 —— 点击音效', () => {
  test('读取：缺省音量 0.5、缺省文件名 click-duck.wav；显式值原样带出', () => {
    const api = probe();
    assert.equal(api.pickGlobals({}).clickSoundVolume, 0.5);
    assert.equal(api.pickGlobals({ clickSoundVolume: 0.25 }).clickSoundVolume, 0.25);
    assert.equal(api.pickGlobals({}).clickSoundName, 'click-duck.wav');
    assert.equal(api.pickGlobals({ clickSoundName: 'meow.mp3' }).clickSoundName, 'meow.mp3');
    api.state.globals = api.pickGlobals({ clickSoundVolume: 0.25, clickSoundName: 'meow.mp3' });
    api.state.pets = { main: [] };
    assert.equal(api.petsBody().clickSoundVolume, 0.25);
    assert.equal(api.petsBody().clickSoundName, 'meow.mp3');
  });

  test('点击音效开关、音量和音效选择在音效与语音卡，不在全局开关卡', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({});
    api.state.meta = { sounds: 'D:/dsh-pet/sound' };
    api.state.soundFiles = ['click-duck.wav', 'meow.mp3'];
    const ids = (node: FakeNode): string[] =>
      walk(node)
        .map((item) => item.attrs.id || item.id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);
    assert.ok(ids(api.voiceCard()).includes('g-click'), '音效与语音卡应包含点击音效开关');
    assert.ok(ids(api.voiceCard()).includes('g-click-volume'), '音效与语音卡应包含点击音效音量');
    assert.ok(ids(api.voiceCard()).includes('g-click-name'), '音效与语音卡应包含音效选择');
    assert.equal(ids(api.globalFlagsCard()).includes('g-click'), false, '全局开关卡不应再出现点击音效');
    assert.equal(ids(api.globalFlagsCard()).includes('g-click-volume'), false, '全局开关卡不应出现点击音效音量');
    assert.equal(ids(api.globalFlagsCard()).includes('g-click-name'), false, '全局开关卡不应出现音效选择');
  });
});

describe('独立模式 音效与语音 —— 分组布局', () => {
  test('点击开关独占一行、音效与点击音量并排；播报四个开关在一行', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({});
    api.state.meta = { sounds: 'D:/dsh-pet/sound' };
    api.state.soundFiles = [];
    const groups = walk(api.voiceCard()).filter((item) => item.className === 'dsh-pet-cfg__globalGroup');
    assert.equal(groups.length, 2);
    const titles = groups.map(
      (group) => walk(group).find((item) => item.className === 'dsh-pet-cfg__globalGroupTitle')?.textContent,
    );
    assert.deepEqual(titles, ['点击', '播报']);
    const clickRows = groups[0]?.children ?? [];
    assert.equal(clickRows[1]?.className, 'dsh-pet-cfg__globalItems', '点击开关独占一行');
    assert.ok(walk(clickRows[1] as FakeNode).some((item) => item.attrs.id === 'g-click'));
    assert.equal(clickRows[2]?.className, 'dsh-pet-cfg__grid2', '音效与点击音量并排一行');
    const broadcastRows = groups[1]?.children ?? [];
    assert.equal(broadcastRows[1]?.className, 'dsh-pet-cfg__grid4', '四个播报开关同排');
    const broadcastIds = walk(broadcastRows[1] as FakeNode)
      .map((item) => item.attrs.id)
      .filter(Boolean);
    for (const id of ['g-voice', 'g-voice-whisper', 'g-voice-todo', 'g-voice-notify']) {
      assert.ok(broadcastIds.includes(id), '播报组缺少 ' + id);
    }
  });
});

describe('独立模式 物理 —— 撞击动画', () => {
  test('读取：缺省开启，显式 false 保留；保存体带出当前值', () => {
    const api = probe();
    assert.equal((api.pickGlobals({}).physics as { impactAnimEnabled: boolean }).impactAnimEnabled, true);
    assert.equal(
      (api.pickGlobals({ physics: { impactAnimEnabled: false } }).physics as { impactAnimEnabled: boolean })
        .impactAnimEnabled,
      false,
    );
    api.state.globals = api.pickGlobals({ physics: { impactAnimEnabled: false } });
    api.state.pets = { main: [] };
    assert.equal((api.petsBody().physics as { impactAnimEnabled: boolean }).impactAnimEnabled, false);
  });

  test('物理卡渲染撞击动画开关', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({});
    const ids = walk(api.physicsCard())
      .map((item) => item.attrs.id)
      .filter(Boolean);
    assert.ok(ids.includes('g-impact'), '物理卡必须包含撞击动画开关');
  });
});

describe('独立模式 右键菜单', () => {
  test('读取：缺省空数组，显式数组原样带出；保存体带出当前值', () => {
    const api = probe();
    assert.deepEqual([...(api.pickGlobals({}).menu as string[])], []);
    assert.deepEqual([...(api.pickGlobals({ menu: ['chat', 'todo'] }).menu as string[])], ['chat', 'todo']);
    api.state.globals = api.pickGlobals({ menu: ['chat', 'todo'] });
    api.state.pets = { main: [] };
    assert.deepEqual([...(api.petsBody().menu as string[])], ['chat', 'todo']);
  });
});

function globalsFixture(): { api: Probe; defaults: Record<string, unknown> } {
  const api = probe();
  api.state.globals = api.pickGlobals({
    notificationsEnabled: false,
    notifyWhenFocused: false,
    automationSilent: false,
    nameTooltipEnabled: false,
    confineToScreen: false,
    alwaysOnTop: false,
    showInTaskbar: false,
    trayEnabled: false,
    voiceEnabled: false,
    clickSoundEnabled: false,
    clickSoundVolume: 0.1,
    clickSoundName: 'current.wav',
    voiceName: 'current-voice',
    voiceVolume: 0.2,
    voiceWhisperEnabled: false,
    voiceTodoEnabled: false,
    voiceNotifyEnabled: false,
    speechProvider: 'current-speech',
    chatMemoryRounds: 0,
    chatImageLimit: 0,
    whisperImageEnabled: false,
    whisperScreenshotEnabled: true,
    chatImageEnabled: false,
    chatAnimationEnabled: false,
    environmentCity: '当前城市',
    font: { family: 'simsun', size: 12, followPet: false },
    physics: {
      gravity: 1,
      restitution: 0.1,
      groundFriction: 0.2,
      throwPower: 0.3,
      ceilingBounce: false,
      petCollision: false,
      dragSpring: false,
      impactAnimEnabled: false,
      flightTilt: false,
      hapticEnabled: true,
      tiltGravity: true,
      shakeThrow: true,
    },
    animationWeights: { idle: 50, turn: 20, move: 10 },
    memory: {
      provider: 'native',
      powercontext: { endpoint: 'http://current:8000', token: 'current-token', optimizeQuery: true },
    },
  });
  api.state.globals.notePanelScale = 1.25;
  const defaults = api.pickGlobals(
    {
      notificationsEnabled: true,
      notifyWhenFocused: true,
      automationSilent: true,
      nameTooltipEnabled: true,
      confineToScreen: true,
      alwaysOnTop: true,
      showInTaskbar: true,
      trayEnabled: true,
      voiceEnabled: true,
      clickSoundEnabled: true,
      clickSoundVolume: 0.9,
      clickSoundName: 'default.wav',
      voiceName: 'default-voice',
      voiceVolume: 0.8,
      voiceWhisperEnabled: true,
      voiceTodoEnabled: true,
      voiceNotifyEnabled: true,
      speechProvider: 'default-speech',
      chatMemoryRounds: 10,
      chatImageLimit: 20,
      whisperImageEnabled: true,
      whisperScreenshotEnabled: false,
      chatImageEnabled: true,
      chatAnimationEnabled: true,
      environmentCity: '',
      font: { family: 'candy', size: 21, followPet: true },
      physics: {
        gravity: 1400,
        restitution: 0.78,
        groundFriction: 2.5,
        throwPower: 1,
        ceilingBounce: true,
        petCollision: true,
        dragSpring: true,
        impactAnimEnabled: true,
        flightTilt: true,
        hapticEnabled: false,
        tiltGravity: false,
        shakeThrow: false,
      },
      animationWeights: { idle: 10, turn: 5, move: 5 },
      memory: {
        provider: 'native',
        powercontext: { endpoint: 'http://default:8000', token: '', optimizeQuery: false },
      },
    },
    false,
  );
  api.state.defaults = defaults;
  return { api, defaults };
}

describe('独立模式 分类恢复默认 —— 按钮', () => {
  test('有默认值的卡片都渲染恢复默认按钮，余额卡不渲染', () => {
    const { api } = globalsFixture();
    api.state.soundFiles = [];
    api.state.voiceOptions = [];
    api.state.speechProviders = [];
    api.state.memoryProviders = [];
    api.state.meta = { sounds: '' };
    for (const card of [
      api.globalFlagsCard(),
      api.voiceCard(),
      api.fontCard(),
      api.modelCard(),
      api.memoryCard(),
      api.physicsCard(),
      api.motionCard(),
      api.environmentCard(),
    ]) {
      const button = walk(card).find((item) => item.textContent === '恢复默认');
      assert.ok(button, '卡片缺少恢复默认按钮');
      assert.equal(button.disabled, false);
    }
    assert.equal(
      walk(api.balanceCard()).some((item) => item.textContent === '恢复默认'),
      false,
    );
  });

  test('没有取到默认值时恢复默认按钮禁用', () => {
    const { api } = globalsFixture();
    api.state.defaults = null;
    const button = walk(api.globalFlagsCard()).find((item) => item.textContent === '恢复默认');
    assert.equal(button?.disabled, true);
  });
});

describe('独立模式 分类恢复默认 —— 字段映射', () => {
  test('全局开关、语音与对话上下文只恢复本卡字段', () => {
    const { api, defaults } = globalsFixture();
    api.resetGlobalFlagsDefaults(defaults);
    assert.equal(api.state.globals.notificationsEnabled, true);
    assert.equal(api.state.globals.trayEnabled, true);
    assert.equal(api.state.globals.voiceEnabled, false, '全局开关恢复不应改语音卡字段');

    api.resetVoiceDefaults(defaults);
    assert.equal(api.state.globals.voiceEnabled, true);
    assert.equal(api.state.globals.speechProvider, 'default-speech');
    assert.equal(api.state.globals.chatMemoryRounds, 0, '语音恢复不应改对话上下文');

    api.resetModelDefaults(defaults);
    assert.equal(api.state.globals.chatMemoryRounds, 10);
    assert.equal(api.state.globals.chatImageLimit, 20);
    assert.equal(api.state.globals.whisperImageEnabled, true);
    assert.equal(api.state.globals.whisperScreenshotEnabled, false);
    assert.equal(api.state.globals.chatImageEnabled, true);
    assert.equal(api.state.globals.chatAnimationEnabled, true);
    assert.equal(api.state.globals.environmentCity, '当前城市', '对话上下文恢复不应改环境城市');
  });

  test('外观与字体只恢复字体，不改笔记面板大小', () => {
    const { api, defaults } = globalsFixture();
    api.resetFontDefaults(defaults);
    assert.deepEqual(
      { ...(api.state.globals.font as Record<string, unknown>) },
      { family: 'candy', size: 21, followPet: true },
    );
    assert.equal(api.state.globals.notePanelScale, 1.25);
  });

  test('物理卡只恢复本卡字段，保留移动端开关', () => {
    const { api, defaults } = globalsFixture();
    api.resetPhysicsDefaults(defaults);
    const physics = api.state.globals.physics as Record<string, unknown>;
    assert.equal(physics.gravity, 1400);
    assert.equal(physics.impactAnimEnabled, true);
    assert.equal(physics.hapticEnabled, true);
    assert.equal(physics.tiltGravity, true);
    assert.equal(physics.shakeThrow, true);
  });

  test('长期记忆与动作频率为深拷贝，环境恢复默认城市', () => {
    const { api, defaults } = globalsFixture();
    api.resetMemoryDefaults(defaults);
    const memory = api.state.globals.memory as {
      provider: string;
      powercontext: { endpoint: string; token: string; optimizeQuery: boolean };
    };
    assert.equal(memory.powercontext.endpoint, 'http://default:8000');
    memory.powercontext.token = 'changed';
    assert.equal(
      (defaults.memory as { powercontext: { token: string } }).powercontext.token,
      '',
      '恢复默认后修改草稿不应改到默认值',
    );

    api.resetMotionDefaults(defaults);
    assert.deepEqual(
      { ...(api.state.globals.animationWeights as Record<string, unknown>) },
      { idle: 10, turn: 5, move: 5 },
    );
    api.resetEnvironmentDefaults(defaults);
    assert.equal(api.state.globals.environmentCity, '');
  });

  test('默认值规范化不覆盖当前 physicsSource', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ physics: { gravity: 100 } });
    api.pickGlobals({ physics: { hapticEnabled: true, gravity: 200 } }, false);
    api.state.pets = { main: [] };
    assert.equal('hapticEnabled' in (api.petsBody().physics as Record<string, unknown>), false);
  });
});

describe('独立模式 分类恢复默认 —— 确认与保存', () => {
  test('确认后回填并立即保存；取消或没有默认值时不保存', async () => {
    const calls: string[] = [];
    const applied: number[] = [];
    let confirmResult = true;
    let saveDisabled = false;
    const state: { defaults: Record<string, unknown> | null } = { defaults: { marker: 1 } };
    const context: Record<string, unknown> = {
      state,
      byId: () => ({ disabled: saveDisabled }),
      confirmDialog: async () => {
        calls.push('confirm');
        return confirmResult;
      },
      markDirty: (value: boolean) => calls.push('dirty:' + value),
      renderPetsPanel: () => calls.push('render'),
      savePets: async () => calls.push('save'),
    };
    runInNewContext(globalsScript() + '\nglobalThis.__probe = { resetCard };', context);
    const resetCard = (
      context as unknown as {
        __probe: { resetCard: (apply: (defaults: Record<string, unknown>) => void) => Promise<void> };
      }
    ).__probe.resetCard;

    await resetCard((defaults) => applied.push(Number(defaults.marker)));
    assert.deepEqual(applied, [1]);
    assert.deepEqual(calls, ['confirm', 'dirty:true', 'render', 'save']);

    calls.length = 0;
    confirmResult = false;
    await resetCard(() => {
      throw new Error('取消时不应回填');
    });
    assert.deepEqual(calls, ['confirm']);

    calls.length = 0;
    confirmResult = true;
    state.defaults = null;
    await resetCard(() => {
      throw new Error('没有默认值不应回填');
    });
    assert.deepEqual(calls, []);

    calls.length = 0;
    state.defaults = { marker: 1 };
    saveDisabled = true;
    await resetCard(() => {
      throw new Error('保存中不应回填');
    });
    assert.deepEqual(calls, []);
  });
});
