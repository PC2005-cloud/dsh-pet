/**
 * 把桌面宿主主窗口叫回前台：点系统通知、右键「打开软件」、点工作状态气泡都走这里。
 *
 * 宿主自己是后台进程，Windows 前台锁会拒绝它的 `SetForegroundWindow`；`show()` 对已可见窗口更是
 * 空操作，只有从最小化 `restore()` 才带得起来。唯一稳定的是把激活交回 shell：explorer 用
 * `ShellExecute` 打开 `<scheme>://open`，协议处理器即宿主自己，第二实例转给首实例 →
 * `focusPrimaryWindow()`，前台权限由 shell 转交。
 *
 * 协议名来自配置 `revealScheme`（默认 `dsh`）：协议归属由注册表决定，内嵌 dsh 运行时的宿主注册的是
 * 自己的协议，写错就会唤醒别人。
 * @module dsh-pet/src/host/reveal
 */
import { spawn } from 'node:child_process';
import { win32 } from 'node:path';
import { isDesktopHost } from './host-shape.ts';

/** 一次唤起尝试的结论：`revealed:false` 是结论不是异常，调用方一律按 200 处理。 */
export type RevealOutcome =
  { revealed: true; command: string } | { revealed: false; reason: 'not-desktop' | 'spawn-failed'; message?: string };

/** 记日志用的最小接口：`FileLogger` 满足它，测试替身也满足。 */
export interface RevealLogger {
  info?(message: string): void;
  warn?(message: string): void;
}

/** 唤起 URL：协议只表示「把主窗口叫回前台」，不带其它参数。 */
export function revealUrl(scheme: string): string {
  return `${scheme}://open`;
}

/**
 * 打开任意 URL 用到的平台命令。
 *
 * win32 只能是 explorer：`cmd /c start` 与 PowerShell 都是宿主的子进程，继承不到前台权限；
 * explorer 走 shell 的 `ShellExecute`，把请求交给已运行的 shell 处理。
 *
 * win32 必须给**绝对路径**：宿主的 PATH 未必含 `C:\Windows`（被启动器注入过的环境就是这样），
 * 按名字起会直接 `ENOENT`——唤起一次都不会发生，而且只表现为「点了没反应」。
 *
 * @param platform - `process.platform` 的取值。
 * @param url - 要交给系统 opener 的完整 URL。
 * @param systemRoot - Windows 目录；缺省取 `SystemRoot` / `WINDIR`，都没有才退回 `C:\Windows`。
 * @returns 可执行文件名与参数（URL 就是唯一参数）。
 */
export function openUrlCommand(
  platform: NodeJS.Platform,
  url: string,
  systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows',
): { command: string; args: string[] } {
  // win32 分支必须用 win32.join：语义上是 Windows 路径，拼在别的平台上跑测试也不能出现混合分隔符。
  if (platform === 'win32') return { command: win32.join(systemRoot, 'explorer.exe'), args: [url] };
  if (platform === 'darwin') return { command: 'open', args: [url] };
  return { command: 'xdg-open', args: [url] };
}

/**
 * 唤起 DSH 主窗口用到的平台命令。
 *
 * @param platform - `process.platform` 的取值。
 * @param scheme - 唤起协议名（配置 `revealScheme`）。
 * @param systemRoot - Windows 目录；缺省取 `SystemRoot` / `WINDIR`，都没有才退回 `C:\Windows`。
 * @returns 可执行文件名与参数（`<scheme>://open` 就是唯一参数）。
 */
export function revealCommand(
  platform: NodeJS.Platform,
  scheme: string,
  systemRoot?: string,
): { command: string; args: string[] } {
  return openUrlCommand(platform, revealUrl(scheme), systemRoot);
}

/**
 * 组装给子进程用的环境：去掉 `ELECTRON_RUN_AS_NODE`。
 *
 * 宿主自己就是被这个变量以纯 Node 模式拉起来的；透传下去，协议处理器（DSH 的 exe）会以 node 模式
 * 跑、开不了窗口，然后立刻退出——协议空转，连日志都没有（与 issue #63 同一个坑）。
 *
 * @param base - 起始环境（通常是 `process.env`）。
 * @returns 副本；`base` 本身不被修改。
 */
export function openerEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

/**
 * 起 opener 用的 spawn 选项。
 *
 * `detached: true` 不是可选项：explorer 只在**没有控制台**时才把参数当「协议打开」转发给已运行的
 * shell，跟着宿主继承控制台时它启动完就退，窗口一次都不会被叫醒。这与「PowerShell 不能 detached」
 * 不矛盾——那条是 `DETACHED_PROCESS` 撞上 `CREATE_NO_WINDOW` 让进程根本起不来，边界按子进程类型定。
 *
 * @param base - 起始环境（通常是 `process.env`）。
 * @returns 传给 `spawn` 的选项；`env` 已剔除 `ELECTRON_RUN_AS_NODE`。
 */
export function openerSpawnOptions(base: NodeJS.ProcessEnv): {
  stdio: 'ignore';
  windowsHide: true;
  detached: true;
  env: NodeJS.ProcessEnv;
} {
  return { stdio: 'ignore', windowsHide: true, detached: true, env: openerEnv(base) };
}

/**
 * 起一个进程去打开协议，`spawn` 事件到达即算成功。
 *
 * 判定只看「进程起没起来」：真正把窗口提到前台的是协议处理器与首实例，opener 成功启动后自己会退出。
 *
 * @param spec - 命令与参数（{@link revealCommand} 的产物，测试也可传任意命令）。
 * @param logger - 可选日志出口；只记失败。
 * @returns 唤起结论，永不 reject。
 */
export function spawnOpener(spec: { command: string; args: string[] }, logger?: RevealLogger): Promise<RevealOutcome> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(spec.command, spec.args, openerSpawnOptions(process.env));
    } catch (e: unknown) {
      resolve({ revealed: false, reason: 'spawn-failed', message: e instanceof Error ? e.message : String(e) });
      return;
    }
    child.once('error', (err) => {
      logger?.warn?.(`[dsh-pet] 唤起桌面窗口失败（${spec.command}）：${err.message}`);
      resolve({ revealed: false, reason: 'spawn-failed', message: err.message });
    });
    child.once('spawn', () => {
      // unref 之后父进程不再等它：explorer 会把请求转给 shell 再自己退出，与我们无关。
      child.unref();
      resolve({ revealed: true, command: spec.command });
    });
  });
}

/**
 * 把桌面宿主主窗口叫回前台。
 *
 * @param scheme - 唤起协议名（配置 `revealScheme`）；缺省时按 `dsh` 处理，不留「不唤起」的空档。
 * @param logger - 可选日志出口；只记结论，不刷屏。
 * @returns 唤起结论；非桌面宿主直接给 `not-desktop`，不 spawn 任何进程。
 */
export async function revealDesktopWindow(scheme: string | undefined, logger?: RevealLogger): Promise<RevealOutcome> {
  if (!isDesktopHost()) return { revealed: false, reason: 'not-desktop' };
  const outcome = await spawnOpener(revealCommand(process.platform, scheme || 'dsh'), logger);
  if (outcome.revealed) logger?.info?.(`[dsh-pet] 唤起桌面窗口：ok（${outcome.command}）`);
  return outcome;
}
