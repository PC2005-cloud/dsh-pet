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
import { petsScript } from './script/pets.ts';
import { widgetsScript } from './script/widgets.ts';

interface FakeNode {
  nodeType: number;
  attrs: Record<string, string>;
  children: FakeNode[];
  setAttribute(name: string, value: string): void;
  addEventListener(): void;
  append(...kids: FakeNode[]): void;
}

interface Probe {
  state: { globals: Record<string, unknown>; pets: Record<string, unknown[]> };
  pickGlobals(main: Record<string, unknown>): Record<string, unknown>;
  petsBody(): Record<string, unknown>;
  globalFlagsCard(): FakeNode;
}

/** 最小假 DOM：只够脚本创建节点并渲染全局开关卡。 */
function probe(): Probe {
  const node = (): FakeNode => ({
    nodeType: 1,
    attrs: {},
    children: [],
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    addEventListener() {},
    append(...kids) {
      this.children.push(...kids.filter(Boolean));
    },
  });
  const document = {
    createElement: node,
    createTextNode: () => ({ nodeType: 3 }),
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const script = [
    coreScript('/dsh-pet-7340', {
      voices: [],
      defaultVoice: 'edge/zh-CN-XiaoyiNeural',
      fonts: [],
      displays: [],
      corners: [],
      physics: {},
      font: {},
      weights: { idle: 10, turn: 5, move: 5 },
      powerContextProviderId: POWERCONTEXT_MEMORY_ID,
    }),
    widgetsScript(),
    globalsScript(),
    petsScript(),
    'globalThis.__probe = { state, pickGlobals, petsBody, globalFlagsCard };',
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

  test('全局卡片渲染碎碎念屏幕截图开关', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({});
    const ids = walk(api.globalFlagsCard())
      .map((item) => item.attrs.id)
      .filter(Boolean);
    assert.ok(ids.includes('g-whisper-screenshot'), '全局卡片必须包含碎碎念屏幕截图开关');
  });
});
