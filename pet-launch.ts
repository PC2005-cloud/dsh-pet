/**
 * 「跑过去打开应用」——宿主半侧的走位与启动模块：三条工具（pet_walk / pet_launch / pet_open），
 * 外加宠物聊天里的「打开 X」意图接管。
 *
 * 关键事实（与 0.4.11 的 helper 对齐，别照抄设计文档的"DIP 直传"）：
 * helper 的 `sprite.moveToCenter(rx, ry, mode, duration)` 吃的是**归一化坐标**（0~1，
 * 分母是桌面工作区并集的外接矩形 hull，见 runtime/electron-helper/desktop-geometry.js），
 * 不是 DIP。所以 `position` 叶子里的 x/y 必须是比例；宿主侧拿到 DIP 后先换算成比例再写叶子。
 *
 * 坐标空间：DSH Desktop 的宿主进程里**拿不到** Electron 的 `screen`（实测
 * `process.versions.electron` 缺省），helper 的 VIEW 又是它自己的桌面空间（本机 1920×1080）。
 * 因此宿主用 `LAUNCH_DESKTOP_HULL`（默认 1920×1080，白名单可用 `desktop.width/height` 校正）
 * 把 DIP 换成比例，并把 `geometry` 如实写进返回值——不假装精确。
 * 想完全不受分辨率影响就用 `zone: {rx, ry}` 或 `pet_walk({unit:"ratio"})`。
 *
 * §5.1 硬性规则：坐标每次调用现解析，绝不落盘缓存绝对坐标。这里唯一的落盘是白名单
 * （别名 → 快捷方式路径）与可选的 `zone`（固定站位，比例或 DIP 两种写法），与图标位置无关。
 *
 * 全部外部能力都经 `PetRouteDeps` 显式传入：模块内不建单例、不读全局、不碰时钟以外的宿主状态。
 *
 * @module dsh-pet/src/host/plugin/pet-launch
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { findPetInstance, flattenPetList, isValidPetId, readAllConfig } from '../config.ts';
import type { PlaybackRecord } from '../playback.ts';
import type { PoseFacing } from '../pose.ts';
import type { PollStateStore } from '../state.ts';
import type { PetRouteDeps } from '../routes/types.ts';

/* ────────────────────────────── 类型 ────────────────────────────── */

/** 归一化坐标（0~1，helper 的口径）。 */
export interface NormalizedPoint {
  rx: number;
  ry: number;
}

/** DIP 坐标（桌面空间像素）。 */
export interface DipPoint {
  x: number;
  y: number;
}

/** 宿主眼里的桌面空间：一个以 (x,y) 为左上角的矩形（当前恒为 0,0）。 */
export interface DesktopHull {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 桌面空间尺寸的来源：白名单写了 `desktop` 就是 config，否则是名义值。 */
export type GeometrySource = 'config' | 'nominal-1920x1080';

/** 一次调用内复用的桌面几何（比例 ↔ DIP 换算的分母）。 */
export interface DesktopGeometry {
  hull: DesktopHull;
  source: GeometrySource;
}

/** 固定站位的来源：白名单比例 / 白名单 DIP / 默认点。 */
export type ZoneSource = 'whitelist-ratio' | 'whitelist-dip' | 'default-zone';

/** 解析出来的固定站位（`dip` 只有非比例写法才给，比例写法没有 DIP 可言）。 */
export interface IconZone {
  rx: number;
  ry: number;
  source: ZoneSource;
  dip?: DipPoint;
}

/** 「跑过去」的手感参数（白名单顶层可调，每次调用现读）。 */
export interface RunTuning {
  /** 基础时长（ms）。 */
  base: number;
  /** 每像素再加多少 ms。 */
  perPx: number;
  /** 单段上限（ms）。 */
  max: number;
  /** 已在站位时先侧移多少 DIP。 */
  detourSide: number;
}

/** 统一的失败返回：`{ok:false, code, message}`，上下文（file / app / path …）一并带出。 */
export interface PetLaunchFailure {
  ok: false;
  code: string;
  message: string;
  /** 出错涉及的文件（白名单 / 快捷方式），方便用户定位。 */
  file?: string;
  [key: string]: unknown;
}

/**
 * 白名单的成品形态。
 *
 * 文件里的字段都是用户手改的 JSON，除了明确收窄过的几个（apps / confirmFirstTime / 两个动画名 /
 * returnHome），其余原样透传，由调用方用 `pwlNum` 兜底——不在这一层猜用户的单位。
 */
export interface LaunchWhitelistOk {
  ok: true;
  /** 白名单文件绝对路径（报错与日志都用它）。 */
  file: string;
  /** 别名 → .lnk / .exe 绝对路径（已 trim、已丢掉非字符串项）。 */
  apps: Record<string, string>;
  /** 首次启动是否要先确认一次。 */
  confirmFirstTime: boolean;
  /** 固定站位（比例或 DIP 两种写法）。 */
  zone: Record<string, unknown> | undefined;
  /** 桌面空间校正（`{width, height}`）。 */
  desktop: Record<string, unknown> | undefined;
  /** 庆祝动画名（用户点名）。 */
  celebrateAnim: string | undefined;
  /** 奔跑动画名（用户点名）。 */
  runAnim: string | undefined;
  runBaseMs: unknown;
  runPerPx: unknown;
  runMaxMs: unknown;
  detourSide: unknown;
  /** 动作完成后是否跑回默认位置。 */
  returnHome: boolean | undefined;
  /** 覆盖默认的桌面目录（`%USERPROFILE%\Desktop` + `%PUBLIC%\Desktop`）；字符串数组，原样透传。 */
  desktopDirs: unknown;
  /** 站位相对图标区的 X 偏移（DIP）；不写默认 110。她个子高，调到 500 左右能站到图标列右边。 */
  standOffsetX: unknown;
  /** 站位相对图标区的 Y 偏移（DIP）；不写默认 0。 */
  standOffsetY: unknown;
  /** 关程序时是否连"同名子进程"一起关（默认 false，只关自己起的那个 pid）。 */
  closeByName: boolean | undefined;
}

/** 白名单读取失败：一定带 `file`（用户据此定位是哪个文件坏了）。 */
export interface WhitelistFailure {
  ok: false;
  code: string;
  message: string;
  file: string;
}

/** `readLaunchWhitelist` 的结果。 */
export type LaunchWhitelist = LaunchWhitelistOk | WhitelistFailure;

/** .lnk 解析成功的结果（只有本地目标这一种）。 */
export interface ShortcutOk {
  ok: true;
  /** 快捷方式指向的可执行文件（已展开环境变量）。 */
  target: string;
  /** 参数数组（直接给 spawn，不经过 shell）。 */
  args: string[];
  /** 工作目录（可能是空串）。 */
  workingDir: string;
}

/** `readWindowsShortcut` 的结果。 */
export type Shortcut = ShortcutOk | PetLaunchFailure;

/** 白名单别名落定后的可执行目标。 */
export interface LaunchTargetOk {
  ok: true;
  /** 白名单里写的那个路径（.lnk 或 .exe，回报给用户看）。 */
  path: string;
  /** 真正要启动的 .exe。 */
  target: string;
  args: string[];
  cwd: string;
}

/** `resolveLaunchTarget` 的结果。 */
export type LaunchTarget = LaunchTargetOk | PetLaunchFailure;

/** 子进程起没起得来。 */
export interface SpawnedOk {
  ok: true;
  /** 进程号；拿不到时为 null（不假装知道）。 */
  pid: number | null;
}

/** `spawnDetached` 的结果。 */
export type Spawned = SpawnedOk | PetLaunchFailure;

/** 一条启动历史（只用于 confirmFirstTime 的一次性确认，不是坐标缓存）。 */
export interface LaunchHistoryRecord {
  app?: string;
  path?: string;
  target?: string;
  pid?: number | null;
  ts?: number;
  via?: string;
}

/** 过去的方式：run = 播奔跑动画 + 平滑移动，walk = 纯直线滑行。 */
export type TravelMode = 'run' | 'walk';

/** 一段滑翔的执行结果（段数 / 每段时长 / 总时长）。 */
export interface GlidePlan {
  segments: number;
  segMs: number;
  totalMs: number;
}

/** 回报给调用方的滑翔摘要。 */
export interface GlideReport {
  /** 航程（DIP，四舍五入）。 */
  distance: number;
  /** 用的奔跑动画名（walk 时为 null）。 */
  anim: string | null;
  segments: number;
  segMs: number;
  totalMs: number;
}

/** `openApp` 的入参：工具入参原样透传（用户可能把数字写成字符串，统一由 `pwlNum` 收窄）。 */
export interface OpenAppInput {
  app: string;
  petId?: unknown;
  standOffsetX?: unknown;
  standOffsetY?: unknown;
  durationMs?: unknown;
  travel?: unknown;
  dryRun?: unknown;
  confirm?: unknown;
  /** 谁触发的：工具 or 宠物聊天（决定播庆祝动画还是待机动画、以及是否回默认位置）。 */
  via?: 'tool' | 'chat';
  /** 单次调用覆盖白名单的 `returnHome`（聊天触发的入口不用）。 */
  returnHome?: boolean;
}

/** `openApp` / `pet_open` 的成功返回体：字段随走位方式变化，失败时是统一失败体。 */
export interface OpenAppSuccess {
  ok: true;
  app: string;
  path: string;
  target: string;
  pid?: number | null;
  dryRun?: boolean;
  petId: string;
  durationMs: number;
  elapsedMs: number;
  /** 坐标来源：固定站位（这条链路只有 zone 一种）。 */
  coordinateSource: 'zone';
  zoneSource: ZoneSource;
  geometry: GeometrySource;
  travel: TravelMode;
  glide?: GlideReport;
  normalized: NormalizedPoint;
  dip: DipPoint;
  from: DipPoint | null;
  detour?: boolean;
  returned?: { mode: 'instant'; rx: number; ry: number };
}

/** `openApp` 的结果。 */
export type OpenAppResult = OpenAppSuccess | PetLaunchFailure;

/** 聊天里认出来的一次「打开 X」。 */
export interface LaunchIntent {
  app: string;
  travel: TravelMode;
}

/**
 * 聊天前置这一句要做什么（认出来之后的执行计划）。
 *
 * `reply` = 只说话（可能带一个情绪动画）；`open` = 说话 + 跑过去打开，
 * 可选 `learn`（她刚在桌面上找到、要顺手记进白名单）。
 */
export type ChatPlan =
  | {
      kind: 'reply';
      text: string;
      /** 顺带放一个"委屈"动画（没找到 / 打开失败时用）。 */
      mood?: 'sad';
      /** 需要清掉"等她点头"的状态。 */
      clearPending?: boolean;
    }
  | {
      kind: 'open';
      app: string;
      travel: TravelMode;
      reply: string;
      /** 这一条从桌面找到的：打开前先记进白名单。 */
      learn?: { alias: string; path: string };
    }
  | {
      kind: 'close';
      app: string;
      reply: string;
    }
  | {
      kind: 'focus';
      action: 'start' | 'stop' | 'status';
      /** 开始专注时的分钟数（5~120）。 */
      minutes?: number;
    };

/**
 * 一次工具调用的运行时信息。
 *
 * DSH 的 `tools` 服务没有静态类型，这里只声明本模块用到的那一面：取消信号。
 */
export interface PetToolExec {
  readonly signal?: AbortSignal;
}

/**
 * 工具描述对象（DSH tools 服务无静态类型）。
 *
 * 字段名与 `tools.register` 的消费面一致：`parameters` 是 JSON Schema 原文，
 * `output.schema` 是返回体的 JSON Schema，`output.render` 把结果渲染成给模型看的文本项。
 * 这里只钉住 shape，不深究 schema 的具体类型——它是透传给模型的 JSON。
 */
export interface PetToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: Record<string, unknown>;
  execute: (args: Record<string, unknown> | undefined, exec?: PetToolExec) => Promise<unknown>;
}

/** DSH `tools` 服务的最小面：只有 register。 */
export interface ToolService {
  register(definition: PetToolDefinition): unknown;
}

/** `ctx.inject(['tools'], …)` 回调拿到的子上下文：只用到 get 与 effect。 */
export interface ToolInjectContext {
  get(name: string): ToolService | undefined;
  effect(fn: () => unknown, label?: string): void;
}

/**
 * 插件 ctx 里本模块真正用到的那一面：只有注入。
 *
 * `PetRouteDeps.ctx` 是路由层的最小结构（logger / llm），不含 Cordis 的 inject/effect；
 * 与其 `as any`，不如把用到的能力显式声明出来——调用点仍然有类型，读代码也不用猜。
 */
export interface ToolHostContext {
  inject(services: string[], callback: (toolContext: ToolInjectContext) => void): unknown;
}

/* ────────────────────────────── 常量 ────────────────────────────── */

const LAUNCH_WHITELIST_FILE = 'launch-whitelist.json';
const LAUNCH_HISTORY_FILE = 'launch-history.json';
/** 走完到启动之间的静置（ms）：给渲染端落地 + 收尾留余量。 */
const LAUNCH_SETTLE_MS = 350;
/** 推算不出距离时的默认走路时长（ms）。 */
const LAUNCH_DEFAULT_WALK_MS = 1500;
/** 走路时长夹取范围（ms）。 */
const LAUNCH_MIN_WALK_MS = 700;
const LAUNCH_MAX_WALK_MS = 8000;
/** 走路速度（DIP/ms）：由距离反推时长用，850 DIP/s 看着像"跑"。 */
const LAUNCH_WALK_SPEED = 0.85;
/** 叫醒之后到写走位之间的静置（ms）：避免 sleep 与 position 落在同一批里，被醒来动作打断。 */
const LAUNCH_WAKE_SETTLE_MS = 160;
/** 兜底走位：她已经在站位上（距离小于这个 DIP）时，先侧移再走回去，保证看得见移动。 */
const LAUNCH_DETOUR_MIN_DIP = 60;
/**
 * 兜底侧移的侧移距离（DIP）。
 *
 * 她已经站在站位上时，先跑开这么远、再跑回来——太小（原来 140）就只是"抖一下"，
 * 用户会认为"根本没跑"；420 是 1920 宽屏幕上、从左边缘（x≈150）往右跑仍留在屏内的合适幅度。
 */
const LAUNCH_DETOUR_SIDE_DIP = 420;
/** 兜底侧移的时长（ms）：仅 walk 模式用；run 模式按距离现算。 */
const LAUNCH_DETOUR_MS = 600;
/**
 * 「飞过去」= 滑翔：把 `position` 用 spring（阻尼弹簧跟随）送过去，而不是抛掷。
 *
 * 为什么不用 throw：她 462px 的体型（×1.5 ≈ 693px 高）在 1080 高的屏幕上几乎没有垂直行程，
 * 抛掷的垂直分量一出手就被地板/边界夹平，实测从屏幕中右起飞也会变成「贴地发射 + 摩擦滑停」，
 * 看起来就是「先往下飞、不是直线」。spring 是纯位置驱动，不受地板夹取，观感是平滑加速再减速地飘过去。
 */
/** 滑翔收敛时间估算：基础值 + 每像素增量（ms），再夹取。放慢是为了让奔跑动画看得清。 */
const LAUNCH_GLIDE_BASE_MS = 900;
const LAUNCH_GLIDE_PER_PX = 1.3;
const LAUNCH_GLIDE_MIN_MS = 1400;
const LAUNCH_GLIDE_MAX_MS = 3400;
/** 滑翔拆成几段：段数越多越顺，但每次写叶子都要等一拍，6 段在 1～1.6s 里够用。 */
const LAUNCH_GLIDE_SEGMENTS = 6;
/** 庆祝动画大约播多久（ms）：播完再回默认位置，观感才顺。 */
const LAUNCH_CELEBRATE_MS = 1100;
/**
 * 「跑过去」默认用的奔跑动画名。
 *
 * 来自内置 `animations.baifan`：["开心小跑", "侧身急躁跑", …]。选「侧身急躁跑」是因为它本身就是
 * "急着赶过去"的动作，和"跑过去开应用"这条链路更贴；想换就在白名单写 `runAnim`。
 *
 * 关键点：这些名字**不在** `animations.moves.actions` 里，所以写 `anim` 叶子只会原地播
 * （`playOnce`），不会触发 `tryMove` 抢走窗口位置——位移仍由我们写 `position` 控制，
 * 两者叠加就是"边跑边移动"。
 */
