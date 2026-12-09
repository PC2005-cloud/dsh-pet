/**
 * 余额服务商的取用顺序：配置项 `main.balanceProvider` 优先，空串跟随当前对话服务商。
 *
 * 只钉「选中了谁」与「选中后失败怎么表达」；各服务商的取数与解析归 ../balance.test.ts。
 * 用临时配置目录跑真实的配置合并，不打桩 readAllConfig——顺序这件事就发生在合并之后。
 * @module dsh-pet/src/host/plugin/balance-poll.test
 */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerBalanceProvider, resetBalanceProviders } from '../balance/index.ts';
import type { ConfigPaths } from '../config.ts';
import type { FileLogger } from '../log-file.ts';
import { PollStateStore } from '../state.ts';
import type { HostContext } from './context.ts';
import { createBalancePoll } from './balance-poll.ts';

const tempDirs: string[] = [];

afterEach(() => {
  resetBalanceProviders();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** 造一份临时配置目录：自带最小内置默认（含空余额服务商）与用户主配置。
 *  `withDefault` 为假时默认配置不可达，用来钉住「读配置失败按跟随处理」。
 *  不读包内 assets：源码形态下 `PACKAGE_ROOT` 指向 src/，那条路径只在构建产物里成立。 */
function configOf(overlay: Record<string, unknown>, withDefault = true): ConfigPaths {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-balance-provider-'));
  tempDirs.push(root);
  mkdirSync(join(root, 'pet'), { recursive: true });
  const defaultFile = join(root, 'config.jsonc');
  writeFileSync(defaultFile, JSON.stringify({ balanceProvider: '' }), 'utf8');
  const userFile = join(root, 'main-config.jsonc');
  writeFileSync(userFile, JSON.stringify(overlay), 'utf8');
  return {
    defaultFile: withDefault ? defaultFile : join(root, 'missing.jsonc'),
    userFile,
    legacyUserFile: join(root, 'main-config.json'),
    petDir: join(root, 'pet'),
  };
}

/** 一个必定成功的服务商，用结果里的 provider 证明「是谁被选中」。 */
function useProvider(id: string): void {
  registerBalanceProvider({
    id,
    name: id + ' 服务商',
    async fetch({ provider }) {
      return { ok: true, provider, shape: 'points', data: { unit: '积分', total: '1' } };
    },
  });
}

/** 造最小依赖并返回刷新函数与写进 S 的余额叶子。 */
function harness(configPaths: ConfigPaths, chatProvider: string) {
  const state = new PollStateStore();
  const poll = createBalancePoll({
    ctx: {
      agentDefaultModel: { currentSelection: () => ({ provider: chatProvider, model: 'x' }) },
      credentials: { resolve: async () => ({ value: 'key' }) },
      get: () => undefined,
    } as unknown as HostContext,
    configPaths,
    getActivePetId: () => '',
    log: { info: () => {}, warn: () => {} } as unknown as FileLogger,
    standaloneAiBalance: () => undefined,
    state,
  });
  const leaf = (): { ok: boolean; provider: string; reason?: string } =>
    state.read().sections.balance.data as { ok: boolean; provider: string; reason?: string };
  return { refreshBalance: poll.refreshBalance, leaf };
}

test('配置指定了服务商：用它查，不跟随当前对话服务商', async () => {
  useProvider('test-a');
  useProvider('test-b');
  const { refreshBalance, leaf } = harness(configOf({ balanceProvider: 'test-a' }), 'test-b');
  await refreshBalance();
  assert.equal(leaf().ok, true);
  assert.equal(leaf().provider, 'test-a', '配置项优先于当前对话服务商');
});

test('本次显式指定服务商：压过配置，且只影响这一次', async () => {
  useProvider('test-a');
  useProvider('test-b');
  const { refreshBalance, leaf } = harness(configOf({ balanceProvider: 'test-a' }), 'test-b');
  await refreshBalance(true, 'main', 'test-b');
  assert.equal(leaf().provider, 'test-b', '显式指定优先于配置项');

  await refreshBalance();
  assert.equal(leaf().provider, 'test-a', '覆盖只作用于这一次，之后回到配置');
});

test('本次显式指定未注册的服务商：显式 unsupported，不回落配置', async () => {
  useProvider('test-a');
  const { refreshBalance, leaf } = harness(configOf({ balanceProvider: 'test-a' }), 'test-a');
  await refreshBalance(true, 'main', 'no-such-provider');
  assert.equal(leaf().ok, false);
  assert.equal(leaf().provider, 'no-such-provider');
  assert.equal(leaf().reason, 'unsupported');
});

test('配置为空：跟随当前对话服务商', async () => {
  useProvider('test-a');
  useProvider('test-b');
  const { refreshBalance, leaf } = harness(configOf({ balanceProvider: '' }), 'test-b');
  await refreshBalance();
  assert.equal(leaf().ok, true);
  assert.equal(leaf().provider, 'test-b', '空串等价于跟随');
});

test('配置指向未注册的服务商：显式 unsupported，不回落当前对话服务商', async () => {
  useProvider('test-b');
  const { refreshBalance, leaf } = harness(configOf({ balanceProvider: 'no-such-provider' }), 'test-b');
  await refreshBalance();
  assert.equal(leaf().ok, false);
  assert.equal(leaf().provider, 'no-such-provider', '失败也要报出配置里的那一个，而不是悄悄换人');
  assert.equal(leaf().reason, 'unsupported');
});

test('配置读不出来：按跟随处理，不把余额记成抓取失败', async () => {
  useProvider('test-b');
  const { refreshBalance, leaf } = harness(configOf({ balanceProvider: 'test-a' }, false), 'test-b');
  await refreshBalance();
  assert.equal(leaf().ok, true);
  assert.equal(leaf().provider, 'test-b');
});
