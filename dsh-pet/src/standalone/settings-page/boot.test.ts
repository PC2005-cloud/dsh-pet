/**
 * 独立模式设置页启动契约：读取内置默认值，以及 Ctrl+S / Cmd+S 同时保存两套设置。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { runInNewContext } from 'node:vm';

import { bootScript } from './script/boot.ts';

interface FakeNode {
  disabled?: boolean;
  hidden?: boolean;
  requestSubmit?: () => void;
}

interface ShortcutEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  prevented: boolean;
  preventDefault(): void;
}

interface Harness {
  state: Record<string, unknown>;
  calls: string[];
  nodes: Record<string, FakeNode>;
  loadPets(): Promise<void>;
  handleSettingsShortcut(event: ShortcutEvent): void;
  saveAllSettings(): void;
}

function harness(options: { defaultsError?: boolean } = {}): Harness {
  const calls: string[] = [];
  const nodes: Record<string, FakeNode> = {
    'panel-config': { hidden: false },
    'pet-save': { disabled: false },
    settings: {
      requestSubmit: () => {
        calls.push('ai-save');
      },
    },
    save: { disabled: false },
  };
  const config = { main: { pets: [] } };
  const defaults = { main: { notificationsEnabled: true } };
  const context = {
    state: {} as Record<string, unknown>,
    byId: (id: string): FakeNode | null => nodes[id] ?? null,
    callApi: async (_method: string, path: string): Promise<unknown> => {
      if (path === '/config') return config;
      if (path === '/config/meta') return { user: 'user-config' };
      if (path === '/config/defaults') {
        if (options.defaultsError === true) throw new Error('defaults unavailable');
        return defaults;
      }
      throw new Error('unexpected path: ' + path);
    },
    pickGlobals: (main: unknown, trackPhysicsSource?: boolean) => ({ main, trackPhysicsSource }),
    initDrafts: () => calls.push('initDrafts'),
    renderPetsPanel: () => calls.push('renderPetsPanel'),
    setStatus: () => {},
    savePets: () => calls.push('savePets'),
    document: { addEventListener() {} },
    window: { addEventListener() {} },
  };
  runInNewContext(
    bootScript() + '\nglobalThis.__probe = { loadPets, handleSettingsShortcut, saveAllSettings };',
    context,
  );
  const probe = (
    context as unknown as {
      __probe: Pick<Harness, 'loadPets' | 'handleSettingsShortcut' | 'saveAllSettings'>;
    }
  ).__probe;
  return { ...probe, state: context.state, calls, nodes };
}

function keyEvent(key: string, overrides: Partial<ShortcutEvent> = {}): ShortcutEvent {
  return {
    key,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
    ...overrides,
  };
}

describe('独立设置页启动 —— 内置默认值', () => {
  test('加载配置时读取默认值，并以非追踪方式规范化', async () => {
    const h = harness();
    await h.loadPets();
    assert.deepEqual(h.state.defaults, { main: { notificationsEnabled: true }, trackPhysicsSource: false });
    assert.ok(h.calls.includes('initDrafts'), '默认值读取后仍应初始化配置草稿');
  });

  test('默认值接口失败时清空默认值，不阻断配置加载', async () => {
    const h = harness({ defaultsError: true });
    await h.loadPets();
    assert.equal(h.state.defaults, null);
    assert.ok(h.calls.includes('initDrafts'), '默认值失败不应阻断配置读取');
  });
});

describe('独立设置页 —— Ctrl+S / Cmd+S 保存', () => {
  for (const modifier of ['ctrlKey', 'metaKey'] as const) {
    test(`${modifier}：配置面板可见时同时保存桌宠配置与 AI 设置`, () => {
      const h = harness();
      const event = keyEvent('s', { [modifier]: true });
      h.handleSettingsShortcut(event);
      assert.equal(event.prevented, true);
      assert.deepEqual(h.calls, ['savePets', 'ai-save']);
    });
  }

  test('配置面板隐藏时不接管快捷键', () => {
    const h = harness();
    h.nodes['panel-config'] = { hidden: true };
    const event = keyEvent('s', { ctrlKey: true });
    h.handleSettingsShortcut(event);
    assert.equal(event.prevented, false);
    assert.deepEqual(h.calls, []);
  });

  test('组合键带 Shift / Alt 或不是 S 时不保存', () => {
    for (const event of [
      keyEvent('s', { ctrlKey: true, shiftKey: true }),
      keyEvent('s', { ctrlKey: true, altKey: true }),
      keyEvent('x', { ctrlKey: true }),
    ]) {
      const h = harness();
      h.handleSettingsShortcut(event);
      assert.equal(event.prevented, false);
      assert.deepEqual(h.calls, []);
    }
  });

  test('某套保存按钮禁用时只保存另一套', () => {
    const h = harness();
    h.nodes['pet-save'] = { disabled: true };
    h.handleSettingsShortcut(keyEvent('s', { ctrlKey: true }));
    assert.deepEqual(h.calls, ['ai-save']);
  });
});