const LAUNCH_RUN_ANIM = '侧身急躁跑';
/** 起点未知（刚重载 / 还没上报过实况）时，按这个距离估时长。 */
const LAUNCH_UNKNOWN_DISTANCE_DIP = 900;
/** 实况位置的有效期（ms）：超过就认为过期（她可能已经被挪走 / 显示器变了）。 */
const LAUNCH_POSE_MAX_AGE_MS = 15000;
/** 判定"到点了"的容差（DIP）：渲染端位置回报有 400ms 节流，太严会白等。 */
const LAUNCH_ARRIVE_TOLERANCE_DIP = 30;
/** 等"真的到点"的上限（ms）。 */
const LAUNCH_ARRIVE_TIMEOUT_MS = 1200;
/** 固定站位默认值：相对桌面空间左上角（DIP）。图标列从左上角起，取 x 略右、y 稍下，避免整只压在图标上。 */
const LAUNCH_ZONE_DEFAULT_DIP: DipPoint = { x: 40, y: 230 };
/** 没有 zone 配置时的兜底比例（0~1）。 */
const LAUNCH_ZONE_DEFAULT_RATIO: NormalizedPoint = { rx: 0.08, ry: 0.21 };
/** 桌面空间的默认尺寸：与 helper 自报的 VIEW 对齐（本机 1920×1080）。 */
const LAUNCH_DESKTOP_HULL = { width: 1920, height: 1080 };
/** 快捷方式里允许解析出的目标扩展名：只认可执行文件，别把脚本拖进来。 */
const LAUNCH_TARGET_EXTENSIONS = ['.exe'];

/* ────────────────────────────── 纯函数 ────────────────────────────── */

/** 有限的数字：字符串数字也收（模型偶尔会把 300 写成 "300"），NaN/Infinity/空串不收。 */
function pwlNum(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** 归一化坐标夹取：越界夹到 [0,1]，与 helper 的语义一致（它自己也会再夹一次到工作区并集）。 */
function pwlClamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 统一失败返回：{ok:false, code, message}。 */
function pwlFail(code: string, message: string, extra?: Record<string, unknown>): PetLaunchFailure {
  return {
    ok: false,
    code,
    message,
    ...(extra ?? {}),
  };
}

/**
 * 展开 Windows 风格的环境变量（`%LOCALAPPDATA%\...`）：快捷方式可能存变量而不是绝对路径。
 * 只认 process.env 里存在的名字，展开不了就原样留着（后续会以 PATH_MISSING 报出来）。
 */
function pwlExpandEnv(text: string): string {
  if (text.indexOf('%') < 0) return text;
  return text.replace(/%([^%\\/]+)%/g, (whole: string, name: string) => {
    const hit = process.env[name];
    return typeof hit === 'string' && hit !== '' ? hit : whole;
  });
}

/** 读 null 结尾的 ANSI / UTF-16LE 字符串（.lnk 里两种都有）。 */
function pwlReadCString(buf: Buffer, start: number, wide: boolean): string {
  if (wide) {
    let end = start;
    while (end + 1 < buf.length && buf.readUInt16LE(end) !== 0) end += 2;
    return buf.subarray(start, end).toString('utf16le');
  }
  let end = start;
  while (end < buf.length && buf[end] !== 0) end += 1;
  return buf.subarray(start, end).toString('latin1');
}

/**
 * 解析 .lnk（MS-SHLLINK）里的目标 / 参数 / 工作目录——纯 JS，**不经过 shell**。
 *
 * 只看本地文件这一种（LinkInfo 的 VolumeIDAndLocalBasePath）；网络快捷方式、只有 IDList
 * 没有 LinkInfo 的（少见）一律报错，让用户直接放 .exe 进白名单。
 *
 * @param file - .lnk 绝对路径。
 * @returns `{ok:true, target, args, workingDir}`，或 `{ok:false, code, message}`。
 */
export function readWindowsShortcut(file: string): Shortcut {
  let buf: Buffer;
  try {
    buf = readFileSync(file);
  } catch (e) {
    return pwlFail(
      'PATH_MISSING',
      '读不到快捷方式：' + file + '（' + (e instanceof Error ? e.message : String(e)) + '）',
    );
  }
  if (buf.length < 76 || buf.readUInt32LE(0) !== 76) {
    return pwlFail('SHORTCUT_UNREADABLE', '不是有效的 .lnk（头部长度不对）：' + file);
  }
  const flags = buf.readUInt32LE(20);
  const unicode = (flags & 128) !== 0;
  let off = 76;
  if (flags & 1) {
    if (off + 2 > buf.length) return pwlFail('SHORTCUT_UNREADABLE', 'IDList 越界：' + file);
    off += 2 + buf.readUInt16LE(off);
  }
  let target = '';
  if (flags & 2) {
    const li = off;
    if (li + 28 > buf.length) return pwlFail('SHORTCUT_UNREADABLE', 'LinkInfo 越界：' + file);
    const liSize = buf.readUInt32LE(li);
    const liHeader = buf.readUInt32LE(li + 4);
    const liFlags = buf.readUInt32LE(li + 8);
    const localOff = buf.readUInt32LE(li + 16);
    if (liFlags & 1 && localOff) {
      target = pwlReadCString(buf, li + localOff, false);
      if (liHeader >= 36) {
        const uniOff = buf.readUInt32LE(li + 28);
        if (uniOff) {
          const wide = pwlReadCString(buf, li + uniOff, true);
          if (wide !== '') target = wide;
        }
      }
    }
    off = li + liSize;
  }
  /** StringData 按 LinkFlags 的固定顺序排列：NAME / RELATIVE_PATH / WORKING_DIR / ARGUMENTS / ICON_LOCATION。 */
  const strings: string[] = [];
  for (const bit of [4, 8, 16, 32, 64]) {
    if (!(flags & bit)) continue;
    if (off + 2 > buf.length) break;
    const count = buf.readUInt16LE(off);
    off += 2;
    const bytes = unicode ? count * 2 : count;
    if (off + bytes > buf.length) break;
    strings.push(buf.subarray(off, off + bytes).toString(unicode ? 'utf16le' : 'latin1'));
    off += bytes;
  }
  const bits = [4, 8, 16, 32, 64].filter((bit) => flags & bit);
  const at = (bit: number): string => {
    const i = bits.indexOf(bit);
    return i < 0 ? '' : (strings[i] ?? '');
  };
  if (target === '') {
    return pwlFail(
      'SHORTCUT_UNRESOLVED',
      '快捷方式里没有本地目标路径（网络快捷方式或只有 IDList）：' + file + '；请把 .exe 直接写进白名单',
    );
  }
  return {
    ok: true,
    target: pwlExpandEnv(target),
    args: splitShortcutArgs(at(32)),
    workingDir: pwlExpandEnv(at(16)),
  };
}

/**
 * 最短参数切分：按空白切，双引号内不切，`""` 当转义引号。
 * 不做变量展开/通配/管道——参数是**直接给 spawn 的数组**，不经过任何 shell。
 */
export function splitShortcutArgs(text: unknown): string[] {
  if (typeof text !== 'string' || text.trim() === '') return [];
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let has = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      quoted = !quoted;
      has = true;
      continue;
    }
    if (!quoted && /\s/.test(ch)) {
      if (has || cur !== '') out.push(cur);
      cur = '';
      has = false;
      continue;
    }
    cur += ch;
  }
  if (has || cur !== '') out.push(cur);
  return out;
}

/**
 * 白名单别名 → 可执行目标。执行前把所有校验做完（存在性 / 扩展名 / 快捷方式可解析），
 * 任何一步不过就返回失败，绝不"先跑了再说"。
 *
 * @param aliasPath - 白名单里写的那个路径（.lnk 或 .exe）。
 * @returns 落定的可执行目标，或可直接回给调用方的失败体。
 */
export function resolveLaunchTarget(aliasPath: string): LaunchTarget {
  const ext = win32.extname(aliasPath).toLowerCase();
  if (ext !== '.lnk' && ext !== '.exe') {
    return pwlFail('UNSUPPORTED_EXTENSION', '白名单只允许 .lnk / .exe：' + aliasPath);
  }
  if (!existsSync(aliasPath)) return pwlFail('PATH_MISSING', '白名单路径不存在：' + aliasPath);
  if (ext === '.exe') {
    return {
      ok: true,
      path: aliasPath,
      target: aliasPath,
      args: [],
      cwd: win32.dirname(aliasPath),
    };
  }
  const shortcut = readWindowsShortcut(aliasPath);
  if (!shortcut.ok) return shortcut;
  const targetExt = win32.extname(shortcut.target).toLowerCase();
  if (!LAUNCH_TARGET_EXTENSIONS.includes(targetExt)) {
    return pwlFail('UNSUPPORTED_TARGET', '快捷方式指向的不是 .exe：' + shortcut.target);
  }
  if (!existsSync(shortcut.target)) {
    return pwlFail('PATH_MISSING', '快捷方式的目标不存在：' + shortcut.target);
  }
  return {
    ok: true,
    path: aliasPath,
    target: shortcut.target,
    args: shortcut.args,
    cwd:
      shortcut.workingDir !== '' && existsSync(shortcut.workingDir)
        ? shortcut.workingDir
        : win32.dirname(shortcut.target),
  };
}

/**
 * 起一个脱离父进程的子进程：`shell:false`（不经过 cmd/PowerShell）、参数走数组、
 * stdio 忽略。等 `spawn` / `error` 事件落地再回话，避免把"起了但失败了"报成成功。
 *
 * @param target - 可执行文件绝对路径。
 * @param args - 参数数组（不拼接、不过 shell）。
 * @param cwd - 工作目录；空串 / undefined 时交给系统默认。
 * @returns `{ok:true, pid}` 或 `{ok:false, code, message}`。
 */
export function spawnDetached(
  target: string,
  args: string[],
  cwd: string | undefined,
): Promise<Spawned> {
  return new Promise((resolve) => {
    let settled = false;
    // finish 可能被 setTimeout / spawn / error 三条路径调用，timer 因此先声明后赋值
    // （调用只会在 setTimeout 之后发生，clearTimeout(undefined) 本身也是空操作）。
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: Spawned): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child: ChildProcess;
    try {
      child = spawn(target, Array.isArray(args) ? args : [], {
        detached: true,
        stdio: 'ignore',
        shell: false,
        windowsHide: false,
        ...(cwd !== undefined && cwd !== '' ? { cwd } : {}),
      });
    } catch (e) {
      resolve(pwlFail('SPAWN_FAILED', e instanceof Error ? e.message : String(e)));
      return;
    }
    timer = setTimeout(() => finish({ ok: true, pid: child.pid ?? null }), 1500);
    child.once('error', (e) =>
      finish(pwlFail('SPAWN_FAILED', e instanceof Error ? e.message : String(e))),
    );
    child.once('spawn', () => {
      child.unref();
      finish({ ok: true, pid: child.pid ?? null });
    });
  });
}

/* ────────────────────────── 关闭：只关她自己开过的 ────────────────────────── */

/** 记一条启动历史能保留"可关闭"资格的时长：超过这么久就当她不敢动（防 pid 复用）。 */
const LAUNCH_CLOSE_MAX_AGE_MS = 8 * 60 * 60 * 1000;

/**
 * 跑一条命令并收 stdout（只给 tasklist / taskkill / 快捷方式兜底用；`shell: false`，参数走数组）。
 *
 * @param file - 可执行文件（`tasklist` / `taskkill` / `powershell`）。
 * @param args - 参数数组。
 * @param timeoutMs - 超时就杀掉子进程并按失败处理。
 * @param env - 额外环境变量（用来把路径**当数据**传进去，避免拼进命令字符串）。
 * @returns `{ok, out}`。
 */
export function runCommand(
  file: string,
  args: string[],
  timeoutMs = 5000,
  env?: Record<string, string>,
): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      resolve({ ok, out });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const child = spawn(file, args, {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'ignore'],
        ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
      });
      child.stdout?.on('data', (chunk: unknown) => {
        out += String(chunk);
      });
      child.once('error', () => finish(false));
      child.once('close', (code) => finish(code === 0));
      timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // 已经退出了
        }
        finish(false);
      }, timeoutMs);
      timer.unref?.();
    } catch {
      finish(false);
    }
  });
}

/** 兜底解析结果的缓存（同一路径只问一次 PowerShell）。 */
const shortcutComCache = new Map<string, string>();

/**
 * 兜底解析 `.lnk`：用 PowerShell 的 `WScript.Shell` 读目标。
 *
 * 为什么需要：有些快捷方式**没有 LinkInfo 段**（flags 只有 `IDLIST | WORKDIR | UNICODE`），
 * 目标路径只存在 Shell 的 ItemID 列表里，纯 JS 的 MS-SHLLINK 解析器读不到（实测「蓝信」就是这种）。
 *
 * 安全：路径通过**环境变量** `DSH_PET_LNK` 传进 PowerShell，不拼进命令字符串；
 * 解出来的目标仍然要过"存在 + 扩展名"校验，最后仍用 `spawn(..., shell:false)` 直接起，
 * 不经过 cmd/shell。
 *
 * @param lnkPath - `.lnk` 的绝对路径。
 * @returns 目标可执行文件路径；解析不出来返回空串。
 */
export async function resolveShortcutViaCom(lnkPath: string): Promise<string> {
  if (process.platform !== 'win32') return '';
  const cached = shortcutComCache.get(lnkPath);
  if (cached !== undefined) return cached;
  const script = [
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$p = $env:DSH_PET_LNK',
    'if ([string]::IsNullOrWhiteSpace($p)) { return }',
    'try { $s = (New-Object -ComObject WScript.Shell).CreateShortcut($p); Write-Output $s.TargetPath } catch { }',
  ].join('; ');
  const result = await runCommand(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    5000,
    { DSH_PET_LNK: lnkPath },
  );
  const target = result.ok ? result.out.trim() : '';
  shortcutComCache.set(lnkPath, target);
  return target;
}

/**
 * 当前进程表：pid → 进程名（只用于"关之前核对"）。
 *
 * @returns 空的 Map 表示查不到（那就一律不关）。
 */
async function listProcessNames(): Promise<Map<number, string>> {
  const table = new Map<number, string>();
  const result = await runCommand('tasklist', ['/FO', 'CSV', '/NH']);
  if (!result.ok) return table;
  for (const line of result.out.split(/\r?\n/)) {
    // 形如："yuanbao.exe","1234","Console","1","120,345 K"
    const match = /^"([^"]*)","(\d+)"/.exec(line.trim());
    if (match === null) continue;
    const pid = Number.parseInt(match[2] ?? '', 10);
    if (!Number.isFinite(pid)) continue;
    table.set(pid, match[1] ?? '');
  }
  return table;
}

/* ────────────────────────── 工作感知：他现在在干嘛 ────────────────────────── */

/**
 * 「工作感知」：读前台窗口标题，判断他现在在做什么。
 *
 * 隐私底线（必须守住）：
 * - 只在本机内存里用，**不写日志、不落盘、不上传**；
 * - 只在他主动问、或专注模式需要时才读（不后台轮询）；
 * - 缓存 5 秒，避免一句话触发多次 PowerShell。
 */
const FOREGROUND_CACHE_MS = 5_000;

/** 窗口类别：只用来挑一句台词，不参与任何判断。 */
type WorkKind = 'code' | 'browser' | 'terminal' | 'chat' | 'meeting' | 'media' | 'document' | 'other';

