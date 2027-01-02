/**
 * 独立模式宠物区：种类 / 宠物标签条与宠物卡的插件模式结构。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { runInNewContext } from 'node:vm';

import { coreScript } from './script/core.ts';
import { avatarScript } from './script/avatar.ts';
import { overlayScript } from './script/overlay.ts';
import { petCardScript } from './script/pet-card.ts';
import { petsScript } from './script/pets.ts';
import { widgetsScript } from './script/widgets.ts';

interface FakeNode {
  nodeType: number;
  attrs: Record<string, string>;
  className?: string;
  id?: string;
  textContent?: string;
  children: FakeNode[];
  readonly firstElementChild: FakeNode | null;
  append(...kids: FakeNode[]): void;
  setAttribute(name: string, value: string): void;
  addEventListener(): void;
}

interface Probe {
  state: {
    entry: string;
    petIndex: number;
    pets: { main: Record<string, unknown>[] };
    prompts: Record<string, string>;
  };
  kindTabs(): FakeNode;
  petTabs(): FakeNode;
  petCard(): FakeNode;
}

function probe(): Probe {
  const node = (): FakeNode => {
    const el: FakeNode = {
      nodeType: 1,
      attrs: {},
      textContent: '',
      children: [],
      get firstElementChild() {
        return el.children.find((kid) => kid && kid.nodeType === 1) ?? null;
      },
      append(...kids) {
        el.children.push(...kids.filter((kid) => kid !== null && kid !== undefined));
      },
      setAttribute(name, value) {
        el.attrs[name] = String(value);
      },
      addEventListener() {},
    };
    return el;
  };
  const document = {
    createElement: node,
    createElementNS: node,
    createTextNode: (text: string) => ({ nodeType: 3, textContent: text, attrs: {}, children: [] }),
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const script = [
    coreScript('/dsh-pet-7340', {
      voices: [],
      defaultVoice: 'edge/zh-CN-XiaoyiNeural',
      defaultClickSoundName: 'click-duck.wav',
      fonts: ['candy'],
      displays: ['web', 'desktop', 'both', 'none'],
      corners: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
      portMin: 1,
      portMax: 65535,
      physics: {},
      font: {},
      weights: { idle: 10, turn: 5, move: 5 },
      powerContextProviderId: 'powercontext',
    }),
    widgetsScript(),
    overlayScript(),
    avatarScript({ logoUrl: '/dsh-pet-7340/logo', maxSide: 512 }),
    petCardScript(),
    petsScript(),
    'globalThis.__probe = { state, kindTabs, petTabs, petCard };',
  ].join('\n');
  const context: Record<string, unknown> = {
    document,
    location: { hash: '' },
    history: { replaceState() {} },
    URLSearchParams,
    console,
  };
  runInNewContext(script, context);
  return context.__probe as Probe;
}

function walk(node: FakeNode, out: FakeNode[] = []): FakeNode[] {
  out.push(node);
  for (const child of node.children) walk(child, out);
  return out;
}

function withPet(api: Probe): void {
  api.state.entry = 'main';
  api.state.petIndex = 0;
  api.state.prompts = { main: '' };
  api.state.pets = {
    main: [
      {
        id: 'pet-1',
        name: '蓝胖鱼',
        size: 462,
        sizePercent: 20,
        display: 'both',
        position: { corner: 'bottom-right', marginX: 40, marginY: 40 },
      },
    ],
  };
}

describe('独立模式 宠物区 —— 插件模式结构', () => {
  test('顶部两排标签：种类与宠物列表', () => {
    const api = probe();
    withPet(api);
    const kinds = api.kindTabs();
    assert.equal(kinds.className, 'dsh-pet-cfg__kinds');
    assert.deepEqual(
      walk(kinds)
        .filter((item) => item.className?.split(' ')[0] === 'dsh-pet-cfg__tab')
        .map((item) => item.textContent),
      ['内置 (1)'],
    );
    const pets = api.petTabs();
    assert.equal(pets.className, 'dsh-pet-cfg__tabs');
    assert.deepEqual(
      walk(pets)
        .filter((item) => item.className?.split(' ')[0] === 'dsh-pet-cfg__tab')
        .map((item) => item.textContent),
      ['蓝胖鱼 (462px / 20%)', '+ 添加宠物'],
    );
  });

  test('宠物卡使用头像顶栏、2 / 3 / 4 列栅格和卡片头保存删除', () => {
    const api = probe();
    withPet(api);
    const card = api.petCard();
    assert.ok(walk(card).some((item) => item.className === 'dsh-pet-cfg__topRow'));
    assert.ok(walk(card).some((item) => item.className === 'dsh-pet-cfg__avatarCol'));
    assert.ok(walk(card).some((item) => item.className === 'dsh-pet-cfg__grid2'));
    assert.ok(walk(card).some((item) => item.className === 'dsh-pet-cfg__grid3'));
    assert.ok(walk(card).some((item) => item.className === 'dsh-pet-cfg__grid4'));
    const ids = walk(card)
      .map((item) => item.attrs.id || item.id)
      .filter(Boolean);
    for (const id of [
      'pet-name',
      'pet-size',
      'pet-size-percent',
      'pet-display',
      'pet-corner',
      'pet-margin-x',
      'pet-margin-y',
      'pet-balance',
      'pet-whisper',
      'pet-work',
      'pet-fixed',
      'pet-persona',
    ]) {
      assert.ok(ids.includes(id), '宠物卡缺少 ' + id);
    }
    assert.equal(ids.includes('pet-id'), false, '只读 id 输入框已移除');
    const buttonTexts = walk(card)
      .map((item) => item.textContent)
      .filter(Boolean);
    assert.ok(buttonTexts.includes('保存'));
    assert.ok(buttonTexts.includes('删除'));
  });
});
