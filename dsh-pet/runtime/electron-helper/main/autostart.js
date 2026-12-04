'use strict';
/**
 * Linux 开机自启：在 XDG autostart 目录里维护一个 .desktop 条目。
 *
 * 与 Windows/macOS 的登录项语义对齐：系统（文件）是唯一真源，读的时候现读，不另存配置；
 * 开关失败由调用方回读状态，不假装已经生效。
 * 只写用户目录（$XDG_CONFIG_HOME 或 ~/.config），不碰系统目录，符合绿色版定位。
 * @module dsh-pet/runtime/electron-helper/main/autostart
 */

const { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { dirname, join } = require('node:path');

/** 自启条目的固定文件名；关闭与卸载都按它删。 */
const ENTRY_NAME = 'dsh-pet.desktop';

/**
 * 自启条目所在目录。
 *
 * @param env - 环境变量，默认进程环境（测试注入）。
 * @param home - 用户主目录，默认 `os.homedir()`（测试注入）。
 * @returns 绝对路径。
 */
function autostartDir(env = process.env, home = homedir()) {
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'autostart');
}

/** 自启条目文件的绝对路径。 */
function autostartPath(env = process.env, home = homedir()) {
  return join(autostartDir(env, home), ENTRY_NAME);
}

/**
 * 条目里要执行的程序：打包应用优先用同目录的启动脚本。
 *
 * 脚本负责沙箱起不来时回退 `--no-sandbox`，比直接指 Electron 主程序稳；
 * 没有脚本（开发态或其它平台的包）时退回可执行文件本身。
 */
function autostartExec(execPath = process.execPath) {
  if (execPath.endsWith('.sh')) return execPath;
  const launcher = join(dirname(execPath), 'dsh-pet.sh');
  return existsSync(launcher) ? launcher : execPath;
}

/** 生成条目的完整内容（末尾留一个换行，便于人工追改）。 */
function desktopEntry(execPath = process.execPath) {
  return (
    [
      '[Desktop Entry]',
      'Type=Application',
      'Name=dsh-pet',
      'Comment=DSH 桌面宠物（开机自启）',
      `Exec=${autostartExec(execPath)}`,
      'Terminal=false',
      'X-GNOME-Autostart-enabled=true',
      'Hidden=false',
    ].join('\n') + '\n'
  );
}

/**
 * 读当前是否已开启。
 *
 * 文件存在还不够：`Exec` 指向的目标也必须还在。目录被挪走后读成「关」，
 * 用户重新勾选一次就会按新路径重写，不会留下一条启动失败的条目。
 *
 * @returns 已开启且目标可达时为 true；任何读取失败都按关闭处理。
 */
function isEnabled(options = {}) {
  const { env = process.env, home = homedir() } = options;
  try {
    const file = autostartPath(env, home);
    if (!existsSync(file)) return false;
    const line = readFileSync(file, 'utf8')
      .split('\n')
      .find((text) => text.startsWith('Exec='));
    if (!line) return false;
    const target = line.slice('Exec='.length).trim();
    return target !== '' && existsSync(target);
  } catch {
    return false;
  }
}

/**
 * 开关自启：开启时先写临时文件再改名，避免留下半截条目。
 *
 * @param on - true 写入条目，false 删除条目。
 * @throws 写盘失败时抛出，由调用方决定如何提示（与 Windows 侧一致：不吞错）。
 */
function setEnabled(on, options = {}) {
  const { env = process.env, home = homedir(), execPath = process.execPath } = options;
  const file = autostartPath(env, home);
  if (!on) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  const temp = file + '.tmp';
  writeFileSync(temp, desktopEntry(execPath), 'utf8');
  renameSync(temp, file);
}

module.exports = { ENTRY_NAME, autostartDir, autostartExec, autostartPath, desktopEntry, isEnabled, setEnabled };
