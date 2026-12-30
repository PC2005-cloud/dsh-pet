/**
 * 缺失动画素材下载：从同包完整版本的 npm 整包里取出缺失的 webm，写入用户动画目录。
 *
 * 完整性以包内默认配置的动画名为准，用户目录与包内目录都算已存在；已有同名文件不覆盖。
 * 同一时刻只跑一个任务，不因单个请求断开取消；响应形状由路由层决定。
 * @module dsh-pet/src/host/animation-download
 */
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { x as extractTar } from 'tar';
import { ANIMATION_EXT } from '../shared/constants.ts';
import { readDefaultConfig } from './config.ts';
import type { ConfigPaths } from './config.ts';
import type { LoggerLike } from './log-file.ts';

/** 单次整包下载的最长时间（ms），与 Electron 下载同一量级。 */
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

/** npm 整包里动画目录的路径前缀。 */
const ARCHIVE_ANIMATION_PREFIX = 'package/assets/webm/';

/** 系统临时目录下的下载子目录前缀。 */
const TEMP_DIR_PREFIX = 'dsh-pet-anim-';

/** 缺失动画下载的结果；`written` 是本次新增写入的文件数。 */
export type AnimationDownloadOutcome =
  | { readonly ok: true; readonly status: 'already-complete' | 'downloaded'; readonly written: number }
  | {
      readonly ok: false;
      readonly reason: 'download-failed' | 'install-failed' | 'generate-error';
      readonly message: string;
    };

/** 创建缺失动画下载服务所需的依赖。 */
export interface AnimationDownloadDeps {
  readonly configPaths: ConfigPaths;
  readonly packageRoot: string;
  readonly userRootFor: (ext: string) => string;
  readonly assetRootFor: (ext: string) => string;
  readonly log: LoggerLike;
  /** 测试注入；缺省用全局 fetch。 */
  readonly fetchImpl?: typeof fetch;
  /** 单次下载超时（ms）；缺省 10 分钟。 */
  readonly timeoutMs?: number;
}

/** 缺失动画下载服务。 */
export interface AnimationDownload {
  /** 检查并补齐缺失动画；并发调用共享同一次执行。 */
  download(): Promise<AnimationDownloadOutcome>;
}

/**
 * 取出 animations 配置里引用的全部动画名，去重并保持出现顺序。
 *
 * @param animations - 默认配置里的 animations 段。
 * @returns 动画名列表；无法识别的结构会被忽略。
 */
export function collectAnimationNames(animations: unknown): string[] {
  const names = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string') names.add(item);
        else visit(item);
      }
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (typeof record.name === 'string') names.add(record.name);
    for (const item of Object.values(record)) visit(item);
  };
  visit(animations);
  return [...names];
}

/**
 * 去掉无动画发布版本后缀，得到要下载的完整包版本。
 *
 * @param version - 当前安装包的版本号。
 * @returns 完整包版本号；不是无动画版本时原样返回。
 */
export function fullPackageVersion(version: string): string {
  return version.replace(/-no-anim(?:\.\d+)?$/, '');
}

/** 读取本包的名字与版本；缺字段视为安装损坏。 */
function readOwnPackage(packageRoot: string): { name: string; version: string } {
  const raw = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
    name?: unknown;
    version?: unknown;
  };
  if (typeof raw.name !== 'string' || raw.name === '' || typeof raw.version !== 'string' || raw.version === '') {
    throw new Error('package.json missing name or version');
  }
  return { name: raw.name, version: raw.version };
}

/** npm registry 上对应版本的整包 tarball 地址。 */
function tarballUrl(packageName: string, version: string): string {
  const baseName = packageName.slice(packageName.lastIndexOf('/') + 1);
  return `https://registry.npmjs.org/${packageName}/-/${baseName}-${version}.tgz`;
}

/** 把完整包下载到临时文件；调用方负责清理返回的目录。 */
async function fetchToTemp(
  deps: AnimationDownloadDeps,
  url: string,
  archiveName: string,
): Promise<{ tempDir: string; archivePath: string }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const tempDir = mkdtempSync(join(tmpdir(), TEMP_DIR_PREFIX));
  try {
    const archivePath = join(tempDir, archiveName);
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(deps.timeoutMs ?? DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (response.body === null) throw new Error('empty response body');
    // TS 的 DOM 与 node:stream/web 类型声明不兼容；运行时这个 body 就是 Node 的 ReadableStream。
    const body = response.body as unknown as NodeReadableStream<Uint8Array>;
    await new Promise<void>((resolve, reject) => {
      pipeline(body, createWriteStream(archivePath), (error) => (error ? reject(error) : resolve()));
    });
    return { tempDir, archivePath };
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true });
    throw error;
  }
}

/** 只解出缺失的动画文件，路径与 tar 库自身的越界防护一起拦住非目标条目。 */
async function extractMissing(archivePath: string, missing: readonly string[], targetDir: string): Promise<void> {
  const wanted = new Set(missing.map((name) => name + ANIMATION_EXT));
  await extractTar({
    file: archivePath,
    cwd: targetDir,
    strip: 3,
    keep: true,
    filter: (entryPath) =>
      entryPath.startsWith(ARCHIVE_ANIMATION_PREFIX) && wanted.has(entryPath.slice(ARCHIVE_ANIMATION_PREFIX.length)),
  });
}

