/**
 * 数据位置开关的单测：标记的存在与否就是唯一状态，读写错了会让配置与日志分叉到两个目录。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DATA_DIR_ENV,
  currentPetDataDir,
  isLocalDataEnabled,
  localMarkerPath,
  resolveStartupDataDir,
  setLocalDataEnabled,
} from './pet-data-location.ts';

/** 建一个临时目录并在结束时删除。 */
function withTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-location-'));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('本地数据目录开关 —— 标记即状态', () => {
  test('未建标记：不启用，标记路径落在本地目录下', () => {
    withTempDir((dir) => {
      assert.equal(isLocalDataEnabled(dir), false);
      assert.equal(localMarkerPath(dir), join(dir, '.enabled'));
    });
  });

  test('开启：建出目录与标记，再次读取为启用', () => {
    withTempDir((dir) => {
      const local = join(dir, 'data');
      setLocalDataEnabled(local, true);
      assert.equal(isLocalDataEnabled(local), true);
      assert.ok(existsSync(local), '本地目录应该已创建');
    });
  });

  test('关闭：只删标记，本地目录里已有的数据原样保留', () => {
    withTempDir((dir) => {
      setLocalDataEnabled(dir, true);
      const kept = join(dir, 'main-config.jsonc');
      writeFileSync(kept, '{}', 'utf8');
      setLocalDataEnabled(dir, false);
      assert.equal(isLocalDataEnabled(dir), false);
      assert.equal(readFileSync(kept, 'utf8'), '{}', '关闭开关不得删除用户数据');
    });
  });

  test('关闭一个从未开启的目录：幂等，不抛错', () => {
    withTempDir((dir) => {
      setLocalDataEnabled(dir, false);
      assert.equal(isLocalDataEnabled(dir), false);
    });
  });

  test('目录不可建：抛错且不留下标记', () => {
    withTempDir((dir) => {
      const occupied = join(dir, 'data');
      writeFileSync(occupied, 'not a directory', 'utf8');
      assert.throws(() => setLocalDataEnabled(occupied, true), /数据目录不可用/);
      assert.equal(isLocalDataEnabled(occupied), false);
    });
  });
});

describe('resolveStartupDataDir —— 标记决定本次启动读哪个目录', () => {
  test('标记不存在：回落到 <home>/dsh-pet', () => {
    withTempDir((dir) => {
      assert.equal(resolveStartupDataDir('/home/.dsh', join(dir, 'data')), join('/home/.dsh', 'dsh-pet'));
    });
  });

  test('标记存在：用本地目录', () => {
    withTempDir((dir) => {
      const local = join(dir, 'data');
      setLocalDataEnabled(local, true);
      assert.equal(resolveStartupDataDir('/home/.dsh', local), local);
    });
  });
});

describe('currentPetDataDir —— 环境变量优先，否则默认目录', () => {
  test('未设覆盖：回落到 <home>/dsh-pet', () => {
    const saved = process.env[DATA_DIR_ENV];
    delete process.env[DATA_DIR_ENV];
    try {
      assert.equal(currentPetDataDir('/home/.dsh'), join('/home/.dsh', 'dsh-pet'));
    } finally {
      if (saved !== undefined) process.env[DATA_DIR_ENV] = saved;
    }
  });

  test('设了覆盖：原样返回，不再拼默认子目录', () => {
    const saved = process.env[DATA_DIR_ENV];
    process.env[DATA_DIR_ENV] = join('/opt', 'dsh-pet', 'data');
    try {
      assert.equal(currentPetDataDir('/home/.dsh'), join('/opt', 'dsh-pet', 'data'));
    } finally {
      if (saved === undefined) delete process.env[DATA_DIR_ENV];
      else process.env[DATA_DIR_ENV] = saved;
    }
  });
});
