/**
 * 把桌面宿主主窗口叫回前台：点系统通知、右键「打开软件」、点工作状态气泡都走这里。
 *
 * 宿主自己是后台进程，Windows 前台锁会拒绝它的 `SetForegroundWindow`；`show()` 对已可见窗口更是
 * 空操作，只有从最小化 `restore()` 才带得起来。所以这里不解协议、不碰窗口句柄，只做一件事：
 * 重新拉起宿主自己——第二实例拿不到单实例锁就退出，把 `second-instance` 交给主实例去
 * restore + show + focus。
 *
 * 不能让系统协议代劳：协议归属由注册表决定，内嵌 dsh 运行时的宿主会被投给真正注册了该协议的应用，
 * 点了自己的「打开软件」却弹出别人的窗口。
 * @module dsh-pet/src/host/reveal
 */
import { spawn } from 'node:child_process';
import { isDesktopHost } from './host-shape.ts';

/** 一次唤起尝试的结论：`revealed:false` 是结论不是异常，调用方一律按 200 处理。 */
export type RevealOutcome =
  { revealed: true; command: string } | { revealed: false; reason: 'not-desktop' | 'spawn-failed'; message?: string };

/** 记日志用的最小接口：`FileLogger` 满足它，测试替身也满足。 */
export interface RevealLogger {
  info?(message: string): void;
  warn?(message: string): void;
}

/**
 * 唤起用的命令：重新拉起宿主自己。
 *
 * `process.execPath` 就是宿主 exe——DSH 桌面应用与内嵌 dsh 运行时的宿主都指向各自的应用，
 * 所以不需要知道宿主叫什么，也不需要任何协议名。参数留空：接管聚焦的是主实例的单实例锁，
 * 不带参数最不容易被宿主当成「打开文件」。
 *
 * @param execPath - 当前进程的可执行文件路径（`process.execPath`）。
 * @returns 传给 `spawn` 的命令与参数。
 */
export function spawnSelfCommand(execPath: string): { command: string; args: string[] } {
  return { command: execPath, args: [] };
}

/**
 * 组装给子进程用的环境：去掉 `ELECTRON_RUN_AS_NODE`。
 *
 * 宿主自己就是被这个变量以纯 Node 模式拉起来的；透传下去，重新拉起的实例会以 node 模式跑、
 * 开不了窗口，然后立刻退出——唤起空转，连日志都没有（与 issue #63 同一个坑）。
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
 * 起子进程用的 spawn 选项。
 *
 * `detached: true` 不是可选项：跟着宿主继承控制台时，子进程绑在宿主的进程组上，宿主退出或被
 * 控制台信号扫到会把它一起带走，唤起就只成功一半。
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
 * 起一个进程，`spawn` 事件到达即算成功。
 *
 * 判定只看「进程起没起来」：真正把窗口提到前台的是主实例，子进程成功启动后自己会退出。
 *
 * @param spec - 命令与参数（{@link spawnSelfCommand} 的产物，测试也可传任意命令）。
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
      // unref 之后父进程不再等它：第二个实例发完 second-instance 就自己退出，与我们无关。
      child.unref();
      resolve({ revealed: true, command: spec.command });
    });
  });
}

/**
 * 把桌面宿主主窗口叫回前台。
 *
 * @param logger - 可选日志出口；只记结论，不刷屏。
 * @returns 唤起结论；非桌面宿主直接给 `not-desktop`，不 spawn 任何进程。
 */
export async function revealDesktopWindow(logger?: RevealLogger): Promise<RevealOutcome> {
  if (!isDesktopHost()) return { revealed: false, reason: 'not-desktop' };
  const outcome = await spawnOpener(spawnSelfCommand(process.execPath), logger);
  if (outcome.revealed) logger?.info?.(`[dsh-pet] 唤起桌面窗口：ok（${outcome.command}）`);
  return outcome;
}
