/**
 * 无动画 npm 包的打包辅助：按现有 files 清单生成临时发布目录，只剔除动画目录。
 * @module dsh-pet/scripts/package-no-anim
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 无动画包使用的 npm 标签。 */
export const NO_ANIM_TAG = 'no-anim';

/** 不进无动画包的动画资源目录。 */
export const NO_ANIM_EXCLUDES = ['assets/webm'];

/**
 * 无动画发布版本号：默认不带数字，同版本已占用时才追加序号。
 *
 * @param {string} baseVersion - 主包版本号。
 * @param {number} [revision] - 可选序号。
 * @returns {string} `<base>-no-anim` 或 `<base>-no-anim.<序号>`。
 */
export function noAnimVersion(baseVersion, revision) {
  return revision === undefined ? `${baseVersion}-no-anim` : `${baseVersion}-no-anim.${revision}`;
}

/**
 * 选尚未发布的无动画版本：默认不带序号，被占用时顺延 `.1`、`.2`。
 *
 * @param {string} baseVersion - 主包版本号。
 * @param {(version: string) => boolean} isTaken - 该版本是否已发布。
 * @returns {string} 可发布的无动画版本号。
 */
export function pickNoAnimVersion(baseVersion, isTaken) {
  const plain = noAnimVersion(baseVersion);
  if (!isTaken(plain)) return plain;
  for (let revision = 1; ; revision += 1) {
    const candidate = noAnimVersion(baseVersion, revision);
    if (!isTaken(candidate)) return candidate;
  }
}

/**
 * 从完整发布清单中剔除动画目录，其余条目原样保留。
 *
 * @param {readonly string[]} files - `package.json` 的 `files` 清单。
 * @returns {string[]} 无动画包的 `files` 清单。
 */
export function noAnimFiles(files) {
  return files.filter((entry) => !NO_ANIM_EXCLUDES.includes(entry));
}

/**
 * 生成无动画包的临时发布目录：复制清单内文件，写入对应版本与裁剪后的清单。
 *
 * @param {{ root: string; stageDir: string; version: string }} options - 源码根目录、临时目录与新版本号。
 * @returns {void}
 */
export function stageNoAnimPackage({ root, stageDir, version }) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (!Array.isArray(pkg.files) || !NO_ANIM_EXCLUDES.every((entry) => pkg.files.includes(entry))) {
    throw new Error('package.json 的 files 缺少动画目录，先跑 npm run build');
  }
  const files = noAnimFiles(pkg.files);
  mkdirSync(stageDir, { recursive: true });
  for (const entry of files) cpSync(join(root, entry), join(stageDir, entry), { recursive: true });
  for (const name of ['README.md', 'LICENSE']) {
    if (existsSync(join(root, name))) cpSync(join(root, name), join(stageDir, name));
  }
  const next = { ...pkg, version, files };
  writeFileSync(join(stageDir, 'package.json'), JSON.stringify(next, null, 2) + '\n', 'utf8');
}
