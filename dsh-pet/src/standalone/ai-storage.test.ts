import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { writePrivateJson, writeAiSettings, readAiSettings, restrictFile } from './ai-storage.ts';
import { createStandaloneAi } from './ai-provider.ts';

/** 只认 Windows 上会留下宽权限的内置主体与 SID；测试跳过时不会执行。 */
const WIDE_ACL_PATTERN = /(?:Everyone|Authenticated Users|BUILTIN\\Users|S-1-1-0|S-1-5-11|S-1-5-32-545)/i;

/** 调用本机 icacls，读取或修改 Windows ACL。 */
function runIcacls(args: string[]): string {
  return execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'), args, {
    encoding: 'utf8',
    windowsHide: true,
  });
}

test('private JSON writes atomically; rejects non-file destinations and cleans failed serialization', () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-storage-'));
  try {
    const path = join(home, 'private.json');
    writePrivateJson(path, { value: 1 });
    writePrivateJson(path, { value: 2 });
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { value: 2 });
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
    mkdirSync(join(home, 'directory.json'));
    assert.throws(() => writePrivateJson(join(home, 'directory.json'), {}), /Unsafe/);
    assert.throws(() => writePrivateJson(join(home, 'missing', 'private.json'), {}));
    assert.throws(() => writePrivateJson(path, { fail: BigInt(1) }));
    assert.equal(readdirSync(home).filter((name) => name.endsWith('.tmp')).length, 0);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { value: 2 });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('oversize, non-file and invalid persisted settings fail closed with sanitized service logs', () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-storage-'));
  const messages: string[] = [];
  const logger = {
    info() {},
    warn() {},
    debug() {},
    error(message: string) {
      messages.push(message);
    },
  };
  try {
    assert.equal(readAiSettings(home), undefined);
    const path = join(home, 'dsh-pet', 'standalone-ai.json');
    writeFileSync(path, 'secret'.repeat(6000));
    assert.throws(() => createStandaloneAi(home, logger), /^Error: Cannot securely load standalone AI settings\.$/);
    rmSync(path);
    mkdirSync(path);
    assert.throws(() => readAiSettings(home), /Unsafe/);
    rmSync(path, { recursive: true });
    writePrivateJson(path, { protocol: 'bad-secret' });
    assert.throws(() => createStandaloneAi(home, logger), /Cannot securely load/);
    assert.equal(
      messages.some((message) => message.includes('secret')),
      false,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('persistence failure pauses a previously ready backend and never logs key material', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-storage-'));
  const logger = { info() {}, warn() {}, debug() {}, error() {} };
  const ai = createStandaloneAi(home, logger);
  try {
    await ai.saveSettings({
      service: 'custom',
      keys: { CUSTOM_API_KEY: 'test-secret' },
      profiles: { custom: { protocol: 'openai-compatible', baseUrl: 'https://example.test', model: 'selected' } },
    });
    const path = join(home, 'dsh-pet', 'standalone-ai.json');
    rmSync(path);
    mkdirSync(path);
    await assert.rejects(
      ai.saveSettings({
        profiles: { custom: { protocol: 'openai-compatible', baseUrl: 'https://example.test', model: 'changed' } },
      }),
      /^Error: Cannot securely save standalone AI settings\.$/,
    );
    assert.equal(ai.isReady(), false);
    rmSync(path, { recursive: true });
    await ai.saveSettings({});
    assert.equal(ai.isReady(), true);
  } finally {
    ai.dispose();
    rmSync(home, { recursive: true, force: true });
  }
});

test('Windows 显式宽 ACE：restrictFile 后不再残留宽主体', { skip: process.platform !== 'win32' }, () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-acl-'));
  try {
    const path = join(home, 'explicit-wide-acl.json');
    writeFileSync(path, '{}');
    runIcacls([path, '/grant:r', '*S-1-1-0:M', '*S-1-5-11:M', '*S-1-5-32-545:RX']);
    assert.match(runIcacls([path]), WIDE_ACL_PATTERN, '夹具必须先带上显式宽 ACE');
    restrictFile(path);
    assert.doesNotMatch(runIcacls([path]), WIDE_ACL_PATTERN);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('Windows AI 设置：写入后读取成功且文件不含宽 ACL', { skip: process.platform !== 'win32' }, () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-acl-'));
  try {
    writeAiSettings(home, { value: 1 });
    assert.deepEqual(readAiSettings(home), { value: 1 });
    const path = join(home, 'dsh-pet', 'standalone-ai.json');
    assert.doesNotMatch(runIcacls([path]), WIDE_ACL_PATTERN);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