/** 完整性检查结论：就绪时给出待补目录与缺失名字，否则直接给出结果。 */
type MissingCheck =
  | { readonly ready: true; readonly targetDir: string; readonly missing: string[] }
  | { readonly ready: false; readonly outcome: AnimationDownloadOutcome };

/** 查默认配置里的动画是否在用户目录或包内目录已齐全。 */
function findMissing(deps: AnimationDownloadDeps): MissingCheck {
  let names: string[];
  try {
    names = collectAnimationNames(readDefaultConfig(deps.configPaths).animations);
  } catch (error) {
    deps.log.warn?.(`[dsh-pet] 动画清单读取失败：${error instanceof Error ? error.message : String(error)}`);
    return { ready: false, outcome: { ok: false, reason: 'generate-error', message: '读取动画配置失败' } };
  }
  if (names.length === 0) {
    deps.log.warn?.('[dsh-pet] 动画清单为空');
    return { ready: false, outcome: { ok: false, reason: 'generate-error', message: '读取动画配置失败' } };
  }

  const targetDir = deps.userRootFor(ANIMATION_EXT);
  const bundledDir = deps.assetRootFor(ANIMATION_EXT);
  const missing = names.filter((name) => {
    const file = name + ANIMATION_EXT;
    return !existsSync(join(targetDir, file)) && !existsSync(join(bundledDir, file));
  });
  if (missing.length === 0) {
    deps.log.info?.(`[dsh-pet] 动画素材已完整（${names.length} 个），跳过下载`);
    return { ready: false, outcome: { ok: true, status: 'already-complete', written: 0 } };
  }
  return { ready: true, targetDir, missing };
}

/** 取本包名与完整包版本；读取或字段不合法时记日志并返回 undefined。 */
function readSource(deps: AnimationDownloadDeps): { name: string; version: string } | undefined {
  try {
    const pkg = readOwnPackage(deps.packageRoot);
    const version = fullPackageVersion(pkg.version);
    if (version === '') throw new Error('empty package version');
    return { name: pkg.name, version };
  } catch (error) {
    deps.log.warn?.(`[dsh-pet] 本包版本读取失败：${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/** 下载整包到临时文件；失败只记日志，返回 undefined。 */
async function downloadToTemp(
  deps: AnimationDownloadDeps,
  url: string,
  archiveName: string,
): Promise<{ tempDir: string; archivePath: string } | undefined> {
  try {
    return await fetchToTemp(deps, url, archiveName);
  } catch (error) {
    deps.log.warn?.(`[dsh-pet] 动画包下载失败：${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/** 解出缺失文件并确认补齐；失败只记日志，返回 false。 */
async function installFromArchive(
  deps: AnimationDownloadDeps,
  archivePath: string,
  missing: readonly string[],
  targetDir: string,
): Promise<boolean> {
  try {
    mkdirSync(targetDir, { recursive: true });
    await extractMissing(archivePath, missing, targetDir);
    const stillMissing = missing.filter((name) => !existsSync(join(targetDir, name + ANIMATION_EXT)));
    if (stillMissing.length > 0) throw new Error(`${stillMissing.length} animations still missing`);
    return true;
  } catch (error) {
    deps.log.warn?.(`[dsh-pet] 动画素材写入失败：${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

/** 执行一次完整性检查与补齐；所有已知失败都转成结果，不向路由层抛错。 */
async function runOnce(deps: AnimationDownloadDeps): Promise<AnimationDownloadOutcome> {
  const check = findMissing(deps);
  if (!check.ready) return check.outcome;

  const source = readSource(deps);
  if (source === undefined) {
    return { ok: false, reason: 'generate-error', message: '读取动画配置失败' };
  }

  const archiveName = `${source.name.slice(source.name.lastIndexOf('/') + 1)}-${source.version}.tgz`;
  deps.log.info?.(`[dsh-pet] 动画素材缺失 ${check.missing.length} 个，下载 ${source.name}@${source.version}`);
  const downloaded = await downloadToTemp(deps, tarballUrl(source.name, source.version), archiveName);
  if (downloaded === undefined) {
    return { ok: false, reason: 'download-failed', message: '动画包下载失败' };
  }
  try {
    const installed = await installFromArchive(deps, downloaded.archivePath, check.missing, check.targetDir);
    if (!installed) return { ok: false, reason: 'install-failed', message: '动画素材写入失败' };
    deps.log.info?.(`[dsh-pet] 动画素材已补齐（写入 ${check.missing.length} 个）`);
    return { ok: true, status: 'downloaded', written: check.missing.length };
  } finally {
    rmSync(downloaded.tempDir, { recursive: true, force: true });
  }
}

/**
 * 创建缺失动画下载服务。
 *
 * @param deps - 配置、目录、日志与可注入的网络选项。
 * @returns 提供单飞 `download()` 的服务实例。
 */
export function createAnimationDownload(deps: AnimationDownloadDeps): AnimationDownload {
  let inFlight: Promise<AnimationDownloadOutcome> | undefined;
  return {
    download() {
      if (inFlight === undefined) {
        inFlight = runOnce(deps).finally(() => {
          inFlight = undefined;
        });
      }
      return inFlight;
    },
  };
}
