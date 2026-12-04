/**
 * XDG 自启条目的读写：路径推导、内容生成、开关幂等，以及「目标丢失读成关闭」。
 *
 * 被测模块是 runtime 侧的 CommonJS，直接用 createRequire 加载真实实现；
 * 不 mock 内部函数，只用临时目录当 home / XDG_CONFIG_HOME。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const autostart = require('../../runtime/electron-helper/main/autostart.js');

/** 每例一个临时 home，互不污染。 */
function makeHome() {
  return mkdtempSync(join(tmpdir(), 'dsh-pet-autostart-'));
}

/** 造一个"可执行文件"，返回路径；用来验证 Exec 目标存在性判定。 */
function makeFakeExec(dir, name) {
  const file = join(dir, name);
  writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
  return file;
}

/** 按整行比较：路径里的 `\` 在正则里是转义符，`\dsh-pet` 会被读成数字，不能用 RegExp 拼。 */
function hasLine(text, line) {
  return text.split('\n').includes(line);
}

test('路径推导：XDG_CONFIG_HOME 优先，未设时回落 ~/.config', () => {
  const home = makeHome();
  try {
    assert.equal(
      autostart.autostartPath({ XDG_CONFIG_HOME: '/xdg/config' }, home),
      join('/xdg/config', 'autostart', 'dsh-pet.desktop'),
    );
    assert.equal(autostart.autostartPath({}, home), join(home, '.config', 'autostart', 'dsh-pet.desktop'));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('条目内容：Exec 指向同目录启动脚本，并带 GNOME 自启开关', () => {
  const home = makeHome();
  try {
    const execPath = makeFakeExec(home, 'dsh-pet');
    writeFileSync(join(home, 'dsh-pet.sh'), '#!/bin/sh\n', { mode: 0o755 });
    const entry = autostart.desktopEntry(execPath);
    assert.match(entry, /^\[Desktop Entry\]$/m);
    assert.ok(hasLine(entry, `Exec=${join(home, 'dsh-pet.sh')}`), 'Exec 应指向同目录启动脚本');
    assert.match(entry, /^X-GNOME-Autostart-enabled=true$/m);
    assert.match(entry, /^Hidden=false$/m);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('没有启动脚本时退回可执行文件本身', () => {
  const home = makeHome();
  try {
    const execPath = makeFakeExec(home, 'dsh-pet');
    assert.equal(autostart.autostartExec(execPath), execPath);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('开关：开启写条目，关闭删条目，重复开启保持幂等', () => {
  const home = makeHome();
  try {
    const execPath = makeFakeExec(home, 'dsh-pet');
    const options = { env: { XDG_CONFIG_HOME: home }, home, execPath };
    const file = autostart.autostartPath(options.env, home);

    assert.equal(autostart.isEnabled(options), false, '未开启时应为 false');
    autostart.setEnabled(true, options);
    assert.equal(existsSync(file), true, '开启后应写入条目');
    assert.equal(autostart.isEnabled(options), true, '开启后应读为 true');
    assert.ok(hasLine(readFileSync(file, 'utf8'), `Exec=${execPath}`), 'Exec 应指向可执行文件本身');

    autostart.setEnabled(true, options);
    assert.equal(autostart.isEnabled(options), true, '重复开启不应改变结果');

    autostart.setEnabled(false, options);
    assert.equal(existsSync(file), false, '关闭后应删除条目');
    assert.equal(autostart.isEnabled(options), false);
    autostart.setEnabled(false, options); // 再关一次不抛错
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('目标丢失：条目还在但可执行文件已被移走 → 读为关闭', () => {
  const home = makeHome();
  try {
    const execPath = makeFakeExec(home, 'dsh-pet');
    const options = { env: { XDG_CONFIG_HOME: home }, home, execPath };
    autostart.setEnabled(true, options);
    rmSync(execPath);
    assert.equal(autostart.isEnabled(options), false, '目标不在了就不该显示为已开启');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