/** 类别 → 中文名（"你现在在「写代码」"）。 */
const WORK_LABEL: Record<WorkKind, string> = {
  code: '写代码',
  browser: '翻网页',
  terminal: '敲命令行',
  chat: '跟人聊天',
  meeting: '开会',
  media: '看视频/听歌',
  document: '写文档',
  other: '忙别的',
};

/**
 * 按窗口标题猜类别（粗分类就够，别追求准）。
 *
 * @param title - 前台窗口标题。
 * @returns 类别。
 */
export function classifyWindow(title: string): WorkKind {
  const text = title.toLowerCase();
  if (/腾讯会议|teams|zoom|meet|会议/.test(text)) return 'meeting';
  if (/visual studio|vscode|code|webstorm|pycharm|intellij|sublime|cursor|trae|devenv|android studio/.test(text)) {
    return 'code';
  }
  if (/windows terminal|powershell|cmd|bash|ubuntu|wsl|git bash/.test(text)) return 'terminal';
  if (/微信|wechat|qq|飞书|钉钉|slack|discord|telegram/.test(text)) return 'chat';
  if (/哔哩哔哩|bilibili|youtube|爱奇艺|腾讯视频|网易云|qq音乐|spotify|music|视频/.test(text)) return 'media';
  if (/chrome|edge|firefox|浏览器|brave|arc/.test(text)) return 'browser';
  if (/word|excel|powerpoint|wps|notion|obsidian|typora|文档/.test(text)) return 'document';
  return 'other';
}

/** 前台标题缓存（只在内存里）。 */
let foregroundCache: { at: number; title: string } | null = null;

/** "开心"系的动画名（庆祝 / 开机问候共用）。 */
const PET_HAPPY_ANIM = /开心|元气|舞|跃动|欢呼|庆祝|胜利|挥/;
/** "委屈"系的动画名（失败时用）。 */
const PET_MOOD_ANIM = /害羞|惊讶|生气|委屈|叹气|难过/;

/**
 * 从宠物自己的配置里挑一个动画播一次——庆祝、委屈、开机问候共用这一条。
 *
 * 不重复造轮子：动画名全部来自用户配置的 `animations.clicks`（就是她"被点一下"的回应动画池），
 * 我们只负责"挑哪一类"和"真的播出去"（带 playbackId，否则渲染端静默不播）。
 *
 * @param deps - 路由依赖（要 state + playback + configPaths）。
 * @param petId - 哪只宠物。
 * @param prefer - 优先匹配的动画名正则；一只都没匹配上就用整个池。
 * @param fallback - 配置池为空时的兜底名字。
 * @returns 播了哪个动画（null = 没播）。
 */
export function playPetAnim(
  deps: PetRouteDeps,
  petId: string,
  prefer: RegExp,
  fallback: readonly string[] = [],
): string | null {
  try {
    const found = findPetInstance(readAllConfig(deps.configPaths), petId);
    const animations = found?.conf?.animations as Record<string, unknown> | undefined;
    const clicks = animations?.clicks;
    let pool: string[] = Array.isArray(clicks)
      ? clicks.filter((name): name is string => typeof name === 'string' && name !== '')
      : [];
    const preferred = pool.filter((name) => prefer.test(name));
    if (preferred.length > 0) pool = preferred;
    if (pool.length === 0) pool = [...fallback];
    const name = pool[Math.floor(Math.random() * pool.length)];
    if (typeof name !== 'string' || name === '') return null;
    const record = deps.playback.create(petId, name);
    deps.state.writePet(petId, 'anim', { name, playbackId: record.playbackId });
    return name;
  } catch {
    return null;
  }
}

/**
 * 读前台窗口标题（Windows 专用；读不到就回空串，不抛）。
 *
 * @returns 标题（可能为空）。
 */
export async function readForegroundTitle(): Promise<string> {
  if (foregroundCache !== null && Date.now() - foregroundCache.at < FOREGROUND_CACHE_MS) {
    return foregroundCache.title;
  }
  if (process.platform !== 'win32') {
    foregroundCache = { at: Date.now(), title: '' };
    return '';
  }
  const script = [
    // 子进程的 stdout 是管道，PowerShell 默认按控制台代码页输出 → 中文会变乱码，必须先切 UTF-8
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$OutputEncoding=[System.Text.Encoding]::UTF8',
    "Add-Type -Namespace DshPetFg -Name Win -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(System.IntPtr h, System.Text.StringBuilder s, int n);'",
    '$h = [DshPetFg.Win]::GetForegroundWindow()',
    '$sb = New-Object System.Text.StringBuilder 512',
    '[void][DshPetFg.Win]::GetWindowTextW($h, $sb, 512)',
    'Write-Output $sb.ToString()',
  ].join('; ');
  const result = await runCommand(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    4000,
  );
  const title = result.ok ? result.out.trim() : '';
  foregroundCache = { at: Date.now(), title };
  return title;
}

/* ────────────────────────── 白名单 / 历史 ────────────────────────── */

/**
 * 读白名单。文件不存在时写一份空模板（含 zone 默认比例），让用户知道该往哪填。
 *
 * @param userRoot - 用户数据根（`launch-whitelist.json` 就落在它下面）。
 * @returns 成品白名单，或带 `file` 的失败体（解析失败）。
 */
export function readLaunchWhitelist(userRoot: string): LaunchWhitelist {
  const file = join(userRoot, LAUNCH_WHITELIST_FILE);
  if (!existsSync(file)) {
    try {
      mkdirSync(userRoot, { recursive: true });
      writeFileSync(
        file,
        JSON.stringify(
          {
            version: 1,
            apps: {},
            confirmFirstTime: false,
            zone: { rx: LAUNCH_ZONE_DEFAULT_RATIO.rx, ry: LAUNCH_ZONE_DEFAULT_RATIO.ry },
          },
          null,
          2,
        ) + '\n',
        'utf8',
      );
    } catch {
      // 写不了模板也不影响使用：下面照样回一份内存里的空白名单，下次调用还会再试一次
    }
    return {
      ok: true,
      file,
      apps: {},
      confirmFirstTime: false,
      zone: undefined,
      desktop: undefined,
      celebrateAnim: undefined,
      runAnim: undefined,
      runBaseMs: undefined,
      runPerPx: undefined,
      runMaxMs: undefined,
      detourSide: undefined,
      returnHome: undefined,
    };
  }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null;
    const apps =
      raw && typeof raw.apps === 'object' && raw.apps !== null && !Array.isArray(raw.apps)
        ? (raw.apps as Record<string, unknown>)
        : {};
    const clean: Record<string, string> = {};
    for (const [alias, path] of Object.entries(apps)) {
      if (typeof alias === 'string' && typeof path === 'string' && path.trim() !== '') {
        clean[alias] = path.trim();
      }
    }
    return {
      ok: true,
      file,
      apps: clean,
      confirmFirstTime: raw?.confirmFirstTime === true,
      zone: raw && typeof raw.zone === 'object' && raw.zone !== null ? (raw.zone as Record<string, unknown>) : undefined,
      desktop:
        raw && typeof raw.desktop === 'object' && raw.desktop !== null
          ? (raw.desktop as Record<string, unknown>)
          : undefined,
      celebrateAnim:
        typeof raw?.celebrateAnim === 'string' && raw.celebrateAnim.trim() !== ''
          ? raw.celebrateAnim.trim()
          : undefined,
      runAnim:
        typeof raw?.runAnim === 'string' && raw.runAnim.trim() !== '' ? raw.runAnim.trim() : undefined,
      runBaseMs: raw?.runBaseMs,
      runPerPx: raw?.runPerPx,
      runMaxMs: raw?.runMaxMs,
      detourSide: raw?.detourSide,
      returnHome: typeof raw?.returnHome === 'boolean' ? raw.returnHome : undefined,
      desktopDirs: raw?.desktopDirs,
      standOffsetX: raw?.standOffsetX,
      standOffsetY: raw?.standOffsetY,
      closeByName: typeof raw?.closeByName === 'boolean' ? raw.closeByName : undefined,
    };
  } catch (e) {
    // 与 pwlFail 的产物逐字段一致：失败体必须带 file，用户才知道是哪个文件坏了
    return {
      ok: false,
      code: 'WHITELIST_UNREADABLE',
      message:
        '白名单解析失败：' + file + '（' + (e instanceof Error ? e.message : String(e)) + '）',
      file,
    };
  }
}

/**
 * 动作完成后是否要跑回默认位置（白名单 `returnHome`，默认开）。
 *
 * @param userRoot - 用户数据根。
 * @returns true = 回去。
 */
export function readReturnHomeEnabled(userRoot: string): boolean {
  const whitelist = readLaunchWhitelist(userRoot);
  return whitelist.ok ? whitelist.returnHome !== false : true;
}

/** 读启动历史（只用于 confirmFirstTime 的一次性确认，不是坐标缓存）。 */
export function readLaunchHistory(userRoot: string): LaunchHistoryRecord[] {
  try {
    const raw = JSON.parse(readFileSync(join(userRoot, LAUNCH_HISTORY_FILE), 'utf8')) as {
      launches?: unknown;
    } | null;
    return Array.isArray(raw?.launches) ? (raw.launches as LaunchHistoryRecord[]) : [];
  } catch {
    return [];
  }
}

/** 记一条启动历史（留最近 200 条）。 */
function recordLaunchHistory(userRoot: string, record: LaunchHistoryRecord): void {
  const list = readLaunchHistory(userRoot);
  list.push(record);
  try {
    writeFileSync(
      join(userRoot, LAUNCH_HISTORY_FILE),
      JSON.stringify({ version: 1, launches: list.slice(-200) }, null, 2) + '\n',
      'utf8',
    );
  } catch {
    // 历史写不进去不影响启动：最坏情况是 confirmFirstTime 下次还会再问一遍
  }
}

/** 这个别名是否已经启动过（confirmFirstTime 用）。 */
function launchedBefore(userRoot: string, alias: string): boolean {
  return readLaunchHistory(userRoot).some((item) => item?.app === alias);
}

/**
 * 宿主眼里的“桌面空间”尺寸（用于 DIP ↔ 归一化换算）。
 *
 * 为什么不用 Electron `screen`：DSH Desktop 的宿主进程里 `process.versions.electron`
 * 缺省（插件跑在 Node 侧），取不到显示器几何；helper 的归一化分母是它自己的 VIEW
 * （本机 1920×1080）。所以默认用 1920×1080，并在返回值里如实标 `geometry`。
 * 分辨率不同就在白名单写 `"desktop": {"width": 2560, "height": 1440}`——这是“桌面多大”
 * 的常量，不是坐标缓存。
 *
 * @param userRoot - 用户数据根（读白名单里的 `desktop` 校正）。
 * @returns `{hull: {x,y,width,height}, source: "config"|"nominal-1920x1080"}`
 */
export function resolveDesktopGeometry(userRoot: string): DesktopGeometry {
  const whitelist = readLaunchWhitelist(userRoot);
  const conf = whitelist.ok ? whitelist.desktop : undefined;
  const width = pwlNum(conf?.width);
  const height = pwlNum(conf?.height);
  if (width !== null && width > 0 && height !== null && height > 0) {
    return {
      hull: { x: 0, y: 0, width, height },
      source: 'config',
    };
  }
  return {
    hull: { x: 0, y: 0, ...LAUNCH_DESKTOP_HULL },
    source: 'nominal-1920x1080',
  };
}

/**
 * 解析固定站位，返回归一化比例。
 *
 * 优先级：白名单里的 `zone.rx/ry`（比例，最稳）→ `zone.x/y`（DIP，按桌面空间换算）→
 * 左上角默认点。**每次调用现算**，不落盘缓存。
 *
 * @param userRoot - 用户数据根。
 * @param geometry - resolveDesktopGeometry() 的结果（同一次调用内复用）。
 * @returns 归一化站位 + 来源（DIP 写法时附带 DIP 原值）。
 */
export function resolveIconZone(userRoot: string, geometry: DesktopGeometry): IconZone {
  const whitelist = readLaunchWhitelist(userRoot);
  const zone = whitelist.ok ? whitelist.zone : undefined;
  const rx = pwlNum(zone?.rx);
  const ry = pwlNum(zone?.ry);
  if (rx !== null && ry !== null) {
    return {
      rx: pwlClamp01(rx),
      ry: pwlClamp01(ry),
      source: 'whitelist-ratio',
    };
  }
  const hull = geometry.hull;
  const zx = pwlNum(zone?.x);
  const zy = pwlNum(zone?.y);
  let dip: DipPoint;
  if (zx !== null && zy !== null) {
    dip = { x: zx, y: zy };
  } else {
    dip = {
      x: hull.x + LAUNCH_ZONE_DEFAULT_DIP.x,
      y: hull.y + LAUNCH_ZONE_DEFAULT_DIP.y,
    };
  }
  return {
    rx: pwlClamp01((dip.x - hull.x) / hull.width),
    ry: pwlClamp01((dip.y - hull.y) / hull.height),
    source: zx !== null && zy !== null ? 'whitelist-dip' : 'default-zone',
    dip,
  };
}

/** 比例 → DIP（按同一套桌面空间换算）。 */
export function ratioToDip(hull: DesktopHull, point: NormalizedPoint): DipPoint {
  return {
    x: Math.round(hull.x + point.rx * hull.width),
    y: Math.round(hull.y + point.ry * hull.height),
  };
}

/**
 * 读「跑过去」的手感参数（白名单里可调，**每次调用现读、改完立即生效、不用重载**）。
 *
 * 键都放在 launch-whitelist.json 顶层：
 *   runBaseMs  基础时长（ms，默认 900）
 *   runPerPx   每像素再加多少 ms（默认 1.3，越大越慢）
 *   runMaxMs   单段上限（ms，默认 3400）
 *   detourSide 已在站位时侧移多少 DIP（默认 420；太小会像"抖一下"）
 *
 * @param userRoot - 用户数据根。
 * @returns `{base, perPx, max, detourSide}`。
 */
export function readRunTuning(userRoot: string): RunTuning {
  const whitelist = readLaunchWhitelist(userRoot);
  const raw: Partial<LaunchWhitelistOk> = whitelist.ok ? whitelist : {};
  const positive = (value: unknown, fallback: number): number => {
    const n = pwlNum(value);
    return n !== null && n > 0 ? n : fallback;
  };
  return {
    base: positive(raw.runBaseMs, LAUNCH_GLIDE_BASE_MS),
    perPx: positive(raw.runPerPx, LAUNCH_GLIDE_PER_PX),
    max: positive(raw.runMaxMs, LAUNCH_GLIDE_MAX_MS),
    detourSide: positive(raw.detourSide, LAUNCH_DETOUR_SIDE_DIP),
  };
}

/**
 * 滑翔的总时长估算：距离越远飞得越久（ms），夹取到窗口内。
 *
 * @param distanceDip - 航程（像素）。
 * @param tuning - readRunTuning() 的结果（缺省用常量）。
 * @returns 总时长（ms）。
 */
export function glideDurationMs(distanceDip: number, tuning?: RunTuning): number {
  const base = tuning?.base ?? LAUNCH_GLIDE_BASE_MS;
  const perPx = tuning?.perPx ?? LAUNCH_GLIDE_PER_PX;
  const max = tuning?.max ?? LAUNCH_GLIDE_MAX_MS;
  return Math.min(max, Math.max(LAUNCH_GLIDE_MIN_MS, Math.round(base + distanceDip * perPx)));
}

/** 上一次写进 state 的位置（归一化）。没有就 null。 */
function previousPosition(state: PollStateStore, petId: string): NormalizedPoint | null {
  try {
    const leaf = state.read().pets[petId]?.position?.data as
      | { x?: unknown; y?: unknown }
      | null
      | undefined;
    const x = pwlNum(leaf?.x);
    const y = pwlNum(leaf?.y);
    return x !== null && y !== null ? { rx: x, ry: y } : null;
  } catch {
    return null;
  }
}

