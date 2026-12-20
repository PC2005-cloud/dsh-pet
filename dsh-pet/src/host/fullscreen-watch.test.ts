/**
 * 桌面 Helper「全屏时隐藏桌宠」的探测器判定与源码守卫。
 *
 * 覆盖五块契约：
 *   ① 环境变量只在显式 `1` / `true` 时启用（缺省不启动，旧宿主与手动拉起不受影响）；
 *   ② 状态行解析只认 `state 0/1`，杂项输出忽略；
 *   ③ Windows 探测脚本是事件驱动（SetWinEventHook + 消息循环 + 去抖），没有任何周期检测轮询，
 *      且带齐 DPI awareness、最大化/全屏判定、父进程存活检查与不注入约束；
 *   ④ 探测器状态机：首次输出、重复去重、跨块切行、进程异常退出恢复显示、stop 后静默、debug 转发；
 *   ⑤ 源码守卫：main.js / windows.js / 宿主注入链与发布清单均已接线（漏一处就是「功能写了但不生效」）。
 *
 * 用 Node 内置 test runner（node:test），不引入任何 npm 依赖。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const helper = '../../runtime/electron-helper/';
const {
  FULLSCREEN_WATCH_DEBOUNCE_MS,
  buildWindowsWatchCommand,
  buildWindowsWatchScript,
  createFullscreenWatcher,
  hideOnFullscreenEnabledFromEnv,
  parseFullscreenStateLine,
} = require(helper + 'fullscreen-watch.js');

/** 包内文件源码（守卫用；相对 src/host/ 解析） */
const readSource = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('hideOnFullscreenEnabledFromEnv —— 只有显式 1/true 才开启', () => {
  test('缺省（undefined / 空串）关闭：旧宿主或手动拉起不改变行为', () => {
    assert.equal(hideOnFullscreenEnabledFromEnv(undefined), false);
    assert.equal(hideOnFullscreenEnabledFromEnv(''), false);
  });

  test("显式 '1' / 'true'：开启", () => {
    assert.equal(hideOnFullscreenEnabledFromEnv('1'), true);
    assert.equal(hideOnFullscreenEnabledFromEnv('true'), true);
  });

  test("显式 '0' / 'false' / 写坏的值：关闭（不会误启动）", () => {
    assert.equal(hideOnFullscreenEnabledFromEnv('0'), false);
    assert.equal(hideOnFullscreenEnabledFromEnv('false'), false);
    assert.equal(hideOnFullscreenEnabledFromEnv('yes'), false);
  });
});

describe('parseFullscreenStateLine —— 只认协议行', () => {
  test('state 1 / state 0（含空白与 CRLF 行尾）', () => {
    assert.equal(parseFullscreenStateLine('state 1'), true);
    assert.equal(parseFullscreenStateLine('state 0\r'), false);
    assert.equal(parseFullscreenStateLine('  state 1  '), true);
  });

  test('杂项输出 / 空值 / 非协议值返回 null', () => {
    assert.equal(parseFullscreenStateLine(''), null);
    assert.equal(parseFullscreenStateLine(undefined), null);
    assert.equal(parseFullscreenStateLine('state 2'), null);
    assert.equal(parseFullscreenStateLine('1'), null);
    assert.equal(parseFullscreenStateLine('#< CLIXML'), null);
  });
});

