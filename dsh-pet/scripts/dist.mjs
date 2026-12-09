#!/usr/bin/env node
/**
 * 打包双击可运行的桌宠应用，是 electron-builder 的薄封装，产物只有「解包目录」一种形态。
 * 只出解包目录：portable 是 NSIS 自解压壳，每次启动都要把整个应用目录解压到 %TEMP%，对 Electron 体量得不偿失；
 * nsis 安装包对自用与绿色分发没有增量价值，故不提供。
 * 平台取第一个命令行参数（win32 / linux / darwin），缺省为当前平台。
 * macOS 只出未公证的 .app：用临时身份（ad-hoc）签名，供本机直接打开，不能当正式 Release 分发。
 * 不下载 Electron：默认只认本机已解压目录，找不到就明确失败，避免本地开发被静默拉走一百多兆；
 * 只有设了 DSH_PET_ALLOW_ELECTRON_DOWNLOAD=1 才交回 electron-builder 自行下载（CI 用）。
 * 打包二进制统一走 npmmirror 镜像，因为本机 github.com 不通。
 * @module dsh-pet/scripts/dist
 */
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

/** Electron 可执行文件相对解压目录的路径（按平台）。 */
const ELECTRON_REL =
  process.platform === 'win32'
    ? 'electron.exe'
    : process.platform === 'darwin'
      ? join('Electron.app', 'Contents', 'MacOS', 'Electron')
      : 'electron';

/**
 * 解析本机 Electron 解压目录，一个字节都不下载。
 *
 * 候选依次是 DSH_PET_ELECTRON_DIST、DSH_PET_ELECTRON_PATH 所在目录、$DSH_HOME/electron；
 * 本机都没有时：开了允许下载就返回 undefined（不传 electronDist），否则直接退出进程。
 *
 * @returns 解压目录，或 undefined（交给 electron-builder 下载）。
 */
function resolveElectronDist() {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  const candidates = [
    process.env.DSH_PET_ELECTRON_DIST,
    process.env.DSH_PET_ELECTRON_PATH ? dirname(process.env.DSH_PET_ELECTRON_PATH) : undefined,
    join(dshHome, 'electron'),
  ].filter((value) => Boolean(value));
  for (const dir of candidates) {
    if (existsSync(join(dir, ELECTRON_REL))) return dir;
  }
  if (process.env.DSH_PET_ALLOW_ELECTRON_DOWNLOAD === '1') {
    console.warn('[dist] 本机没有 Electron 解压目录，交给 electron-builder 下载（CI 模式）。');
    return undefined;
  }
  console.error(
    '[dist] 找不到本机 Electron 解压目录。先跑 `npm run ensure:electron`，' +
      '或设置 DSH_PET_ELECTRON_DIST 指向解压目录。',
  );
  process.exit(1);
}

/** 支持出包的平台：electron-builder 旗标、解包目录名，以及打包后需要补可执行位的入口。 */
const PLATFORMS = {
  win32: { flag: '--win', unpacked: 'win-unpacked', executables: [] },
  // extraFiles 拷进来的启动脚本、桌面启动器与 Electron 二进制都要保证可执行，否则用户解压后跑不起来。
  linux: {
    flag: '--linux',
    unpacked: 'linux-unpacked',
    executables: ['dsh-pet', 'dsh-pet.sh', 'dsh-pet.desktop'],
  },
  // electron-builder 的 dir 目标在 Apple Silicon 上落在 mac-arm64/，Intel 上落在 mac/。
  darwin: {
    flag: '--mac',
    unpacked: process.arch === 'x64' ? 'mac' : `mac-${process.arch}`,
    executables: [],
  },
};

const platform = process.argv[2] ?? process.platform;
const spec = PLATFORMS[platform];
if (!spec) {
  console.error(`[dist] 不支持的平台：${platform}（可选 ${Object.keys(PLATFORMS).join(' / ')}，缺省为当前平台）`);
  process.exit(2);
}
const target = 'dir';

/**
 * 源图标只有 256×256，electron-builder 做 icns 要求至少 512。
 * 放大后交给 iconutil，避免打包卡在图标尺寸上。
 *
 * @param {string} projectRoot 包根目录。
 * @returns 生成的 .icns 绝对路径。
 */
function buildMacIcon(projectRoot) {
  const src = join(projectRoot, 'assets', 'logo.png');
  const iconset = join(projectRoot, 'dist-app', '.icon.iconset');
  const icns = join(projectRoot, 'dist-app', 'dsh-pet.icns');
  const named = {
    16: ['icon_16x16.png'],
    32: ['icon_16x16@2x.png', 'icon_32x32.png'],
    64: ['icon_32x32@2x.png'],
    128: ['icon_128x128.png'],
    256: ['icon_128x128@2x.png', 'icon_256x256.png'],
    512: ['icon_256x256@2x.png', 'icon_512x512.png'],
    1024: ['icon_512x512@2x.png'],
  };
  rmSync(iconset, { recursive: true, force: true });
  mkdirSync(iconset, { recursive: true });
  for (const [size, names] of Object.entries(named)) {
    for (const name of names) {
      execFileSync('sips', ['-z', size, size, src, '--out', join(iconset, name)], { stdio: 'inherit' });
    }
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', icns], { stdio: 'inherit' });
  rmSync(iconset, { recursive: true, force: true });
  return icns;
}

const electronDist = resolveElectronDist();
const macIcon = platform === 'darwin' ? buildMacIcon(root) : undefined;
/** mirror 默认 npmmirror：本机 github.com 不通；CI 上可用环境变量覆盖成官方源 */
const env = {
  ...process.env,
  ELECTRON_BUILDER_BINARIES_MIRROR:
    process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/',
  ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/',
  // 不自动发现代码签名身份：本机没有证书，跳过签名探测，免得打包末尾才失败
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
};
// 有本地解压目录时才禁止 Electron 下载；CI 的回退路径反过来必须允许下载
if (electronDist) {
  env.DSH_PET_ELECTRON_DIST = electronDist;
  env.ELECTRON_SKIP_BINARY_DOWNLOAD = '1';
} else {
  delete env.DSH_PET_ELECTRON_DIST;
  delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;
}

console.log(`[dist] electron dist: ${electronDist ?? '(无 → 由 electron-builder 下载)'}`);
console.log(`[dist] platform:      ${platform}`);
console.log(`[dist] target:        ${target}`);
console.log(`[dist] 输出目录:      dist-app/${spec.unpacked}`);
// 直接调用 electron-builder 的 CLI 文件而不经 `pnpm exec`：安装路径可能含单引号，
// 走 shell 传参会被切碎；node 直接 spawn 没有这层转义问题。
const cli = join(root, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js');
const args = [cli, spec.flag, target];
if (electronDist) args.push(`--config.electronDist=${electronDist}`);
if (macIcon) args.push(`--config.mac.icon=${macIcon}`);
const child = spawn(process.execPath, args, {
  cwd: root,
  env,
  stdio: 'inherit',
});
child.on('exit', (code) => {
  // 打包成功后再补权限位：extraFiles 与解包目录的权限不受我们控制，npm 侧也保证不了。
  if (code === 0) {
    for (const name of spec.executables) {
      const file = join(root, 'dist-app', spec.unpacked, name);
      try {
        chmodSync(file, 0o755);
      } catch (error) {
        console.error(`[dist] 无法给 ${file} 补可执行位：${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
      }
    }
  }
  process.exit(code ?? 0);
});