/** 等一会儿，可被 signal 打断。 */
function pwlWait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const timer = setTimeout(done, Math.max(0, ms));
    const onAbort = (): void => done();
    function done(): void {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/* ──────────────────────────── 工具注册 ──────────────────────────── */

/**
 * 注册三条工具（在 apply() 里 installPet 之后调用）。
 *
 * 用 `ctx.inject(["tools"], …)`：`tools` 不在本插件的 inject 列表里，裸读 `ctx.tools`
 * 会被 Cordis 的严格 getter 抛错；注入回调 + effect 才能随插件卸载干净摘掉。
 *
 * 依赖全部来自 `PetRouteDeps`：状态 / 播放 / 锁 / 睡觉 / 实况 / 配置路径 / 用户根 / 日志。
 * 聊天前置（`deps.chatWithPet` 的包装）在最后挂——那时 deps 已经完整。
 *
 * @param deps - 路由层依赖契约（apply 构造一次，这里只读消费）。
 */
export function registerPetLaunchTools(deps: PetRouteDeps): void {
  const { log, userRoot } = deps;
  // PetRouteDeps 里的 ctx 只声明了 logger / llm（路由层最小结构），工具注册要用的 inject / effect
  // 是 Cordis 的能力。这里按"最小可用结构"声明后再断言，避免 `as any` 把整个 ctx 变哑。
  const ctx = deps.ctx as unknown as ToolHostContext;

  /**
   * 宠物列表：`PetRouteDeps` 没有 `effectivePetList`（它由 apply 里的 `...balancePoll` 带进 deps，
   * 但路由契约没声明）。这里按 balance-poll 的同一条实现现算，与 `deps.effectivePetList()` 等价：
   * 同一次读盘、同样会抛（调用点都各自 try/catch 成空列表）。
   */
  const effectivePetList = (): Record<string, unknown>[] =>
    flattenPetList(readAllConfig(deps.configPaths));

  /** 串行闸：连续两次 pet_open 依次执行，不并发抢位置（§8 用例 4）。 */
  let queue: Promise<void> = Promise.resolve();
  const runExclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  /** 工具入参的 petId → 真实存在的那只宠物。 */
  const requirePet = (rawPetId: unknown): { ok: true; petId: string } | PetLaunchFailure => {
    const petId = String(rawPetId ?? '').trim() || 'main';
    if (!isValidPetId(petId)) return pwlFail('BAD_ARGS', 'petId 不合法：' + petId);
    let list: Record<string, unknown>[];
    try {
      list = effectivePetList();
    } catch {
      list = [];
    }
    if (list.length > 0 && !list.some((p) => String(p.id) === petId)) {
      return pwlFail('UNKNOWN_PET', '没有这只桌宠：' + petId);
    }
    return {
      ok: true,
      petId,
    };
  };

  /**
   * 真正写位置：先叫醒（睡觉时 helper 不会动），再写 `position` 叶子（line + duration）。
   *
   * **不要占 `lock`**（踩过的坑）：helper 在一批变更里按叶子字段顺序应用
   * （say → anim → position → throw → lock → sleep），而 `applyFreeze(lock=true)` 会调
   * `stopMove()`。于是"先写 lock 再写 position"到了渲染端就是"先走位、再冻结"——走位当场被
   * 冻停，还要冻满整个 TTL。锁本来就是给"第三方占用"用的，我们自己的走位恰恰不能被打断，
   * 所以这里只写 position；叫醒与走位之间留一拍，避免 sleep/position 同批时醒来动作打断走位。
   */
  const walkTo = async (
    petId: string,
    point: NormalizedPoint,
    durationMs: number,
  ): Promise<{ from: NormalizedPoint | null }> => {
    await ensureAwake(petId);
    const from = previousPosition(deps.state, petId);
    deps.state.writePet(petId, 'position', {
      x: pwlClamp01(point.rx),
      y: pwlClamp01(point.ry),
      mode: 'line',
      duration: durationMs,
    });
    return { from };
  };

  /** 睡着时先叫醒（helper 在睡姿下不会动），醒来后留一拍再下指令。 */
  const ensureAwake = async (petId: string): Promise<void> => {
    if (!deps.sleep.sleeping(petId)) return;
    deps.sleep.wake(petId);
    await pwlWait(LAUNCH_WAKE_SETTLE_MS, undefined);
  };

  /**
   * 挑奔跑动画名。优先级：白名单 `runAnim`（想按需换名字就填它）→ 配置 `animations.baifan` 里的
   * 「侧身急躁跑」→ baifan 第一项 → 兜底常量。取不到返回兜底常量（那就只移动、不播特殊动作）。
   *
   * 默认固定用「侧身急躁跑」：它本来就是"急着跑过去"的动作，跟这条链路更贴。
   *
   * @param petId - 哪只宠物。
   * @returns 动画名。
   */
  const pickRunAnim = (petId: string): string => {
    const whitelist = readLaunchWhitelist(userRoot);
    const custom = whitelist.ok ? whitelist.runAnim : undefined;
    if (typeof custom === 'string' && custom !== '') return custom;
    try {
      const found = findPetInstance(readAllConfig(deps.configPaths), petId);
      const animations = found?.conf?.animations as Record<string, unknown> | undefined;
      const pool = animations?.baifan;
      if (Array.isArray(pool)) {
        const usable = pool.filter(
          (name): name is string => typeof name === 'string' && name !== '',
        );
        const preferred: string | undefined =
          usable.find((name) => name === LAUNCH_RUN_ANIM) ?? usable[0];
        if (preferred !== undefined) return preferred;
      }
    } catch {
      // 配置不可读（安装损坏）：直接落到兜底常量，别把整条链路弄挂
    }
    return LAUNCH_RUN_ANIM;
  };

  /**
   * 滑翔过去：把整段航程拆成若干段 `line`，按 ease-in-out 取中间点。
   *
   * 为什么不用 `mode:"spring"`：helper 的弹簧刚度写死（K=200 / C=30），实测 1458px 的航程
   * 0.3 秒就到位，看着像瞬移。拆段插值能自己控制时长，且天然"先加速后减速"。
   * 为什么不用 `throw`：她 462px 的体型（×1.5 ≈ 693px 高）几乎没有垂直行程，抛掷的垂直
   * 分量一出手就被地板夹平，变成贴地滑行——就是用户看到的"先往下、不是直线"。
   *
   * @param petId - 哪只宠物。
   * @param fromPoint - 起点（归一化）。
   * @param toPoint - 终点（归一化）。
   * @param distanceDip - 航程（像素），用于估时长。
   * @param signal - 取消信号。
   * @param onHalf - 走到一半时的回调（用来把奔跑动画再点播一次，避免片段比路程短）。
   * @param tuning - readRunTuning() 的时机参数（缺省用常量）。
   * @returns `{segments, segMs, totalMs}`。
   */
  const glideTo = async (
    petId: string,
    fromPoint: NormalizedPoint,
    toPoint: NormalizedPoint,
    distanceDip: number,
    signal: AbortSignal | undefined,
    onHalf: (() => void) | undefined,
    tuning: RunTuning,
  ): Promise<GlidePlan> => {
    const segments = LAUNCH_GLIDE_SEGMENTS;
    const total = glideDurationMs(distanceDip, tuning);
    const segMs = Math.max(90, Math.round(total / segments));
    const halfAt = Math.ceil(segments / 2);
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      // ease-in-out quad：t<0.5 加速，之后减速，与"飘过去"的观感一致。
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      if (signal?.aborted === true) break;
      deps.state.writePet(petId, 'position', {
        x: pwlClamp01(fromPoint.rx + (toPoint.rx - fromPoint.rx) * e),
        y: pwlClamp01(fromPoint.ry + (toPoint.ry - fromPoint.ry) * e),
        mode: 'line',
        duration: segMs,
      });
      await pwlWait(segMs, signal);
      if (i === halfAt) onHalf?.();
    }
    return {
      segments,
      segMs,
      totalMs: segMs * segments,
    };
  };

  /**
   * 读她**此刻的真实位置**（渲染端周期上报的实况），拿不到才退回"我们上次写的位置"。
   *
   * 为什么要用实况：她会自己乱逛，我们上次写的位置可能已经不是她在的地方；插件刚重载时
   * 位置叶子还是空的（退回 walk 分支 → 没有动画、看着就是"快速平移"），而实况通常还在。
   *
   * @param petId - 哪只宠物。
   * @returns `{rx, ry}` 或 null。
   */
  const currentPoint = (petId: string): NormalizedPoint | null => {
    try {
      const snap = deps.pose.get(petId);
      const x = pwlNum(snap?.x);
      const y = pwlNum(snap?.y);
      const fresh =
        snap !== undefined &&
        typeof snap.updatedAt === 'number' &&
        Date.now() - snap.updatedAt < LAUNCH_POSE_MAX_AGE_MS;
      if (x !== null && y !== null && fresh) {
        return {
          rx: pwlClamp01(x),
          ry: pwlClamp01(y),
        };
      }
    } catch {
      // 宿主的 pose 读不了：退回上次写入的位置（下面那一行）
    }
    return previousPosition(deps.state, petId);
  };

  /**
   * 会话内的「默认位置」：helper 每次（重）启动都会把她放回配置角落，所以启动后读一次实况
   * 就能拿到**精确**的角落比例（比按 corner/margin 硬算准：窗口还有内边距与缩放）。
   * 只存内存、不落盘（§5.1：不缓存绝对坐标）。
   */
  const homeRatios = new Map<string, NormalizedPoint>();

  /**
   * 读一次实况并记为 home（新启动的 helper 此时就在角落）。
   *
   * **后采的覆盖先采的**：helper 刚起时她可能还在落地动画里，2.5 秒那次读到的是"半路"的位置
   * （实测抓到过 y=0.68，而真正的角落是 0.32）。所以这里不用"第一个成功值"，而是让后面的采样
   * 覆盖前面的，取她真正停稳之后的那个。
   */
  const captureHome = (): void => {
    let list: Record<string, unknown>[];
    try {
      list = effectivePetList();
    } catch {
      list = [];
    }
    for (const pet of list) {
      const petId = String(pet.id);
      try {
        const snap = deps.pose.get(petId);
        const x = pwlNum(snap?.x);
        const y = pwlNum(snap?.y);
        if (x !== null && y !== null) {
          homeRatios.set(petId, {
            rx: pwlClamp01(x),
            ry: pwlClamp01(y),
          });
        }
      } catch {
        // 这一只读不到实况：跳过它，后面的采样还会再试
      }
    }
  };
  // 采样三次：5 秒（她多半已落地）、12 秒、25 秒（覆盖慢机器/慢显示器）
  for (const delay of [5_000, 12_000, 25_000]) setTimeout(captureHome, delay).unref?.();

  /**
   * 按配置的 corner / margin 估算默认位置（实况没拿到时的兜底）。
   *
   * 窗口还有内边距，所以这里只是近似；正常路径都走 captureHome 的实况值。
   */
  const homeFromConfig = (petId: string, hull: DesktopHull): NormalizedPoint | null => {
    try {
      const found = findPetInstance(readAllConfig(deps.configPaths), petId);
      if (!found) return null;
      const pos = found.pet.position as Record<string, unknown> | undefined;
      if (!pos) return null;
      const corner = String(pos.corner ?? 'top-right');
      const marginX = pwlNum(pos.marginX) ?? 24;
      const marginY = pwlNum(pos.marginY) ?? 100;
      const size = pwlNum(found.pet.size) ?? 462;
      const height = (size * 9) / 16;
      const right = corner.endsWith('right');
      const bottom = corner.startsWith('bottom');
      return {
        rx: pwlClamp01(
          (right ? hull.width - marginX - size / 2 : marginX + size / 2) / hull.width,
        ),
        ry: pwlClamp01(
          (bottom ? hull.height - marginY - height / 2 : marginY + height / 2) / hull.height,
        ),
      };
    } catch {
      return null;
    }
  };

  /** 这只宠物的默认位置：实况 > 配置推算 > null。 */
  const homePointOf = (petId: string, hull: DesktopHull): NormalizedPoint | null =>
    homeRatios.get(petId) ?? homeFromConfig(petId, hull);

  /**
   * 等渲染端**真的到点**（读实况，容差 30 DIP，最多 1.2s）。
   *
   * 为什么需要：我们按自己写的时长等，但渲染端起播有 ~400ms 轮询节流，最后一段可能还在跑——
   * 现象就是"已经到位置了，又往前滑半秒"。读实况确认到位再进入下一步。
   *
   * @param petId - 哪只宠物。
   * @param point - 目标（归一化）。
   * @param hull - 桌面空间。
   * @param signal - 取消信号。
   * @returns 是否确认到位（超时返回 false，调用方照常继续）。
   */
  const waitArrival = async (
    petId: string,
    point: NormalizedPoint,
    hull: DesktopHull,
    signal: AbortSignal | undefined,
  ): Promise<boolean> => {
    const deadline = Date.now() + LAUNCH_ARRIVE_TIMEOUT_MS;
    for (;;) {
      const now = currentPoint(petId);
      if (now !== null) {
        const dist = Math.hypot(
          (now.rx - point.rx) * hull.width,
          (now.ry - point.ry) * hull.height,
        );
        if (dist <= LAUNCH_ARRIVE_TOLERANCE_DIP) return true;
      }
      if (Date.now() >= deadline || signal?.aborted === true) return false;
      await pwlWait(80, signal);
    }
  };

  /** 由目标比例与当前位置现算走路时长（距离 ÷ 速度，夹取）。 */
  const walkDurationFor = (
    petId: string,
    target: NormalizedPoint,
    hull: DesktopHull,
    explicit: unknown,
  ): number => {
    const wanted = pwlNum(explicit);
    if (wanted !== null) {
      return Math.min(LAUNCH_MAX_WALK_MS, Math.max(LAUNCH_MIN_WALK_MS, wanted));
    }
    const from = currentPoint(petId);
    if (from === null) return LAUNCH_DEFAULT_WALK_MS;
    const distance = Math.hypot(
      (target.rx - from.rx) * hull.width,
      (target.ry - from.ry) * hull.height,
    );
    return Math.min(
      LAUNCH_MAX_WALK_MS,
      Math.max(LAUNCH_MIN_WALK_MS, Math.round(distance / LAUNCH_WALK_SPEED)),
    );
  };

  /**
   * 白名单 → 可执行目标 + confirmFirstTime 闸门（pet_launch 与 pet_open 共用）。
   *
   * `.lnk` 先走纯 JS 解析；解析不出来（没有 LinkInfo 段的那种）再用 `WScript.Shell` 兜底。
   */
  const resolveAlias = async (
    app: string,
    confirm: boolean,
  ): Promise<{ ok: true; aliasPath: string; target: LaunchTargetOk } | PetLaunchFailure> => {
    const whitelist = readLaunchWhitelist(userRoot);
    if (!whitelist.ok) {
      return pwlFail(whitelist.code, whitelist.message, { file: whitelist.file });
    }
    const aliasPath = whitelist.apps[app];
    if (aliasPath === undefined) {
      return pwlFail('NOT_IN_WHITELIST', '「' + app + '」不在白名单里：' + whitelist.file, {
        file: whitelist.file,
      });
    }
    if (
      whitelist.confirmFirstTime &&
      confirm !== true &&
      !launchedBefore(userRoot, app)
    ) {
      return pwlFail(
        'CONFIRM_REQUIRED',
        '「' +
          app +
          '」首次启动需要确认：确认后用 confirm=true 重试（记录在 ' +
          LAUNCH_HISTORY_FILE +
          '）',
        { app, path: aliasPath },
      );
    }
    let target = resolveLaunchTarget(aliasPath);
    if (!target.ok && target.code === 'SHORTCUT_UNRESOLVED' && /\.lnk$/i.test(aliasPath)) {
      // 兜底：有些 .lnk 只有 ItemID 列表，纯 JS 读不到目标 → 问一次 WScript.Shell
      const viaCom = await resolveShortcutViaCom(aliasPath);
      if (viaCom !== '') {
        log.info('[dsh-pet] 快捷方式兜底解析成功：' + aliasPath + ' → ' + viaCom);
        target = resolveLaunchTarget(viaCom);
      }
    }
    if (!target.ok) return target;
    return {
      ok: true,
      aliasPath,
      target,
    };
  };

  /**
   * 打开应用的核心流程（工具与宠物聊天共用）：校验 → 站位 → 走位（含"已在站位"的兜底侧移）→ 启动。
   *
   * 串行闸收口在这里：两个入口（`pet_open` 工具、宠物聊天）不会并发抢位置。
   *
   * @param input - `{app, petId?, standOffsetX?, standOffsetY?, durationMs?, dryRun?, confirm?}`。
   * @param exec - 取消信号（聊天触发时没有，传 `{}` 即可）。
   * @returns 与 `pet_open` 工具完全相同的返回体。
   */
  const openApp = (input: OpenAppInput, exec: PetToolExec | undefined): Promise<OpenAppResult> =>
    runExclusive(async (): Promise<OpenAppResult> => {
      const app = input.app;
      const who = requirePet(input.petId);
      if (!who.ok) return who;
      const startedAt = Date.now();
      const resolved = await resolveAlias(app, input.confirm === true);
      if (!resolved.ok) {
        log.warn('[dsh-pet] pet_open app=' + app + ' 前置校验失败：' + resolved.code);
        return resolved;
      }
      // 站位偏移：工具参数优先，其次白名单（改完立即生效），最后默认值。
      // 默认 110 偏里，她 693px 高会压住图标列；白名单里调大到 500 左右能站到图标右边。
      const whitelistForOffset = readLaunchWhitelist(userRoot);
      const offsetX =
        pwlNum(input.standOffsetX) ??
        (whitelistForOffset.ok ? pwlNum(whitelistForOffset.standOffsetX) : null) ??
        110;
      const offsetY =
        pwlNum(input.standOffsetY) ??
        (whitelistForOffset.ok ? pwlNum(whitelistForOffset.standOffsetY) : null) ??
        0;
      const geometry = resolveDesktopGeometry(userRoot);
      const hull = geometry.hull;
      const zone = resolveIconZone(userRoot, geometry);
      const target: NormalizedPoint = {
        rx: pwlClamp01(zone.rx + offsetX / hull.width),
        ry: pwlClamp01(zone.ry + offsetY / hull.height),
      };
      /** 起点（用于回报 from）：整段操作（含兜底侧移）之前的位置——优先用渲染端实况。 */
      const startFrom = currentPoint(who.petId);
      const distanceDip =
        startFrom === null
          ? LAUNCH_UNKNOWN_DISTANCE_DIP
          : Math.hypot(
              (target.rx - startFrom.rx) * hull.width,
              (target.ry - startFrom.ry) * hull.height,
            );
      /** 过去的方式：run=播奔跑动画 + 平滑移动（默认），walk=纯直线滑行。`fly` 是 run 的别名（老调用兼容）。 */
      const travel: TravelMode = input.travel === 'walk' ? 'walk' : 'run';
      let detour = false;
      let glide: GlideReport | null = null;
      let durationMs = 0;
      let glided = false;
      /** 这只宠物这次要用哪个奔跑动画（walk 模式不用）。 */
      const runAnim = travel === 'run' ? pickRunAnim(who.petId) : null;

      /**
       * 点播一次奔跑动画。必须带 playbackId：与 /anim 路由、庆祝动画同一条写法
       * （渲染端据此认领这次点播；只写 name 会静默不播）。
       *
       * @param facing - `left` / `right`，跟着移动方向，免得倒着跑。
       * @returns 点播记录（用它等"真的起播"）。
       */
      const playRunAnim = (facing: PoseFacing): PlaybackRecord | null => {
        if (runAnim === null) return null;
        const record = deps.playback.create(who.petId, runAnim);
        deps.state.writePet(who.petId, 'anim', {
          name: runAnim,
          playbackId: record.playbackId,
          facing,
        });
        return record;
      };

      /**
       * 等这段动画**真的起播**再开始移动。
       *
       * 素材 0.5~0.7MB，换源到出画有 200~400ms 延迟；先移动的话，用户看到的就是
       * "先快速平移、然后才出现跑步动作"。helper 会向宿主上报 playing，等它一下即可。
       *
       * @param record - playRunAnim() 的返回。
       * @param timeoutMs - 最多等多久（超时就照常出发，不能卡住整条链路）。
       * @returns 是否等到了 playing。
       */
      const waitRunAnimStarted = (
        record: PlaybackRecord | null,
        timeoutMs: number,
      ): Promise<boolean> =>
        new Promise((resolve) => {
          if (record === null || typeof record.playbackId !== 'string') {
            resolve(false);
            return;
          }
          let settled = false;
          let cancel: (() => void) | undefined;
          const done = (matched: boolean): void => {
            if (settled) return;
            settled = true;
            cancel?.();
            resolve(matched);
          };
          cancel = deps.playback.wait({
            playbackId: record.playbackId,
            wait: ['playing', 'failed', 'cancelled'],
            timeoutMs,
            onWake: (_rec, matched) => done(matched),
          });
        });

      /** 手感参数：白名单里改了立即生效（每次调用现读）。 */
      const tuning = readRunTuning(userRoot);
      if (travel === 'run' && startFrom !== null && distanceDip >= LAUNCH_DETOUR_MIN_DIP) {
        // 跑过去：先播奔跑动画（原地），再用分段 line 把她带过去——两者叠加就是"边跑边移动"。
        await ensureAwake(who.petId);
        const facing: PoseFacing = target.rx < startFrom.rx ? 'left' : 'right';
        // 等起播再出发：否则会"先平移、后出跑姿"。
        const started = await waitRunAnimStarted(playRunAnim(facing), 500);
        log.info(
          '[dsh-pet] 跑动动画起播=' + started + ' pet=' + who.petId + ' 动画=' + (runAnim ?? '无'),
        );
        // 跑的中途再点播一次：动画片段可能比路程短，否则后半程会退回待机、看着又像纯平移。
        const plan = await glideTo(
          who.petId,
          startFrom,
          target,
          distanceDip,
          exec?.signal,
          () => playRunAnim(facing),
          tuning,
        );
        // 等实况确认真的到点，避免"到了还往前滑半秒"。
        const arrived = await waitArrival(who.petId, target, hull, exec?.signal);
        log.info('[dsh-pet] 到位确认=' + arrived + ' pet=' + who.petId);
        glide = {
          distance: Math.round(distanceDip),
          anim: runAnim,
          ...plan,
        };
        glided = true;
        durationMs = plan.totalMs;
        log.info(
          '[dsh-pet] pet_open 跑过去 pet=' +
            who.petId +
            ' 动画=' +
            (runAnim ?? '无') +
            ' 距离≈' +
            glide.distance +
            'px ' +
            glide.segments +
            ' 段 × ' +
            glide.segMs +
            'ms（共 ' +
            plan.totalMs +
            'ms）',
        );
      } else if (travel === 'run' && startFrom === null) {
        // 不知道她在哪（刚重载 / 实况还没上报）：仍然播奔跑动画直线过去，
        // 绝不退回"没动画的快速平移"——那正是用户看到的"瞬移"。
        await ensureAwake(who.petId);
        const started = await waitRunAnimStarted(playRunAnim('left'), 500);
        durationMs = glideDurationMs(distanceDip, tuning);
        await walkTo(who.petId, target, durationMs);
        await pwlWait(durationMs, exec?.signal);
        glided = true;
        log.info(
          '[dsh-pet] pet_open 起点未知，直线跑过去 pet=' +
            who.petId +
            ' 动画=' +
            (runAnim ?? '无') +
            ' 起播=' +
            started +
            ' 时长=' +
            durationMs +
            'ms',
        );
      } else if (distanceDip < LAUNCH_DETOUR_MIN_DIP) {
        // 已经在站位上（或差得看不清）：先侧移一步，再回到站位——否则"走过去打开"看着像没动。
        detour = true;
        const side: NormalizedPoint = {
          rx: pwlClamp01(target.rx + tuning.detourSide / hull.width),
          ry: pwlClamp01(target.ry + (tuning.detourSide * 0.4) / hull.height),
        };
        const sideDip = Math.round(
          Math.hypot((side.rx - target.rx) * hull.width, (side.ry - target.ry) * hull.height),
        );
        if (travel === 'run') {
          // 关键：兜底侧移也必须"跑"，否则她已经站在站位时（最常见的情况）就只有两段短滑，
          // 看着跟纯平移没区别——这正是"我测试正常、用户测试是平移"的原因。
          await ensureAwake(who.petId);
          const outFacing: PoseFacing = side.rx < target.rx ? 'left' : 'right';
          const backFacing: PoseFacing = outFacing === 'left' ? 'right' : 'left';
          await waitRunAnimStarted(playRunAnim(outFacing), 500);
          await glideTo(
            who.petId,
            target,
            side,
            sideDip,
            exec?.signal,
            () => playRunAnim(outFacing),
            tuning,
          );
          await waitRunAnimStarted(playRunAnim(backFacing), 350);
          const back = await glideTo(
            who.petId,
            side,
            target,
            sideDip,
            exec?.signal,
            () => playRunAnim(backFacing),
            tuning,
          );
          await waitArrival(who.petId, target, hull, exec?.signal);
          glide = {
            distance: sideDip * 2,
            anim: runAnim,
            ...back,
            totalMs: back.totalMs * 2,
          };
          glided = true;
          durationMs = back.totalMs * 2;
          log.info(
            '[dsh-pet] pet_open 已在站位（距 ' +
              Math.round(distanceDip) +
              ' DIP），跑出去再跑回来：动画=' +
              (runAnim ?? '无') +
              ' 侧移≈' +
              sideDip +
              'px',
          );
        } else {
          await walkTo(who.petId, side, LAUNCH_DETOUR_MS);
          await pwlWait(LAUNCH_DETOUR_MS + 120, exec?.signal);
          log.info(
            '[dsh-pet] pet_open 已在站位（距 ' +
              Math.round(distanceDip) +
              ' DIP），先侧移到 (' +
              side.rx.toFixed(4) +
              ',' +
              side.ry.toFixed(4) +
              ') 再走回去',
          );
        }
      }
      if (!glided) {
        durationMs = walkDurationFor(who.petId, target, hull, input.durationMs);
        await walkTo(who.petId, target, durationMs);
        log.info(
          '[dsh-pet] pet_open app=' +
            app +
            ' pet=' +
            who.petId +
            ' zone=' +
            zone.source +
            ' geometry=' +
            geometry.source +
            ' ratio=(' +
            target.rx.toFixed(4) +
            ',' +
            target.ry.toFixed(4) +
            ') duration=' +
            durationMs +
            'ms' +
            (detour ? ' detour=1' : ''),
        );
      } else {
        log.info(
          '[dsh-pet] pet_open app=' +
            app +
            ' pet=' +
            who.petId +
            ' zone=' +
            zone.source +
            ' geometry=' +
            geometry.source +
            ' ratio=(' +
            target.rx.toFixed(4) +
            ',' +
            target.ry.toFixed(4) +
            ') glide=1',
        );
      }
      let launched: { ok: true; pid?: number | null; dryRun?: boolean } | null = null;
      // 到位那一刻就把跑姿收掉（庆祝 / 待机），否则窗口停了、跑姿还在原地演——
      // 用户看到的就是"已经到了还在跑"。glide 已经用实况确认过到位，不用再等一次。
      if (glided) {
        if (input.via === 'chat') playCelebrate(who.petId);
        else playIdleAnim(who.petId);
      }
      await pwlWait(glided ? 100 : durationMs + LAUNCH_SETTLE_MS, exec?.signal);
      if (exec?.signal?.aborted === true) return pwlFail('ABORTED', '走位被取消，未启动 ' + app);
      if (input.dryRun === true) launched = { ok: true, dryRun: true };
      else {
        const spawned = await spawnDetached(
          resolved.target.target,
          resolved.target.args,
          resolved.target.cwd,
        );
        if (!spawned.ok) return spawned;
        recordLaunchHistory(userRoot, {
          app,
          path: resolved.aliasPath,
          target: resolved.target.target,
          pid: spawned.pid,
          ts: Date.now(),
          via: input.via ?? 'tool',
        });
        launched = {
          ok: true,
          pid: spawned.pid,
        };
      }
      // 起没起得来先取一次：下面日志、庆祝等待、回报体都要用（dryRun 时 pid 恒为 undefined）。
      const launchedPid = launched?.pid;
      log.info(
        '[dsh-pet] pet_open 到达并启动 app=' +
          app +
          (launchedPid ? ' pid=' + launchedPid : ' (dryRun)') +
          ' target=' +
          resolved.target.target,
      );
      // 动作完成：聊天触发的先庆祝一下，然后**直接回到默认位置**（瞬移，不再跑一段）。
      // 白名单 returnHome:false 可关。
      let returned: { mode: 'instant'; rx: number; ry: number } | null = null;
      if (launchedPid !== undefined && input.via === 'chat') {
        await pwlWait(LAUNCH_CELEBRATE_MS, exec?.signal);
      }
      if (
        input.dryRun !== true &&
        input.returnHome !== false &&
        readReturnHomeEnabled(userRoot)
      ) {
        const home = homePointOf(who.petId, hull);
        if (home !== null) {
          deps.state.writePet(who.petId, 'position', {
            x: pwlClamp01(home.rx),
            y: pwlClamp01(home.ry),
            mode: 'instant',
          });
          returned = {
            mode: 'instant',
            rx: home.rx,
            ry: home.ry,
          };
          log.info(
            '[dsh-pet] pet_open 完成，直接回默认位置 pet=' +
              who.petId +
              ' ratio=(' +
              home.rx.toFixed(4) +
              ',' +
              home.ry.toFixed(4) +
              ')',
          );
        }
      }
      return {
        ok: true,
        app,
        path: resolved.aliasPath,
        target: resolved.target.target,
        ...(launchedPid !== undefined ? { pid: launchedPid } : {}),
        ...(input.dryRun === true ? { dryRun: true } : {}),
        petId: who.petId,
        durationMs,
        elapsedMs: Date.now() - startedAt,
        coordinateSource: 'zone',
        zoneSource: zone.source,
        geometry: geometry.source,
        travel,
        ...(glide === null ? {} : { glide }),
        normalized: target,
        dip: ratioToDip(hull, target),
        from: startFrom === null ? null : ratioToDip(hull, startFrom),
        ...(detour ? { detour: true } : {}),
        ...(returned === null ? {} : { returned }),
      };
    });

  /**
   * 关掉**她自己打开过**的程序。
   *
   * 三道校验，缺一不可（宁可关不掉，也绝不误杀你手动开的窗口）：
   * 1. 只认启动历史里我们 spawn 出来的那条（带 app + target + pid）；
   * 2. 记录必须在 8 小时内——pid 会被系统复用，时间越久越不可信；
   * 3. 用 `tasklist` 核对：这个 pid 还活着，**且进程名与记录里的 target 文件名一致**。
   *
   * 任何一步对不上就拒绝并说清原因，不猜、不"尽力而为"。
   *
   * @param input - `{app, petId?}`。
   * @returns `{ok:true, app, pid}` / `{ok:true, alreadyStopped:true}` / 失败体。
   */
  const closeApp = (input: { app: string; petId?: unknown }) =>
    runExclusive(async () => {
      const who = requirePet(input.petId);
      if (!who.ok) return who;
      const now = Date.now();
      const records = readLaunchHistory(userRoot)
        .filter(
          (record) =>
            record.app === input.app &&
            typeof record.pid === 'number' &&
            record.pid > 0 &&
            typeof record.ts === 'number' &&
            now - record.ts < LAUNCH_CLOSE_MAX_AGE_MS,
        )
        .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
      if (records.length === 0) {
        return pwlFail(
          'NOT_OURS',
          '「' + input.app + '」不是我打开的（或者太久以前了），我不敢动它',
        );
      }
      const latest = records[0];
      const pid = latest.pid as number;
      const expectedName = win32.basename(String(latest.target ?? '')).toLowerCase();
      const table = await listProcessNames();
      if (table.size === 0) {
        return pwlFail('PROCESS_TABLE_UNAVAILABLE', '查不到进程表，这次先不关（安全起见）');
      }
      const actualName = table.get(pid);
      if (expectedName !== '' && actualName !== undefined && actualName.toLowerCase() !== expectedName) {
        return pwlFail(
          'PID_MISMATCH',
          '这个 pid 现在不是「' + input.app + '」（是 ' + actualName + '），我不动手',
        );
      }
      if (actualName !== undefined) {
        const killed = await runCommand('taskkill', ['/PID', String(pid), '/T', '/F'], 8000);
        if (!killed.ok) {
          // 杀不动也继续往下核对：至少别谎报成功
          log.info('[dsh-pet] pet_close taskkill 失败 pid=' + pid + '，继续核对同名进程');
        }
      }
      // 关完必须核对：很多软件（微信、元宝这种单实例）会自己拉起一堆子进程，
      // 只杀我们起的那个 pid 往往关不掉它——宁可如实说"还有 N 个"，也不要谎报成功。
      const whitelist = readLaunchWhitelist(userRoot);
      const byName = whitelist.ok ? whitelist.closeByName === true : false;
      const after = await listProcessNames();
      const sameName = [...after.entries()].filter(
        ([afterPid, name]) =>
          expectedName !== '' && name.toLowerCase() === expectedName && afterPid !== pid,
      );
      if (byName) {
        for (const [afterPid] of sameName) {
          await runCommand('taskkill', ['/PID', String(afterPid), '/T', '/F'], 8000);
        }
      }
      const final = await listProcessNames();
      const remaining = [...final.values()].filter(
        (name) => expectedName !== '' && name.toLowerCase() === expectedName,
      ).length;
      if (remaining === 0) {
        log.info('[dsh-pet] pet_close 关掉 app=' + input.app + ' pid=' + pid);
        return {
          ok: true,
          app: input.app,
          petId: who.petId,
          pid,
          remaining: 0,
          ...(actualName === undefined ? { alreadyStopped: true } : {}),
        };
      }
      log.info(
        '[dsh-pet] pet_close 只关掉自己起的那个 app=' + input.app + ' pid=' + pid + ' 还剩 ' + remaining + ' 个同名进程',
      );
      return {
        ok: true,
        app: input.app,
        petId: who.petId,
        pid,
        remaining,
        partial: true,
        hint: byName ? undefined : '如需连它拉起的子进程一起关，在白名单写 "closeByName": true',
      };
    });

  /** 宠物聊天里认「打开 / 启动 / 跑过去」这类动词。 */
  const LAUNCH_CHAT_VERBS = ['打开', '启动', '开启', '运行', '点开', '开一下'];
  /** 否定词：命中就不接管，交还给她自己发挥。 */
  const LAUNCH_CHAT_NEGATIONS = ['别打开', '不要打开', '不用打开', '别开', '不要开', '不用开'];
  /** 命中时她先说的那句（人设一致，短）；按过去的方式分两套。 */
  const LAUNCH_CHAT_REPLIES: Record<TravelMode, string[]> = {
    run: ['好嘞，我这就跑过去给主人打开！', '收到～我跑过去开！', '等着哈，我这就跑过去！'],
    walk: ['好嘞，这就去给主人打开！', '收到～我这就过去开！', '等着哈，我这就去打开！'],
  };
  /** 庆祝动画的兜底名字（配置里 animations.clicks 为空时才用）。 */
  const LAUNCH_CELEBRATE_FALLBACK = ['点击回应-开心跃动', '点击回应-元气挥手'];

  /* ─────────── 桌面识别：她自己去桌面上找软件 ─────────── */

  /**
   * 桌面索引的缓存时长（ms）。
   *
   * 只读两个桌面目录（用户桌面 + 公共桌面），不递归、不扫别的盘；30 秒缓存是为了
   * "用户刚拖进来一个快捷方式"不用等重启，又不必每次说话都读一遍盘。
   */
  const DESKTOP_INDEX_TTL_MS = 30_000;
  /** 问完「是桌面上那个 X 吗」之后，等她点头的有效期（ms）。 */
  const DESKTOP_CONFIRM_TTL_MS = 60_000;
  /** 模糊命中超过这个数就反过来问她一句，别自己猜。 */
  const DESKTOP_ASK_LIMIT = 3;
  /** 「桌面上有啥」这类问题的回答：不报菜名，直接反问（列一屏会糊）。 */
  const DESKTOP_LIST_REPLIES = [
    '你想开哪个呀？说个名字我帮你去桌面上找～',
    '桌面上东西太多啦，你直接说要开哪个，我去找！',
  ];
  /** 桌面上找不到时的台词（配一个委屈的动画）。 */
  const DESKTOP_NONE_REPLIES = [
    '咦…我桌面上没找到这个呢 🥺',
    '唔，桌面上翻了一圈也没看到它…',
  ];
  /** 摇头：别开它（只用在"桌面上有好几个，是哪一个"这一问上）。 */
  const LAUNCH_NO_WORDS = ['不', '不是', '不对', '算了', '别', '不用', '取消', '不要'];
  /** 「老样子」：打开她记录里最常被你打开的那个。 */
  const LAUNCH_ROUTINE_WORDS = ['老样子', '还是那个', '上次那个', '老规矩', '老一套', '还是上次'];
  /** 「关掉」类动词。 */
  const LAUNCH_CLOSE_VERBS = ['关掉', '关闭', '关一下', '退出', '结束'];
  /** 「我刚才开了什么」这类回顾问题。 */
  const LAUNCH_SUMMARY_PATTERN = /(刚才|刚刚|最近|今天|今天都)/;
  const LAUNCH_SUMMARY_VERBS = /(干嘛|干什么|开了什么|开的什么|做了什么|都开了|都开了什么)/;

  /** 桌面上能开的东西（`alias` = 去掉扩展名的文件名）。 */
  interface DesktopEntry {
    alias: string;
    path: string;
  }

  /** 桌面索引缓存（null = 还没建）。 */
  let desktopCache: { at: number; entries: DesktopEntry[] } | null = null;

  /**
   * 要读哪几个桌面目录。
   *
   * 默认是 `%USERPROFILE%\Desktop` + `%PUBLIC%\Desktop`；白名单里写 `desktopDirs`
   * （字符串数组）可以覆盖——桌面被挪到别处（OneDrive 重定向之类）时用得上，
   * 单测也靠它把目录指到临时文件夹。
   */
  const desktopDirs = (): string[] => {
    try {
      const whitelist = readLaunchWhitelist(userRoot);
      const custom = whitelist.ok ? whitelist.desktopDirs : undefined;
      if (Array.isArray(custom)) {
        const dirs = custom.filter((dir): dir is string => typeof dir === 'string' && dir.trim() !== '');
        if (dirs.length > 0) return dirs;
      }
    } catch {
      // 白名单读不开就走默认目录
    }
    const dirs: string[] = [];
    const home = process.env['USERPROFILE'] ?? process.env['HOME'];
    const isWindows = process.platform === 'win32';
    if (typeof home === 'string' && home !== '') dirs.push(join(home, isWindows ? 'Desktop' : 'Desktop'));
    if (isWindows) {
      const publicRoot = process.env['PUBLIC'];
      if (typeof publicRoot === 'string' && publicRoot !== '') dirs.push(join(publicRoot, 'Desktop'));
    }
    return dirs;
  };

  /**
   * 列出桌面上的可执行项：**只认 `.lnk` / `.exe`**，不递归、不进子目录。
   *
   * 安全边界：她能打开的 = 你桌面上能双击的东西。目录读不开就当他没有（不抛给上层）。
   *
   * @returns 去重后的条目（同名时以用户桌面为准）。
   */
  const listDesktopApps = (): DesktopEntry[] => {
    if (desktopCache !== null && Date.now() - desktopCache.at < DESKTOP_INDEX_TTL_MS) {
      return desktopCache.entries;
    }
    const entries: DesktopEntry[] = [];
    const seen = new Set<string>();
    for (const dir of desktopDirs()) {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        continue;
      }
      for (const file of names) {
        const lower = file.toLowerCase();
        if (!lower.endsWith('.lnk') && !lower.endsWith('.exe')) continue;
        const alias = file.replace(/\.(lnk|exe)$/i, '').trim();
        if (alias === '' || seen.has(alias)) continue;
        seen.add(alias);
        entries.push({ alias, path: join(dir, file) });
      }
    }
    desktopCache = { at: Date.now(), entries };
    return entries;
  };

  /**
   * 在桌面索引里找她该打开的那个：先精确（忽略大小写），再包含式模糊。
   *
   * @param query - 用户嘴里说的应用名。
   * @returns 命中的条目（可能多个，交给调用方决定要不要反问）。
   */
  const findDesktopApps = (query: string): DesktopEntry[] => {
    const wanted = query.trim().toLowerCase();
    if (wanted === '') return [];
    const entries = listDesktopApps();
    const exact = entries.filter((entry) => entry.alias.toLowerCase() === wanted);
    if (exact.length > 0) return exact;
    const fuzzy = entries.filter((entry) => {
      const name = entry.alias.toLowerCase();
      return name.includes(wanted) || wanted.includes(name);
    });
    // 短的先出：用户说「微信」时，「微信」比「企业微信」更像他要的
    fuzzy.sort((a, b) => a.alias.length - b.alias.length);
    return fuzzy;
  };

  /**
   * 把她新找到的应用写进白名单（只写「别名 → 快捷方式路径」，**不写坐标**）。
   *
   * 保留文件里其它键（zone / 手感参数 / 注释），只动 `apps` 这一项。
   *
   * @param alias - 桌面上的名字（去掉扩展名）。
   * @param path - 快捷方式或可执行文件的完整路径。
   * @returns 是否写成功。
   */
  const rememberAppAlias = (alias: string, path: string): boolean => {
    try {
      const whitelist = readLaunchWhitelist(userRoot);
      if (!whitelist.ok) return false;
      const raw = JSON.parse(readFileSync(whitelist.file, 'utf8')) as Record<string, unknown>;
      const apps =
        raw['apps'] && typeof raw['apps'] === 'object' && !Array.isArray(raw['apps'])
          ? (raw['apps'] as Record<string, unknown>)
          : {};
      apps[alias] = path;
      raw['apps'] = apps;
      writeFileSync(whitelist.file, JSON.stringify(raw, null, 2) + '\n', 'utf8');
      log.info('[dsh-pet] 记住新应用：' + alias + ' → ' + path);
      return true;
    } catch (e) {
      log.warn('[dsh-pet] 记不住这个应用：' + (e instanceof Error ? e.message : String(e)));
      return false;
    }
  };

  /**
   * 每只宠物"正等她挑一个"的桌面候选（只在同名/相近名有多个时用）。
   *
   * 唯一命中不再问"是它吗"——那一步纯属多余；只有会开错的时候才问。
   */
  const pendingDesktop = new Map<
    string,
    { entries: DesktopEntry[]; travel: TravelMode; at: number }
  >();

  /** 从一句话里抠出应用名：「帮我打开一下微信吧」→「微信」。 */
  const extractAppQuery = (raw: string): string => {
    let text = raw;
    for (const verb of LAUNCH_CHAT_VERBS) text = text.split(verb).join(' ');
    text = text.replace(/帮我|给我|麻烦|请|一下|吧|呀|啊|哦|嘛|呢|呗|好嘛|了|的/g, ' ');
    text = text.replace(/[，。！？、,.!?~～\s]+/g, ' ').trim();
    return text.split(' ')[0] ?? '';
  };

  /** 这句是不是"摇头"。 */
  const isNegative = (raw: string): boolean => {
    const text = raw.trim().replace(/[。！？!?~～\s]/g, '');
    if (text === '' || text.length > 8) return false;
    return LAUNCH_NO_WORDS.some((word) => text.startsWith(word));
  };

  /** 说的是不是"桌面上有啥"这类问题。 */
  const isDesktopListQuestion = (raw: string): boolean =>
    /桌面/.test(raw) && /(有啥|有什么|有哪些|都有啥|都有什么|都有哪些|都放了什么)/.test(raw);

  /**
   * 从启动历史里挑"最常被你打开的那个"（只认白名单里还在的别名）。
   *
   * @returns 别名，或 null（还没记录过 / 记录里的都不在白名单了）。
   */
  const routineApp = (): string | null => {
    try {
      const whitelist = readLaunchWhitelist(userRoot);
      if (!whitelist.ok) return null;
      const counts = new Map<string, number>();
      for (const record of readLaunchHistory(userRoot)) {
        if (typeof record.app !== 'string' || record.app === '') continue;
        if (!(record.app in whitelist.apps)) continue;
        counts.set(record.app, (counts.get(record.app) ?? 0) + 1);
      }
      let best: { app: string; hits: number } | null = null;
      for (const [app, hits] of counts) {
        if (best === null || hits > best.hits) best = { app, hits };
      }
      return best === null ? null : best.app;
    } catch {
      return null;
    }
  };

  /** 只弹字、不换动画地说一句（写不进去就算了）。 */
  const sayLine = (petId: string, text: string): void => {
    try {
      deps.state.writePet(petId, 'say', { text, anim: false });
    } catch {
      // 气泡写不进去只影响观感
    }
  };

  /** 回顾最近开过什么：「20:36 开了微信，20:38 开了元宝」。只念最近 3 条。 */
  const summarizeHistory = (): string => {
    try {
      const records = readLaunchHistory(userRoot)
        .filter(
          (record) =>
            typeof record.app === 'string' && record.app !== '' && typeof record.ts === 'number',
        )
        .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))
        .slice(0, 3);
      if (records.length === 0) return '我还没给你开过什么呢，说个软件名字试试？';
      const parts = records.map((record) => {
        const at = new Date(record.ts ?? 0);
        const hh = String(at.getHours()).padStart(2, '0');
        const mm = String(at.getMinutes()).padStart(2, '0');
        return hh + ':' + mm + ' 开了' + String(record.app);
      });
      return '刚刚呀——' + parts.join('，') + '。';
    } catch {
      return '我想不起来了…';
    }
  };

  /** 今天这个别名被开过几次（"她记得"那句用）。 */
  const todayCount = (app: string): number => {
    try {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      return readLaunchHistory(userRoot).filter(
        (record) =>
          record.app === app && typeof record.ts === 'number' && record.ts >= start.getTime(),
      ).length;
    } catch {
      return 0;
    }
  };

  /* ───────────── 专注模式：她闭嘴、缩到角落，到点再来叫你 ───────────── */

  /** 专注默认时长（分钟）。 */
  const FOCUS_DEFAULT_MIN = 25;
  /** 专注时长的上下限（分钟）：太短没意义，太长锁会过期。 */
  const FOCUS_MIN_MIN = 5;
  const FOCUS_MAX_MIN = 120;
  /** 每次专注的会话（每只宠物一个；插件重载即失效，属于"这次会话内"的提醒）。 */
  const focusSessions = new Map<
    string,
    { endsAt: number; lockId: string; timer: ReturnType<typeof setTimeout> }
  >();

  /** 专注剩余时间的说法（没在专注返回 null）。 */
  const focusLeftText = (petId: string): string | null => {
    const session = focusSessions.get(petId);
    if (session === undefined) return null;
    const left = Math.max(0, Math.ceil((session.endsAt - Date.now()) / 60_000));
    return '还剩 ' + left + ' 分钟';
  };

  /**
   * 开始专注：占锁（碎碎念循环看到锁就跳过她）+ 瞬移回角落（applyFreeze 会停住她）。
   *
   * 为什么用锁：碎碎念是她自己主动说话的唯一来源，`loops.ts` 里 `lock.locked(petId)` 就跳过；
   * 副作用是渲染端会把她冻住——正好等于"缩到角落别动，别打扰我"。
   *
   * @param petId - 哪只宠物。
   * @param minutes - 时长（分钟，已在调用方夹取）。
   * @returns 回给用户的那句话。
   */
  const startFocus = (petId: string, minutes: number): string => {
    const existing = focusSessions.get(petId);
    if (existing !== undefined) {
      return '已经在专注啦，' + (focusLeftText(petId) ?? '') + '～';
    }
    const decision = deps.lock.acquire({ petId, ttl: minutes * 60_000 + 30_000 });
    if (decision.ok !== true) return '现在有人占着我，等会儿再专注好不好？';
    const home = homePointOf(petId, resolveDesktopGeometry(userRoot).hull);
    if (home !== null) {
      try {
        deps.state.writePet(petId, 'position', { x: home.rx, y: home.ry, mode: 'instant' });
      } catch {
        // 挪不过去也不影响"闭嘴"
      }
    }
    const timer = setTimeout(() => finishFocus(petId), minutes * 60_000);
    timer.unref?.();
    focusSessions.set(petId, {
      endsAt: Date.now() + minutes * 60_000,
      lockId: decision.lockId,
      timer,
    });
    log.info('[dsh-pet] 专注开始 pet=' + petId + ' ' + minutes + ' 分钟');
    return '好，我不吵你，' + minutes + ' 分钟后见～';
  };

  /**
   * 结束专注：放锁、叫她一声、跳一下。
   *
   * @param petId - 哪只宠物。
   * @param quiet - true = 用户主动喊停（不庆祝，只回一句）。
   * @returns 回给用户的那句话。
   */
  const finishFocus = (petId: string, quiet = false): string => {
    const session = focusSessions.get(petId);
    if (session === undefined) return '现在没有在专注呀～';
    clearTimeout(session.timer);
    focusSessions.delete(petId);
    try {
      deps.lock.release({ petId, lockId: session.lockId });
    } catch {
      // 锁可能已经过期了
    }
    log.info('[dsh-pet] 专注结束 pet=' + petId + (quiet ? '（用户喊停）' : ''));
    if (quiet) return '好，那我不专注啦～';
    sayLine(petId, '时间到啦，起来动一动、喝口水吧～');
    playCelebrate(petId);
    return '时间到啦，起来动一动～';
  };

  /**
   * 回答「我现在在干嘛」：前台窗口类别 + 专注状态 + 今天开了几次软件。
   *
   * 标题只截 24 个字，且**不写日志**。
   *
   * @param petId - 哪只宠物。
   * @returns 一句话。
   */
  const describeNow = async (petId: string): Promise<string> => {
    const title = (await readForegroundTitle()).trim();
    const kind = classifyWindow(title);
    const short = title.length > 24 ? title.slice(0, 24) + '…' : title;
    const where = short === '' ? '我看不到你的前台窗口呢' : '你现在在「' + WORK_LABEL[kind] + '」：' + short;
    const focus = focusLeftText(petId);
    const focusPart = focus === null ? '' : '（专注中，' + focus + '）';
    let openedPart = '';
    try {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const count = readLaunchHistory(userRoot).filter(
        (record) => typeof record.ts === 'number' && record.ts >= start.getTime(),
      ).length;
      if (count > 0) openedPart = '今天我给你开了 ' + count + ' 次软件。';
    } catch {
      openedPart = '';
    }
    return where + focusPart + '。' + openedPart;
  };

  /**
   * 放一个"情绪"动画：失败时委屈一下。
   *
   * 动画名来自她自己配置的 `animations.clicks`（挑害羞/惊讶/生气那类），挑不到就退回整个池——
   * 纯演出，放不出来也绝不影响主流程。
   *
   * @param petId - 哪只宠物。
   */
  const playMoodAnim = (petId: string): void => {
    playPetAnim(deps, petId, PET_MOOD_ANIM);
  };

  /**
   * 启动成功后播一个庆祝动画。
   *
   * 名字优先级：白名单 `celebrateAnim`（用户点名）→ 配置 `animations.clicks`（点按回应池，都是"开心"系）×
   * 随机 → 兜底常量。抽不到就不放，绝不因为动画名字不存在把整条链路弄挂。
   *
   * @param petId - 哪只宠物。
   */
  const playCelebrate = (petId: string): void => {
    try {
      const whitelist = readLaunchWhitelist(userRoot);
      const custom = whitelist.ok ? whitelist.celebrateAnim : undefined;
      if (typeof custom === 'string' && custom.trim() !== '') {
        const name = custom.trim();
        const record = deps.playback.create(petId, name);
        deps.state.writePet(petId, 'anim', { name, playbackId: record.playbackId });
        log.info('[dsh-pet] 庆祝动画 pet=' + petId + ' name=' + name);
        return;
      }
      const name = playPetAnim(deps, petId, PET_HAPPY_ANIM, LAUNCH_CELEBRATE_FALLBACK);
      if (name !== null) log.info('[dsh-pet] 庆祝动画 pet=' + petId + ' name=' + name);
    } catch (e) {
      log.warn('[dsh-pet] 庆祝动画没放出来：' + (e instanceof Error ? e.message : String(e)));
    }
  };

  /**
   * 把跑姿收掉、换回待机动画：工具触发（没有庆祝动画）时用，别让窗口停了还在原地跑。
   *
   * @param petId - 哪只宠物。
   */
  const playIdleAnim = (petId: string): void => {
    try {
      const found = findPetInstance(readAllConfig(deps.configPaths), petId);
      const animations = found?.conf?.animations as Record<string, unknown> | undefined;
      const pool = animations?.idle;
      const name: string | undefined = Array.isArray(pool)
        ? pool.find((item): item is string => typeof item === 'string' && item !== '')
        : undefined;
      if (typeof name !== 'string' || name === '') return;
      const record = deps.playback.create(petId, name);
      deps.state.writePet(petId, 'anim', {
        name,
        playbackId: record.playbackId,
      });
    } catch {
      // 待机动画取不到 / 写不进去：不换动画就好，别影响"已经打开成功"这个事实
    }
  };

  /** 从一句话判断"跑"还是"走"：默认跑；只说「走过去」才走。 */
  const travelOf = (raw: string): TravelMode => (/走/.test(raw) && !/跑|飞/.test(raw) ? 'walk' : 'run');

  /** 从台词池里随机挑一句。 */
  const pickLine = (pool: readonly string[]): string => pool[Math.floor(Math.random() * pool.length)];

  /** 挑"跑过去/走过去"的开场白。 */
  const pickReply = (travel: TravelMode): string =>
    pickLine(LAUNCH_CHAT_REPLIES[travel] ?? LAUNCH_CHAT_REPLIES.run);

  /**
   * 从一句话里解析专注时长（分钟）：默认 25，支持「45 分钟」「半小时」「一小时」。
   *
   * @param raw - 用户原话。
   * @returns 夹取到 5~120 的分钟数。
   */
  const parseFocusMinutes = (raw: string): number => {
    const explicit = /(\d{1,3})\s*分钟/.exec(raw);
    if (explicit !== null) {
      return Math.min(FOCUS_MAX_MIN, Math.max(FOCUS_MIN_MIN, Number.parseInt(explicit[1] ?? '', 10)));
    }
    if (/半小时/.test(raw)) return 30;
    if (/一小时|1\s*小时|一个钟/.test(raw)) return 60;
    return Math.max(FOCUS_MIN_MIN, Math.min(FOCUS_MAX_MIN, FOCUS_DEFAULT_MIN));
  };

  /**
   * 从宠物聊天的一句话里认出这次要做什么。
   *
   * 顺序（越具体越先）：
   * 1. 正等她点头的桌面条目 + 用户说「开 / 对 / 是」→ 记住并打开；
   * 2. 同一状态下说「不是 / 算了」→ 撤掉，不动；
   * 3. 「桌面上有啥」→ 反问（不报菜名：一屏放不下，用户也会听着累）；
   * 4. 「老样子 / 上次那个」→ 打开历史里最常被打开的那个；
   * 5. 「打开 X」且 X 在白名单 → 直接打开；
   * 6. 「打开 X」但白名单没有 → 去**桌面**上找：找到就反问确认，找不到就委屈一句。
   *
   * 认不出来返回 null，整句交回给她自己的对话逻辑。
   *
   * @param petId - 哪只宠物（"等她点头"的状态按宠物分开存）。
   * @param text - 用户对宠物说的话。
   * @returns 执行计划，或 null（不接管）。
   */
  const resolveChatPlan = async (petId: string, text: unknown): Promise<ChatPlan | null> => {
    if (typeof text !== 'string') return null;
    const raw = text.trim();
    if (raw === '' || raw.length > 40) return null;

    const pending = pendingDesktop.get(petId);
    const pendingFresh = pending !== undefined && Date.now() - pending.at < DESKTOP_CONFIRM_TTL_MS;
    if (pending !== undefined && !pendingFresh) pendingDesktop.delete(petId);

    // 她刚问过「桌面上叫这个的有好几个，是哪一个」：这一句可能只是在挑一个 / 说不要
    if (pending !== undefined && pendingFresh) {
      if (isNegative(raw)) {
        pendingDesktop.delete(petId);
        return { kind: 'reply', text: '好～那我不动它 👌' };
      }
      const chosen = pending.entries.find(
        (entry) => raw.length <= 12 && (raw.includes(entry.alias) || entry.alias.includes(raw.trim())),
      );
      if (chosen !== undefined) {
        pendingDesktop.delete(petId);
        return {
          kind: 'open',
          app: chosen.alias,
          travel: pending.travel,
          reply: '好，是「' + chosen.alias + '」，走～',
          learn: { alias: chosen.alias, path: chosen.path },
        };
      }
    }

    if (isDesktopListQuestion(raw)) return { kind: 'reply', text: pickLine(DESKTOP_LIST_REPLIES) };

    // 「我现在在干嘛」：前台窗口 + 专注状态（读标题只在这里发生）
    if (/(我在|你看到我|我现在).*(干嘛|干什么|忙什么|做什么)|你在看什么|我忙啥/.test(raw)) {
      return { kind: 'reply', text: await describeNow(petId) };
    }

    // 专注模式：开始 / 结束 / 还剩多久
    if (/结束专注|别专注|不专注|专注结束|取消专注|停一下/.test(raw)) {
      return { kind: 'focus', action: 'stop' };
    }
    if (/还剩|还有多久|多久到|剩多少/.test(raw) && focusSessions.get(petId) !== undefined) {
      return { kind: 'focus', action: 'status' };
    }
    if (/专注/.test(raw)) {
      const minutes = parseFocusMinutes(raw);
      return { kind: 'focus', action: 'start', minutes };
    }

    // 「我刚才开了什么」：只念最近 3 条真事，别背流水账
    if (LAUNCH_SUMMARY_PATTERN.test(raw) && LAUNCH_SUMMARY_VERBS.test(raw)) {
      return { kind: 'reply', text: summarizeHistory() };
    }

    // 「关掉元宝」：只关她自己开过的那个（closeApp 里有三道校验）
    if (LAUNCH_CLOSE_VERBS.some((word) => raw.includes(word))) {
      const whitelistForClose = readLaunchWhitelist(userRoot);
      const known = whitelistForClose.ok
        ? Object.keys(whitelistForClose.apps).filter((alias) => alias !== '' && raw.includes(alias))
        : [];
      const aliases =
        known.length > 0
          ? known
          : readLaunchHistory(userRoot)
              .map((record) => record.app)
              .filter((app): app is string => typeof app === 'string' && app !== '' && raw.includes(app));
      if (aliases.length > 0) {
        aliases.sort((a, b) => b.length - a.length);
        return { kind: 'close', app: aliases[0], reply: '好，我这就去把它关掉～' };
      }
      return { kind: 'reply', text: '要关哪个呀？说说名字（我只关我自己打开过的那个）' };
    }

    if (LAUNCH_ROUTINE_WORDS.some((word) => raw.includes(word))) {
      const app = routineApp();
      if (app !== null) {
        return { kind: 'open', app, travel: travelOf(raw), reply: '还是' + app + '对吧？我这就去～' };
      }
      return { kind: 'reply', text: '我还没记过你最常开哪个呢，先说个名字呀～' };
    }

    if (LAUNCH_CHAT_NEGATIONS.some((word) => raw.includes(word))) return null;
    if (!LAUNCH_CHAT_VERBS.some((word) => raw.includes(word))) return null;

    // ①白名单里已有：直接打开
    const whitelist = readLaunchWhitelist(userRoot);
    if (whitelist.ok) {
      const aliases = Object.keys(whitelist.apps).filter((alias) => alias !== '' && raw.includes(alias));
      if (aliases.length > 0) {
        aliases.sort((a, b) => b.length - a.length);
        const travel = travelOf(raw);
        const app = aliases[0];
        const opened = todayCount(app);
        // 「她记得」：今天已经开过，就用一句更有活气的台词
        const reply =
          opened >= 1
            ? '又是' + app + '呀，今天第 ' + (opened + 1) + ' 次了～我这就去！'
            : pickReply(travel);
        return { kind: 'open', app, travel, reply };
      }
    }

    // ②白名单没有：去桌面上找（只读那两个桌面目录，不扫盘）
    // 唯一命中就直接开（不再多问一句"开"），只有同名候选有多个时才问"哪一个"。
    const query = extractAppQuery(raw);
    if (query === '') return null;
    const hits = findDesktopApps(query);
    if (hits.length === 0) return { kind: 'reply', text: pickLine(DESKTOP_NONE_REPLIES), mood: 'sad' };
    const travel = travelOf(raw);
    if (hits.length === 1) {
      const best = hits[0];
      return {
        kind: 'open',
        app: best.alias,
        travel,
        reply: '找到啦，是「' + best.alias + '」，走～',
        learn: { alias: best.alias, path: best.path },
      };
    }
    // 多个候选：必须问一句（猜错就开错软件了），但只问"哪一个"，不再额外要一次确认
    pendingDesktop.set(petId, {
      entries: hits.slice(0, DESKTOP_ASK_LIMIT),
      travel,
      at: Date.now(),
    });
    const names = hits
      .slice(0, DESKTOP_ASK_LIMIT)
      .map((hit) => '「' + hit.alias + '」')
      .join('、');
    return { kind: 'reply', text: '桌面上叫这个的有好几个：' + names + '，是哪一个呀？' };
  };

  /**
   * 把「打开 X」接进宠物自己的聊天窗口。
   *
   * 为什么不改 `postChat`：它调的是 `deps.chatWithPet`（运行时取值），在 apply() 里把
   * `deps.chatWithPet` 换成包装版即可，零侵入；认不出来就原样转交给原来的对话逻辑。
   *
   * `PetRouteDeps` 把这个字段标了 readonly，但运行时它就是 apply 里那个可变对象——这里用一个
   * 局部可变视图落这次写；上游若愿意，可以把它改成可写字段，或由 apply 显式传入包装点。
   */
  const installChatBridge = (): void => {
    // 路由层把 chatWithPet 标成 readonly，但运行时它就是 apply 里那个可变对象：
    // index.ts 先 `const { chatWithPet } = chatMemory`（解构出可变引用），再塞进 deps。
    // 这里用 `as unknown as` 取一份可变视图写包装版，不动 deps 的其它字段。
    const target = deps as unknown as { chatWithPet: PetRouteDeps['chatWithPet'] };
    const original = target.chatWithPet;
    if (typeof original !== 'function') {
      log.warn('[dsh-pet] 没有 chatWithPet，宠物聊天里的打开意图不会接管');
      return;
    }
    target.chatWithPet = async (petId, text, image) => {
      // 带图的对话一律不接管：图里是什么她猜不出来
      const plan = image === undefined ? await resolveChatPlan(petId, text) : null;
      log.info(
        '[dsh-pet] 聊天前置 pet=' +
          petId +
          ' 计划=' +
          (plan === null ? '否' : plan.kind) +
          ' 文本=' +
          JSON.stringify(text),
      );
      if (plan === null) return original(petId, text, image);

      if (plan.kind === 'reply') {
        if (plan.clearPending === true) pendingDesktop.delete(petId);
        sayLine(petId, plan.text);
        if (plan.mood === 'sad') playMoodAnim(petId);
        return { ok: true, text: plan.text };
      }

      if (plan.kind === 'focus') {
        if (plan.action === 'start') {
          const reply = startFocus(petId, plan.minutes ?? FOCUS_DEFAULT_MIN);
          sayLine(petId, reply);
          return { ok: true, text: reply };
        }
        if (plan.action === 'stop') return { ok: true, text: finishFocus(petId, true) };
        return { ok: true, text: '专注中，' + (focusLeftText(petId) ?? '') + '～' };
      }

      if (plan.kind === 'close') {
        sayLine(petId, plan.reply);
        closeApp({ app: plan.app, petId })
          .then((result) => {
            if (result.ok === true) {
              log.info(
                '[dsh-pet] 聊天触发的关闭成功 app=' +
                  plan.app +
                  ' pid=' +
                  String(result.pid) +
                  ' 剩余同名进程=' +
                  String(result.remaining),
              );
              if (result.partial === true) {
                sayLine(
                  petId,
                  '我关掉了我起的那个，但它还有 ' +
                    String(result.remaining) +
                    ' 个进程在跑（这种软件会自己拉子进程）…',
                );
              } else {
                sayLine(petId, result.alreadyStopped === true ? '它已经关掉啦～' : '关好啦！');
              }
              return;
            }
            log.info('[dsh-pet] 聊天触发的关闭失败：' + result.code);
            sayLine(petId, '关不掉耶：' + result.message);
            playMoodAnim(petId);
          })
          .catch((e) =>
            log.warn('[dsh-pet] 聊天触发关闭异常：' + (e instanceof Error ? e.message : String(e))),
          );
        return { ok: true, text: plan.reply };
      }

      sayLine(petId, plan.reply);
      // 桌子上的新朋友：先记进白名单，再走原来的打开流程（那条路每步都现读白名单）
      if (plan.learn !== undefined) rememberAppAlias(plan.learn.alias, plan.learn.path);
      log.info(
        '[dsh-pet] 宠物聊天命中打开意图 app=' +
          plan.app +
          ' pet=' +
          petId +
          ' travel=' +
          plan.travel +
          (plan.learn === undefined ? '' : '（桌面新学到的）'),
      );
      // 不阻塞聊天响应：气泡先出，走位与启动在后台跑完。
      openApp(
        {
          app: plan.app,
          petId,
          travel: plan.travel,
          via: 'chat',
        },
        {},
      )
        .then((result) => {
          log.info(
            '[dsh-pet] 聊天触发的打开' +
              (result.ok === true ? '成功 pid=' + (result.pid ?? '-') : '失败：' + result.code),
          );
          // 庆祝已挪进 openApp（要在"回默认位置"之前播），这里只补一句话。
          if (result.ok === true) sayLine(petId, '打开好啦，主人～');
          else {
            // 失败也别只留日志：说一句 + 委屈一下，用户才知道发生了什么
            sayLine(petId, '唔…没打开成功，门锁着推不动 🥺');
            playMoodAnim(petId);
          }
        })
        .catch((e) =>
          log.warn('[dsh-pet] 聊天触发打开异常：' + (e instanceof Error ? e.message : String(e))),
        );
      return { ok: true, text: plan.reply };
    };
    log.info('[dsh-pet] 宠物聊天已接管「打开 X」意图（白名单 + 桌面识别）');
  };

  const tools: PetToolDefinition[] = [
    {
      name: 'pet_walk',
      description:
        '让桌面宠物用内置走路动画走到某个位置。unit=dip 时 x,y 是屏幕像素（按桌面空间换算，返回里带 geometry 来源）；unit=ratio 时 x,y 是 0~1 比例（与分辨率无关，最稳）。坐标每次调用现算，不缓存。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          x: {
            type: 'number',
            description: '目标 X：unit=dip 时是像素，unit=ratio 时是 0~1 比例。',
          },
          y: {
            type: 'number',
            description: '目标 Y：unit=dip 时是像素，unit=ratio 时是 0~1 比例。',
          },
          durationMs: {
            type: 'number',
            description: '走过去用的毫秒数，300–15000。',
          },
          unit: {
            type: 'string',
            enum: ['dip', 'ratio'],
            description: '坐标单位，默认 dip。',
          },
          petId: {
            type: 'string',
            description: '宠物 id，默认 main。',
          },
        },
        required: ['x', 'y', 'durationMs'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
        },
        render: (_args: unknown, value: unknown) => [
          {
            type: 'text',
            text: JSON.stringify(value),
          },
        ],
      },
      execute: async (args) => {
        const who = requirePet(args?.petId);
        if (!who.ok) return who;
        const x = pwlNum(args?.x);
        const y = pwlNum(args?.y);
        const durationMs = pwlNum(args?.durationMs);
        const unit: 'dip' | 'ratio' = args?.unit === 'ratio' ? 'ratio' : 'dip';
        if (x === null || y === null) return pwlFail('BAD_ARGS', 'x / y 必须是有限数字');
        if (durationMs === null || durationMs < 300 || durationMs > 15000) {
          return pwlFail('BAD_ARGS', 'durationMs 必须是 300–15000 的有限数字');
        }
        const geometry = resolveDesktopGeometry(userRoot);
        const hull = geometry.hull;
        const point: NormalizedPoint =
          unit === 'ratio'
            ? {
                rx: pwlClamp01(x),
                ry: pwlClamp01(y),
              }
            : {
                rx: pwlClamp01((x - hull.x) / hull.width),
                ry: pwlClamp01((y - hull.y) / hull.height),
              };
        const walked = await walkTo(who.petId, point, durationMs);
        log.info(
          '[dsh-pet] pet_walk pet=' +
            who.petId +
            ' unit=' +
            unit +
            ' in=(' +
            x +
            ',' +
            y +
            ') ratio=(' +
            point.rx.toFixed(4) +
            ',' +
            point.ry.toFixed(4) +
            ') duration=' +
            durationMs,
        );
        return {
          ok: true,
          petId: who.petId,
          unit,
          geometry: unit === 'ratio' ? 'ratio' : geometry.source,
          from: walked.from === null ? null : ratioToDip(hull, walked.from),
          to: ratioToDip(hull, point),
          durationMs,
          mode: 'line',
          normalized: point,
        };
      },
    },
    {
      name: 'pet_launch',
      description:
        '启动白名单里的程序（按别名精确匹配）。不经过 cmd/shell，不带参数拼接，只允许 .lnk / .exe。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          app: {
            type: 'string',
            description: '白名单别名，如「元宝」。',
          },
          dryRun: {
            type: 'boolean',
            description: '只校验并返回将启动的目标，不真的启动。',
          },
          confirm: {
            type: 'boolean',
            description: '白名单 confirmFirstTime 为 true 时，首次启动用它确认一次。',
          },
        },
        required: ['app'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
        },
        render: (_args: unknown, value: unknown) => [
          {
            type: 'text',
            text: JSON.stringify(value),
          },
        ],
      },
      execute: async (args) => {
        const app = String(args?.app ?? '').trim();
        if (app === '') return pwlFail('BAD_ARGS', 'app 必填（白名单别名）');
        const resolved = await resolveAlias(app, args?.confirm === true);
        if (!resolved.ok) return resolved;
        if (args?.dryRun === true) {
          return {
            ok: true,
            app,
            path: resolved.aliasPath,
            target: resolved.target.target,
            args: resolved.target.args,
            dryRun: true,
          };
        }
        const spawned = await spawnDetached(
          resolved.target.target,
          resolved.target.args,
          resolved.target.cwd,
        );
        if (!spawned.ok) return spawned;
        recordLaunchHistory(userRoot, {
          app,
          path: resolved.aliasPath,
          target: resolved.target.target,
          pid: spawned.pid,
          ts: Date.now(),
        });
        log.info(
          '[dsh-pet] pet_launch app=' +
            app +
            ' pid=' +
            spawned.pid +
            ' target=' +
            resolved.target.target,
        );
        return {
          ok: true,
          app,
          path: resolved.aliasPath,
          target: resolved.target.target,
          pid: spawned.pid,
        };
      },
    },
    {
      name: 'pet_close',
      description:
        '关掉她之前通过本插件打开的程序。只处理启动历史里记录过、且在 8 小时内、进程名与记录一致的那个 pid；任何一项对不上就拒绝（不会误杀你手动开的窗口）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          app: {
            type: 'string',
            description: '白名单别名（必须是之前通过 pet_open / pet_launch 打开过的）。',
          },
          petId: {
            type: 'string',
            description: '宠物 id，默认 main。',
          },
        },
        required: ['app'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
        },
        render: (_args: unknown, value: unknown) => [
          {
            type: 'text',
            text: JSON.stringify(value),
          },
        ],
      },
      execute: async (args) => {
        const app = String(args?.app ?? '').trim();
        if (app === '') return pwlFail('BAD_ARGS', 'app 必填（白名单别名）');
        return closeApp({ app, petId: args?.petId });
      },
    },
    {
      name: 'pet_open',
      description:
        '宠物先到该应用图标区（固定站位），到达后再启动它。默认播奔跑动画跑过去；travel=walk 时纯直线滑行（更快、无动画）。坐标每次调用实时解析，不缓存。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          app: {
            type: 'string',
            description: '白名单别名。',
          },
          standOffsetX: {
            type: 'number',
            description: '站位相对图标区的 X 偏移（DIP），默认 110。',
          },
          standOffsetY: {
            type: 'number',
            description: '站位相对图标区的 Y 偏移（DIP），默认 0。',
          },
          durationMs: {
            type: 'number',
            description: '走位时长（ms）；省略时按当前距离推算。',
          },
          travel: {
            type: 'string',
            enum: ['run', 'walk', 'fly'],
            description:
              '过去的方式：run=播奔跑动画 + 平滑移动（默认；fly 是它的别名），walk=纯直线滑行（更快、无动画）。',
          },
          petId: {
            type: 'string',
            description: '宠物 id，默认 main。',
          },
          dryRun: {
            type: 'boolean',
            description: '只到位不启动（自查走位用）。',
          },
          confirm: {
            type: 'boolean',
            description: '白名单 confirmFirstTime 为 true 时，首次启动用它确认一次。',
          },
        },
        required: ['app'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
        },
        render: (_args: unknown, value: unknown) => [
          {
            type: 'text',
            text: JSON.stringify(value),
          },
        ],
      },
      execute: async (args, exec) => {
        const app = String(args?.app ?? '').trim();
        if (app === '') return pwlFail('BAD_ARGS', 'app 必填（白名单别名）');
        return openApp(
          {
            app,
            petId: args?.petId,
            standOffsetX: args?.standOffsetX,
            standOffsetY: args?.standOffsetY,
            durationMs: args?.durationMs,
            travel: args?.travel,
            dryRun: args?.dryRun,
            confirm: args?.confirm,
            via: 'tool',
          },
          exec,
        );
      },
    },
  ];

  ctx.inject(['tools'], (toolContext: ToolInjectContext) => {
    const toolsApi = toolContext.get('tools');
    if (!toolsApi || typeof toolsApi.register !== 'function') {
      log.warn('[dsh-pet] 宿主没有 tools 服务，pet_walk / pet_launch / pet_open 未注册');
      return;
    }
    for (const definition of tools) {
      toolContext.effect(() => toolsApi.register(definition), 'dsh-pet: ' + definition.name);
    }
    log.info(
      '[dsh-pet] 已注册工具 pet_walk / pet_launch / pet_open（白名单：' +
        join(userRoot, LAUNCH_WHITELIST_FILE) +
        '）',
    );
  });

  // 最后挂聊天前置：`deps` 已经完整（含 chatWithPet），包装一次就够。
  installChatBridge();
}