describe('buildWindowsWatchScript —— 事件钩子脚本内容与参数校验', () => {
  test('事件驱动：安装 WinEvent 钩子、消息循环、去抖与事件过滤，绑定 pid 与去抖间隔', () => {
    const script = buildWindowsWatchScript(4321, 250);
    for (const needle of [
      'SetWinEventHook',
      'WINEVENT_OUTOFCONTEXT',
      'EVENT_SYSTEM_FOREGROUND',
      'EVENT_OBJECT_LOCATIONCHANGE',
      'EVENT_OBJECT_STATECHANGE',
      'EVENT_SYSTEM_MINIMIZESTART',
      'EVENT_SYSTEM_MINIMIZEEND',
      'EVENT_SYSTEM_DESKTOPSWITCH',
      'OBJID_WINDOW',
      'CHILDID_SELF',
      'UnhookWinEvent',
      'GetMessage',
      'TranslateMessage',
      'DispatchMessage',
      'SetTimer',
      'ProcessAlive',
      'SetThreadDpiAwarenessContext',
      'SetProcessDPIAware',
      'GetWindowPlacement',
      'IsZoomed',
      'GetWindowLongPtr',
      'WS_CAPTION',
      'HasCaption',
      'maximized && HasCaption(hwnd)',
      'DwmGetWindowAttribute',
      'DWMWA_EXTENDED_FRAME_BOUNDS',
      'DWMWA_CLOAKED',
      'GetWindowRect',
      'GetMonitorInfo',
      'GetForegroundWindow',
      'MonitorFromWindow',
      'GetWindowThreadProcessId',
      '$ownPid = 4321',
      '$debounceMs = 250',
      'state ',
    ]) {
      assert.ok(script.includes(needle), `脚本缺少 ${needle}`);
    }
    // 忽略自己的窗口与桌面壳（点桌面时 WorkerW/Progman 铺满屏幕，不能当成全屏应用）
    assert.ok(script.includes('pid == ownPid'));
    assert.ok(script.includes('WorkerW') && script.includes('Progman'));
    assert.ok(script.includes('Shell_TrayWnd'));
    // 不再有周期的全屏检测轮询；也没有进程注入相关 API
    assert.ok(!script.includes('Start-Sleep'), '不得保留周期轮询（Start-Sleep）');
    assert.ok(!/pollMs|POLL_MS/.test(script), '脚本里不得再出现轮询间隔');
    assert.ok(!/SetWindowsHookEx|CreateRemoteThread|LoadLibrary/.test(script), '不得使用注入/全局 DLL 钩子');
    // PowerShell 本体注释必须是 #；内嵌 C# here-string 里的 // 注释不归 PowerShell 解析
    const psOnly = script.replace(/Add-Type -TypeDefinition @'[\s\S]*?'@/, '');
    assert.ok(!/^\s*\/\//m.test(psOnly), 'PowerShell 注释必须用 #；// 会被当成命令路径直接报错');
  });

  test('非法 pid / 去抖间隔显式抛错，不把异常值拼进脚本', () => {
    assert.throws(() => buildWindowsWatchScript(0), /ownPid/);
    assert.throws(() => buildWindowsWatchScript(-1), /ownPid/);
    assert.throws(() => buildWindowsWatchScript(Number.NaN), /ownPid/);
    assert.throws(() => buildWindowsWatchScript(1, 0), /debounceMs/);
    assert.throws(() => buildWindowsWatchScript(1, 1.5), /debounceMs/);
  });

  test('默认去抖间隔是合理正整数（不是轮询周期）', () => {
    assert.ok(Number.isInteger(FULLSCREEN_WATCH_DEBOUNCE_MS) && FULLSCREEN_WATCH_DEBOUNCE_MS > 0);
    assert.ok(FULLSCREEN_WATCH_DEBOUNCE_MS <= 200);
  });

  test('命令行载荷：压缩编码后低于 Windows 32K 上限，引导脚本可还原并执行', () => {
    const script = buildWindowsWatchScript(4321, 40);
    const encoded = buildWindowsWatchCommand(script);
    assert.ok(typeof encoded === 'string' && encoded.length > 0);
    assert.ok(encoded.length < 32000, `EncodedCommand 超长会被 Windows 拒绝（实际 ${encoded.length}）`);
    const bootstrap = Buffer.from(encoded, 'base64').toString('utf16le');
    assert.ok(bootstrap.includes('FromBase64String'));
    assert.ok(bootstrap.includes('GZipStream'));
    assert.ok(bootstrap.includes('Invoke-Expression'));
    assert.ok(bootstrap.includes('System.IO.Compression.CompressionMode'));
  });
});

/** 假子进程：EventEmitter + 可写 stdout/stderr + kill 记录。 */
interface FakeChild extends EventEmitter {
  stdout: EventEmitter & { setEncoding: () => void };
  stderr: EventEmitter & { setEncoding: () => void };
  killed: number;
  kill: () => void;
}
function fakeChild(): FakeChild {
  const proc = new EventEmitter() as FakeChild;
  proc.stdout = Object.assign(new EventEmitter(), { setEncoding: () => {} });
  proc.stderr = Object.assign(new EventEmitter(), { setEncoding: () => {} });
  proc.killed = 0;
  proc.kill = () => {
    proc.killed += 1;
  };
  return proc;
}

describe('createFullscreenWatcher —— 状态机', () => {
  test('非 win32（macOS / Linux）不支持：start 返回 false 且不拉起子进程', () => {
    for (const platform of ['darwin', 'linux']) {
      let spawned = 0;
      const watcher = createFullscreenWatcher({
        platform,
        spawnProcess: () => {
          spawned += 1;
          return fakeChild();
        },
      });
      assert.equal(watcher.supported, false, `${platform} 不得启用 Windows 事件钩子`);
      assert.equal(watcher.start(), false);
      assert.equal(spawned, 0, `${platform} 不得拉起 PowerShell`);
    }
  });

  test('Windows：解析跨块状态行、只在翻转时回调、异常退出恢复显示、stop 后静默', () => {
    const proc = fakeChild();
    const calls: boolean[] = [];
    const logs: string[] = [];
    const spawned: Array<{ command: string; args: string[]; options: Record<string, unknown> }> = [];
    const watcher = createFullscreenWatcher({
      platform: 'win32',
      onChange: (hidden: boolean) => calls.push(hidden),
      log: (message: string) => logs.push(message),
      spawnProcess: (command: string, args: string[], options: Record<string, unknown>) => {
        spawned.push({ command, args, options });
        return proc;
      },
    });
    assert.equal(watcher.supported, true);
    assert.equal(watcher.start(), true);
    assert.equal(spawned.length, 1, '只拉起一次');
    assert.equal(spawned[0].options.windowsHide, true);
    const encodedIndex = spawned[0].args.indexOf('-EncodedCommand');
    assert.ok(encodedIndex >= 0, '脚本必须经压缩后的 EncodedCommand 传递');
    const encodedPayload = spawned[0].args[encodedIndex + 1] ?? '';
    assert.ok(encodedPayload.length > 0 && encodedPayload.length < 32000, '命令行载荷必须低于 32K 上限');
    const bootstrap = Buffer.from(encodedPayload, 'base64').toString('utf16le');
    assert.ok(bootstrap.includes('Invoke-Expression'), '引导脚本应解压并执行内嵌探测脚本');
    assert.equal(watcher.start(), false, '已在运行时不重复启动');

    proc.stdout.emit('data', 'state 1\r\n');
    assert.deepEqual(calls, [true]);
    proc.stdout.emit('data', 'state 1\r\nstate 1\r\n');
    assert.deepEqual(calls, [true], '状态没翻转不重复回调');
    proc.stdout.emit('data', 'sta');
    proc.stdout.emit('data', 'te 0\n');
    assert.deepEqual(calls, [true, false], '跨块行也要正确拼接');
    proc.stdout.emit('data', 'garbage\nstate 1\n');
    assert.deepEqual(calls, [true, false, true]);

    // 探测进程意外退出：不能把宠物永远藏着
    proc.emit('exit', 1, null);
    assert.deepEqual(calls, [true, false, true, false]);
    assert.ok(
      logs.some((line) => line.includes('exited unexpectedly')),
      '异常退出要留日志',
    );

    // 进程已经退出：stop 不再碰已消失的子进程，后续事件也不得再触发回调/日志
    const logCount = logs.length;
    watcher.stop();
    proc.emit('exit', 0, null);
    assert.equal(calls.length, 4);
    assert.equal(logs.length, logCount);
    assert.equal(watcher.state(), false);
  });

  test('运行中 stop 会 kill 子进程并静默后续输出', () => {
    const proc = fakeChild();
    const calls: boolean[] = [];
    const watcher = createFullscreenWatcher({
      platform: 'win32',
      onChange: (hidden: boolean) => calls.push(hidden),
      spawnProcess: () => proc,
    });
    assert.equal(watcher.start(), true);
    watcher.stop();
    assert.equal(proc.killed, 1, 'stop 必须杀掉常驻 PowerShell，避免残留进程');
    proc.stdout.emit('data', 'state 1\n');
    proc.emit('exit', 0, null);
    assert.deepEqual(calls, [], 'stop 之后的输出与退出不再回调');
  });

  test('调试模式转发 stderr 诊断行；默认模式只留存尾部不刷日志', () => {
    const proc = fakeChild();
    const logs: string[] = [];
    const watcher = createFullscreenWatcher({
      platform: 'win32',
      onChange: () => {},
      log: (message: string) => logs.push(message),
      spawnProcess: () => proc,
    });
    assert.equal(watcher.start(), true);
    proc.stderr.emit('data', 'hwnd=0x1 state=1\n');
    assert.equal(logs.length, 0, '默认模式不转发诊断到日志');
    watcher.stop();

    const original = process.env.DSH_PET_FULLSCREEN_DEBUG;
    process.env.DSH_PET_FULLSCREEN_DEBUG = '1';
    try {
      const procDebug = fakeChild();
      const debugLogs: string[] = [];
      const debugWatcher = createFullscreenWatcher({
        platform: 'win32',
        onChange: () => {},
        log: (message: string) => debugLogs.push(message),
        spawnProcess: () => procDebug,
      });
      assert.equal(debugWatcher.start(), true);
      procDebug.stderr.emit('data', 'hwnd=0x1 class=Chrome_WidgetWin_1 state=1\n');
      assert.ok(debugLogs.some((line) => line.includes('fullscreen debug:') && line.includes('Chrome_WidgetWin_1')));
      debugWatcher.stop();
    } finally {
      if (original === undefined) delete process.env.DSH_PET_FULLSCREEN_DEBUG;
      else process.env.DSH_PET_FULLSCREEN_DEBUG = original;
    }
  });

  test('拉起失败（spawn 抛错）返回 false，不抛给主进程', () => {
    const logs: string[] = [];
    const watcher = createFullscreenWatcher({
      platform: 'win32',
      onChange: () => {},
      log: (message: string) => logs.push(message),
      spawnProcess: () => {
        throw new Error('powershell missing');
      },
    });
    assert.equal(watcher.start(), false);
    assert.ok(logs[0]?.includes('powershell missing'));
  });
});

describe('源码守卫 —— 探测器、窗口隐藏与宿主注入链必须在位', () => {
  test('main.js 接线：按开关启动、退出与宿主死亡时停掉', () => {
    const main = readSource(helper + 'main.js');
    assert.ok(/require\('\.\/fullscreen-watch\.js'\)/.test(main), 'main.js 必须加载 fullscreen-watch.js');
    assert.ok(/createFullscreenWatcher\(/.test(main), 'main.js 必须创建全屏隐藏探测器');
    assert.ok(/hideOnFullscreenEnabledFromEnv\(/.test(main), '开关判定必须复用模块函数');
    assert.ok(/syncFullscreenWatch\(\);/.test(main), '启动与重建时必须同步探测器');
    assert.ok(/stopFullscreenWatch\(\);/.test(main), '退出路径必须停掉探测器');
    assert.ok(/setHiddenForFullscreen\(/.test(main), '状态变化必须交给 windows 模块统一隐藏/恢复');
  });

  test('windows.js：隐藏状态由单一入口维护，新建窗口也继承', () => {
    const windows = readSource(helper + 'main/windows.js');
    assert.ok(/function setHiddenForFullscreen\(/.test(windows));
    assert.ok(/setHiddenForFullscreen,/.test(windows), '必须导出 setHiddenForFullscreen');
    assert.ok(
      /if \(!hiddenForFullscreen\) win\.showInactive\(\)/.test(windows),
      'ready-to-show 与兜底显示都要看隐藏状态',
    );
    assert.ok(/if \(next\) win\.hide\(\)/.test(windows) && /else win\.showInactive\(\)/.test(windows));
  });

  test('宿主注入链：spawn / sync / app 都传 DSH_PET_HIDE_ON_FULLSCREEN', () => {
    for (const rel of ['./plugin/desktop/spawn.ts', './plugin/desktop/sync.ts', '../app/main.ts']) {
      const source = readSource(rel);
      assert.ok(source.includes('DSH_PET_HIDE_ON_FULLSCREEN'), `${rel} 必须注入/更新全屏隐藏开关`);
      assert.ok(/[Hh]ideOnFullscreen/.test(source), `${rel} 必须读取配置里的 hideOnFullscreen`);
    }
  });

  test('prepack-check.js 的 required 含 fullscreen-watch.js（main.js require，缺了启动即崩）', () => {
    const source = readSource('../../scripts/prepack-check.js');
    assert.ok(
      /'runtime\/electron-helper\/fullscreen-watch\.js'/.test(source),
      '漏了它，npm 包里就少一个 main.js 必需的模块',
    );
  });
});