/*
 * ── 移植说明：相对补丁区（lib/index.js 里的 region）做的适配 ──────────────────────────
 *
 * 运行时行为逐行保持；下面每一条都只是"类型契约对不上"的落地方式，没有改逻辑。
 *
 * 1. `deps.effectivePetList()`：`PetRouteDeps` 里没有这个字段——它由 apply 的 `...balancePoll`
 *    带进 deps，但路由契约没声明。这里在 `registerPetLaunchTools` 内按 balance-poll 的同一条实现
 *    `flattenPetList(readAllConfig(configPaths))` 现算（同一次读盘、同样会抛，调用点都 try/catch
 *    成空列表），与 `deps.effectivePetList()` 等价。上游若愿意，更彻底的做法是给 `PetRouteDeps`
 *    补 `readonly effectivePetList: () => Record<string, unknown>[]`，然后把这里换成直接取字段。
 * 2. `deps.ctx`：`PetRouteDeps.ctx` 只声明了 logger / llm，工具注册要用的 `inject` / `effect`
 *    没有类型。这里声明最小结构 `ToolHostContext` 后断言，不用 `as any`；
 *    `ctx.inject` 的回调参数另给 `ToolInjectContext`，调用点全程有类型。
 * 3. `deps.chatWithPet`：`PetRouteDeps` 把它标成 readonly，但运行时它就是 apply 里那个可变对象；
 *    用 `deps as unknown as { chatWithPet }` 的局部可变视图写入包装版，
 *    等价于补丁区直接赋值（不动原对象的其它字段）。
 * 4. `deps.pose?.get?.()` → `deps.pose.get()`：pose 在 `PetRouteDeps` 里是必填，原来的可选链
 *    只服务于"宿主没有 pose 时退回上次写入的位置"；现在这条退路由同一个 try/catch 兜住，
 *    结果一致（读不到实况 → previousPosition）。
 * 5. `pwlFail(whitelist.code ?? 'WHITELIST_UNREADABLE', …)` → `whitelist.code`：pwlFail 的产物
 *    一定带 code，`??` 从未生效。
 * 6. 白名单读失败体显式构造（带必填的 `file`），文案与 `pwlFail(code, message, { file })`
 *    一字不差；类型上失败体因此能安全地给调用方读 `file`。
 * 7. 动画池的 `filter` 加类型谓词（与 sleep.ts 同一写法）；`requirePet` / `captureHome` 里
 *    原来的 `Array.isArray(list)` 兜底按类型契约收敛成直接判空——`effectivePetList` 的返回
 *    类型已经保证是数组，运行时无可观察差异。
 * 8. `PetToolDefinition` / `ToolService` / `ToolInjectContext` 是本地最小契约：DSH 的 `tools`
 *    服务没有静态类型；`parameters` / `output` 按 JSON 原样透传（`Record<string, unknown>`）。
 * 9. 常量数值、日志文案、中文别名、动画名、时序（350 / 160 / 600 / 1100 / 80 / 500 / 350 ms…）、
 *    分支顺序、写入叶子的字段名（say / anim / position / throw / lock / sleep）全部逐字保留；
 *    "不占 lock""气泡 anim:false""兜底侧移必须跑""等起播""瞬移回家""到点确认"这些踩坑注释
 *    也原位保留。
 * 10. 三处"只为让 TS 收窄"的等价改写，输出一字不差：
 *     - `launched?.pid` 先取成 `launchedPid`（日志 / 庆祝等待 / 回报体共用同一个值）；
 *     - 聊天回调里用 `result.ok === true` 就地收窄（补丁区是 `const done = result && result.ok === true`
 *       再由 `done` 推断，`result?.code ?? 'UNKNOWN'` 一字未动）；
 *     - `typeof snap?.updatedAt === 'number'` 改成 `snap !== undefined && typeof snap.updatedAt === 'number'`，
 *       非有限时间戳与旧逻辑同为"不新鲜"，一样落回 previousPosition。
 */
