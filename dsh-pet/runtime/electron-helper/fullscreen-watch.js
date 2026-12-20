'use strict';
/**
 * 桌面 Helper 全屏隐藏：前台窗口进入真正全屏时隐藏全部宠物窗口，恢复普通窗口后重新显示
 * （普通的最大化窗口不算全屏——任务栏设为自动隐藏时最大化窗口也会铺满整块屏幕，不能据此隐藏）。
 *
 * 只负责「识别 + 通知状态变化」，不直接碰 Electron 窗口：隐藏/恢复由 main/windows.js 的
 * setHiddenForFullscreen 统一处理（新窗口创建时也要继承当前状态）。
 *
 * Windows 走常驻 PowerShell + 内嵌 C#：不引入原生模块，也不向系统进程注入任何代码。
 * 内嵌 C# 通过 `SetWinEventHook`（`WINEVENT_OUTOFCONTEXT`）订阅系统窗口事件（前台切换、顶层窗口
 * 位置/状态变化、最小化/恢复、虚拟桌面切换），在事件回调里判定当前前台窗口是否真正全屏；
 * 只在状态翻转时写一行 `state 0/1` 到 stdout。启动时做一次初始评估；运行期间没有周期轮询
 * （只有事件到达后的 40ms 去抖定时器和父进程存活检查定时器）。父进程退出（含被强杀）时自行结束。
 *
 * 判定使用 per-monitor DPI aware 坐标：`GetWindowPlacement`/`IsZoomed` + 窗口样式识别普通最大化
 * （带标题栏的最大化窗口直接视为未全屏），`DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)`
 * （失败回落 `GetWindowRect`）对 `GetMonitorInfo.rcMonitor` 判定无标题栏全屏——这是缩放屏
 * （125%/150%）下 Chrome/Edge 的 B 站、抖音等浏览器 HTML5 视频全屏能正确隐藏的关键。
 *
 * 环境变量 DSH_PET_HIDE_ON_FULLSCREEN 由宿主按配置注入；缺省不启动（旧宿主 / 手动拉起不改变行为）。
 * DSH_PET_FULLSCREEN_DEBUG=1 时把前台窗口几何诊断写到 stderr（经 JS 侧 log 转发）。
 * 注意：部分安全软件（如火绒）可能把系统级窗口事件订阅（SetWinEventHook）与 PowerShell 探测进程
 * 提示为「试图修改/监控系统进程」；本模块不注入或改写任何进程，只订阅系统窗口事件并读取窗口状态，
 * 可在安全软件中放行，或关闭 hideOnFullscreen。
 * 其它平台暂不支持，start() 返回 false，不产生任何副作用。
 * @module dsh-pet/runtime/electron-helper/fullscreen-watch
 */
const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

/** 事件去抖间隔（ms）：窗口拖动/缩放会连发多次 LOCATIONCHANGE，合并成一次判定；不是轮询周期 */
const FULLSCREEN_WATCH_DEBOUNCE_MS = 40;

/** 状态行协议：PowerShell 脚本输出 `state 0` / `state 1` */
const STATE_LINE = /^state\s+([01])$/;

/**
 * 宿主注入的全屏隐藏开关（DSH_PET_HIDE_ON_FULLSCREEN）：只有显式 `1` / `true` 才开启。
 * 缺省关闭：配置默认值由宿主填好并显式注入，手写/旧宿主不注入时保持原行为。
 *
 * @param raw - 环境变量原始值。
 * @returns 是否启用全屏隐藏。
 */
function hideOnFullscreenEnabledFromEnv(raw) {
  return raw === '1' || raw === 'true';
}

/**
 * 解析一行状态输出。
 *
 * @param line - PowerShell stdout 的一行（可带尾随空白）。
 * @returns 全屏隐藏状态；不是协议行时返回 null（忽略杂项输出）。
 */
function parseFullscreenStateLine(line) {
  const match = STATE_LINE.exec(String(line ?? '').trim());
  return match ? match[1] === '1' : null;
}

/**
 * 取 Windows PowerShell 可执行文件路径。
 *
 * @returns 存在的系统 PowerShell 绝对路径；找不到时返回 `powershell.exe` 交给 PATH 解析。
 */
function windowsPowerShellPath() {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const full = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return existsSync(full) ? full : 'powershell.exe';
}

/**
 * 构造 Windows 前台窗口事件探测脚本（PowerShell + 内嵌 C# P/Invoke）。
 *
 * 机制：
 *   · 安装 `SetWinEventHook`（`WINEVENT_OUTOFCONTEXT`）订阅 EVENT_SYSTEM_FOREGROUND、
 *     EVENT_OBJECT_LOCATIONCHANGE、EVENT_OBJECT_STATECHANGE、EVENT_SYSTEM_MINIMIZESTART/END、
 *     EVENT_SYSTEM_DESKTOPSWITCH；
 *   · 回调只做事件过滤（LOCATION/STATE 只看前台顶层窗口 idObject=OBJID_WINDOW/idChild=CHILDID_SELF），
 *     通过 40ms 的一次性定时器合并事件后重算状态；没有周期性检测循环；
 *   · 判定：先启用 per-monitor DPI aware；排除自己/父 Helper、桌面壳与任务栏、最小化、不可见、
 *     cloaked；带标题栏的普通最大化窗口不算全屏（避免任务栏自动隐藏时误判）；
 *     无标题栏的最大化窗口（部分无边框全屏）或非最大化但可见边界（DWM extended frame bounds，失败
 *     回落 GetWindowRect）覆盖所在显示器 rcMonitor（容差 2 物理像素）→ 隐藏；
 *   · 启动时立即评估一次；父进程存活检查每 1s 一次（只用于退出清理，不用于全屏检测）；
 *   · 只在状态翻转时输出 `state 0/1`；debug 参数为 true 时把几何诊断写到 stderr。
 * 只读窗口状态，不移动/不抢焦点、不注入任何其它进程。
 *
 * @param ownPid - 父 Helper 进程 pid（忽略其窗口；必须为正整数）。
 * @param debounceMs - 事件去抖间隔（正整数毫秒；不是轮询周期）。
 * @returns 生成 PowerShell 脚本原文（由 buildWindowsWatchCommand 压缩编码后执行）。
 */
function buildWindowsWatchScript(ownPid = process.pid, debounceMs = FULLSCREEN_WATCH_DEBOUNCE_MS) {
  const pid = Number(ownPid);
  const debounce = Number(debounceMs);
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('ownPid must be a positive integer');
  if (!Number.isInteger(debounce) || debounce <= 0) throw new Error('debounceMs must be a positive integer');
  return `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class DshPetFullscreenWatch {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)]
  public struct WINDOWPLACEMENT { public int length; public int flags; public int showCmd; public POINT ptMinPosition; public POINT ptMaxPosition; public RECT rcNormalPosition; }
  [StructLayout(LayoutKind.Sequential)]
  public struct MSG { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }

  public delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

  const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
  const uint EVENT_SYSTEM_MINIMIZESTART = 0x0016;
  const uint EVENT_SYSTEM_MINIMIZEEND = 0x0017;
  const uint EVENT_SYSTEM_DESKTOPSWITCH = 0x0020;
  const uint EVENT_OBJECT_STATECHANGE = 0x800A;
  const uint EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
  const uint WINEVENT_OUTOFCONTEXT = 0x0000;
  const int OBJID_WINDOW = 0;
  const int CHILDID_SELF = 0;
  const uint WM_TIMER = 0x0113;
  const uint PM_REMOVE = 0x0001;
  const int TIMER_DEBOUNCE = 1;
  const int TIMER_LIVENESS = 2;
  const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
  const int DWMWA_CLOAKED = 14;
  const int GWL_STYLE = -16;
  const long WS_CAPTION = 0x00C00000L;

  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT placement);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO info);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmGetWindowAttributeRect(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmGetWindowAttributeInt(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);
  [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hWinEventHook);
  [DllImport("user32.dll", EntryPoint = "GetMessageW")] static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
  [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG lpMsg);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG lpMsg);
  [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr hWnd, UIntPtr nIDEvent, uint uElapse, IntPtr lpTimerFunc);
  [DllImport("user32.dll")] static extern bool KillTimer(IntPtr hWnd, UIntPtr uIDEvent);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern IntPtr CreateWindowEx(uint exStyle, string className, string windowName, uint style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
  [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpiContext);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  static uint ownPid;
  static uint selfPid;
  static uint debounceDelay;
  static bool debug;
  static int lastState = -1;
  static string lastDiag = "";
  static IntPtr msgWindow = IntPtr.Zero;
  static bool debounceArmed = false;
  static WinEventDelegate procDelegate;
  static IntPtr hookForeground = IntPtr.Zero;
  static IntPtr hookLocation = IntPtr.Zero;
  static IntPtr hookState = IntPtr.Zero;
  static IntPtr hookMinStart = IntPtr.Zero;
  static IntPtr hookMinEnd = IntPtr.Zero;
  static IntPtr hookDesktop = IntPtr.Zero;

  static void EnableDpiAwareness() {
    try {
      if (SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero) return;
    } catch {
    }
    try { SetProcessDPIAware(); } catch { }
  }

  static bool ProcessAlive(uint pid) {
    try {
      using (System.Diagnostics.Process p = System.Diagnostics.Process.GetProcessById((int)pid)) {
        return !p.HasExited;
      }
    } catch {
      return false;
    }
  }

  static string ClassNameOf(IntPtr hwnd) {
    StringBuilder sb = new StringBuilder(64);
    GetClassName(hwnd, sb, sb.Capacity);
    return sb.ToString();
  }

  static string RectText(RECT r) {
    return r.Left + "," + r.Top + "," + r.Right + "," + r.Bottom;
  }

  static bool HasCaption(IntPtr hwnd) {
    long style = GetWindowLongPtr(hwnd, GWL_STYLE).ToInt64();
    return (style & WS_CAPTION) == WS_CAPTION;
  }

  static bool IsExcluded(uint pid, IntPtr hwnd) {
    if (pid == ownPid || pid == selfPid) return true;
    if (hwnd == GetShellWindow()) return true;
    string cls = ClassNameOf(hwnd);
    return cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd";
  }

  static int ComputeState() {
    IntPtr hwnd = GetForegroundWindow();
    if (hwnd == IntPtr.Zero || !IsWindow(hwnd) || !IsWindowVisible(hwnd)) return 0;
    uint pid;
    GetWindowThreadProcessId(hwnd, out pid);
    if (IsExcluded(pid, hwnd)) return 0;
    if (IsIconic(hwnd)) return 0;
    WINDOWPLACEMENT wp = new WINDOWPLACEMENT();
    wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
    bool maximized = false;
    if (GetWindowPlacement(hwnd, ref wp)) {
      if (wp.showCmd == 2 || wp.showCmd == 6 || wp.showCmd == 7) return 0;
      if (wp.showCmd == 3) maximized = true;
    }
    if (IsZoomed(hwnd)) maximized = true;
    // 普通最大化窗口（带标题栏）不算全屏：任务栏设为自动隐藏时，最大化窗口同样会铺满整块显示器，
    // 若按矩形覆盖判定会把随便一个最大化的浏览器/资源管理器都当成全屏，桌宠整天躲起来。
    // 只排除「带标题栏的最大化」：无边框最大化（部分全屏游戏）仍走下面的覆盖判定。
    if (maximized && HasCaption(hwnd)) return 0;
    int cloaked = 0;
    if (DwmGetWindowAttributeInt(hwnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0) return 0;
    RECT frame = new RECT();
    bool gotFrame = DwmGetWindowAttributeRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out frame, Marshal.SizeOf(typeof(RECT))) == 0;
    if (!gotFrame) {
      if (!GetWindowRect(hwnd, out frame)) return 0;
    }
    IntPtr monitor = MonitorFromWindow(hwnd, 2);
    MONITORINFO mi = new MONITORINFO();
    mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(monitor, ref mi)) return 0;
    int tol = 2;
    if (frame.Left <= mi.rcMonitor.Left + tol && frame.Top <= mi.rcMonitor.Top + tol &&
        frame.Right >= mi.rcMonitor.Right - tol && frame.Bottom >= mi.rcMonitor.Bottom - tol) return 1;
    return 0;
  }

  static string Describe() {
    IntPtr hwnd = GetForegroundWindow();
    if (hwnd == IntPtr.Zero) return "hwnd=0 state=0";
    uint pid;
    GetWindowThreadProcessId(hwnd, out pid);
    string cls = ClassNameOf(hwnd);
    WINDOWPLACEMENT wp = new WINDOWPLACEMENT();
    wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
    bool wpOk = GetWindowPlacement(hwnd, ref wp);
    RECT wr = new RECT();
    bool wrOk = GetWindowRect(hwnd, out wr);
    RECT dwm = new RECT();
    int dwmHr = DwmGetWindowAttributeRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out dwm, Marshal.SizeOf(typeof(RECT)));
    int cloaked = 0;
    int cloakHr = DwmGetWindowAttributeInt(hwnd, DWMWA_CLOAKED, out cloaked, sizeof(int));
    IntPtr monitor = MonitorFromWindow(hwnd, 2);
    MONITORINFO mi = new MONITORINFO();
    mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    bool miOk = GetMonitorInfo(monitor, ref mi);
    int state = ComputeState();
    long style = GetWindowLongPtr(hwnd, GWL_STYLE).ToInt64();
    return string.Format("hwnd=0x{0:X} class={1} pid={2} showCmd={3} zoom={4} iconic={5} visible={6} caption={7} style=0x{8:X} rectOk={9} rect={10} dwmHr={11} dwm={12} cloaked={13} cloakHr={14} monOk={15} mon={16} state={17}",
      hwnd.ToInt64(), cls, pid, wpOk ? wp.showCmd : -1, IsZoomed(hwnd), IsIconic(hwnd), IsWindowVisible(hwnd), HasCaption(hwnd), style, wrOk,
      wrOk ? RectText(wr) : "none", dwmHr, dwmHr == 0 ? RectText(dwm) : "none", cloaked, cloakHr, miOk,
      miOk ? RectText(mi.rcMonitor) : "none", state);
  }

  static void Evaluate() {
    int state = ComputeState();
    if (state != lastState) {
      lastState = state;
      Console.Out.WriteLine("state " + state);
      Console.Out.Flush();
    }
    if (debug) {
      string diag = Describe();
      if (diag != lastDiag) {
        lastDiag = diag;
        Console.Error.WriteLine(diag);
        Console.Error.Flush();
      }
    }
  }

  static void ArmEvaluate() {
    if (debounceArmed) return;
    debounceArmed = true;
    if (SetTimer(msgWindow, new UIntPtr((uint)TIMER_DEBOUNCE), debounceDelay, IntPtr.Zero) == UIntPtr.Zero) {
      debounceArmed = false;
      Evaluate();
    }
  }

  static void WinEventProc(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime) {
    try {
      if (eventType == EVENT_SYSTEM_FOREGROUND || eventType == EVENT_SYSTEM_MINIMIZESTART ||
          eventType == EVENT_SYSTEM_MINIMIZEEND || eventType == EVENT_SYSTEM_DESKTOPSWITCH) {
        ArmEvaluate();
        return;
      }
      if (eventType == EVENT_OBJECT_LOCATIONCHANGE || eventType == EVENT_OBJECT_STATECHANGE) {
        if (idObject != OBJID_WINDOW || idChild != CHILDID_SELF) return;
        IntPtr fg = GetForegroundWindow();
        if (hwnd == IntPtr.Zero || hwnd != fg) return;
        ArmEvaluate();
      }
    } catch {
    }
  }

  static void Cleanup() {
    if (hookForeground != IntPtr.Zero) { UnhookWinEvent(hookForeground); hookForeground = IntPtr.Zero; }
    if (hookLocation != IntPtr.Zero) { UnhookWinEvent(hookLocation); hookLocation = IntPtr.Zero; }
    if (hookState != IntPtr.Zero) { UnhookWinEvent(hookState); hookState = IntPtr.Zero; }
    if (hookMinStart != IntPtr.Zero) { UnhookWinEvent(hookMinStart); hookMinStart = IntPtr.Zero; }
    if (hookMinEnd != IntPtr.Zero) { UnhookWinEvent(hookMinEnd); hookMinEnd = IntPtr.Zero; }
    if (hookDesktop != IntPtr.Zero) { UnhookWinEvent(hookDesktop); hookDesktop = IntPtr.Zero; }
    if (msgWindow != IntPtr.Zero) {
      KillTimer(msgWindow, new UIntPtr((uint)TIMER_DEBOUNCE));
      KillTimer(msgWindow, new UIntPtr((uint)TIMER_LIVENESS));
      DestroyWindow(msgWindow);
      msgWindow = IntPtr.Zero;
    }
  }

  public static int Run(uint parentPid, uint debounceMs, bool debugEnabled) {
    ownPid = parentPid;
    selfPid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
    debounceDelay = debounceMs;
    debug = debugEnabled;
    EnableDpiAwareness();
    msgWindow = CreateWindowEx(0, "STATIC", "DshPetFullscreenWatch", 0, 0, 0, 0, 0, new IntPtr(-3), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    if (msgWindow == IntPtr.Zero) return 2;
    procDelegate = new WinEventDelegate(WinEventProc);
    hookForeground = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
    hookLocation = SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
    hookState = SetWinEventHook(EVENT_OBJECT_STATECHANGE, EVENT_OBJECT_STATECHANGE, IntPtr.Zero, procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
    hookMinStart = SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZESTART, IntPtr.Zero, procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
    hookMinEnd = SetWinEventHook(EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZEEND, IntPtr.Zero, procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
    hookDesktop = SetWinEventHook(EVENT_SYSTEM_DESKTOPSWITCH, EVENT_SYSTEM_DESKTOPSWITCH, IntPtr.Zero, procDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
    if (hookForeground == IntPtr.Zero || hookLocation == IntPtr.Zero || hookState == IntPtr.Zero ||
        hookMinStart == IntPtr.Zero || hookMinEnd == IntPtr.Zero || hookDesktop == IntPtr.Zero) {
      Cleanup();
      return 3;
    }
    SetTimer(msgWindow, new UIntPtr((uint)TIMER_LIVENESS), 1000, IntPtr.Zero);
    Evaluate();
    try {
      while (true) {
        MSG msg;
        int ret = GetMessage(out msg, IntPtr.Zero, 0, 0);
        if (ret <= 0) break;
        if (msg.message == WM_TIMER && msg.hwnd == msgWindow) {
          uint id = (uint)msg.wParam.ToUInt64();
          if (id == (uint)TIMER_DEBOUNCE) {
            debounceArmed = false;
            KillTimer(msgWindow, new UIntPtr((uint)TIMER_DEBOUNCE));
            Evaluate();
            continue;
          }
          if (id == (uint)TIMER_LIVENESS) {
            if (!ProcessAlive(ownPid)) break;
            continue;
          }
        }
        TranslateMessage(ref msg);
        DispatchMessage(ref msg);
      }
    } finally {
      Cleanup();
    }
    return 0;
  }
}
'@
$ownPid = ${pid}
$debounceMs = ${debounce}
$debug = $env:DSH_PET_FULLSCREEN_DEBUG -eq '1'
$exitCode = [DshPetFullscreenWatch]::Run([uint32]$ownPid, [uint32]$debounceMs, $debug)
exit $exitCode
`;
}

/**
 * 把生成的探测脚本压缩后编码成 PowerShell `-EncodedCommand` 参数。
 *
 * 事件钩子脚本（内嵌 C#）约 14KB，直接 UTF-16LE base64 会超过 Windows 命令行 32K 上限；
 * 先 gzip 压到约 3.5KB 再 base64，由一段很小的引导脚本解压后 `Invoke-Expression` 执行。
 * 不落临时文件，也不受父进程被强杀后残留文件影响。
 *
 * @param script - {@link buildWindowsWatchScript} 的输出。
 * @returns 交给 PowerShell `-EncodedCommand` 的 base64 字符串。
 */
function buildWindowsWatchCommand(script) {
  const payload = zlib.gzipSync(Buffer.from(String(script), 'utf8')).toString('base64');
  const bootstrap = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$bytes = [Convert]::FromBase64String('${payload}')
$ms = New-Object System.IO.MemoryStream
$ms.Write($bytes, 0, $bytes.Length)
$ms.Position = 0
$gz = New-Object System.IO.Compression.GZipStream($ms, [System.IO.Compression.CompressionMode]::Decompress)
$sr = New-Object System.IO.StreamReader($gz, [System.Text.Encoding]::UTF8)
$text = $sr.ReadToEnd()
$sr.Dispose()
$gz.Dispose()
$ms.Dispose()
Invoke-Expression $text
`;
  return Buffer.from(bootstrap, 'utf16le').toString('base64');
}

/**
 * 创建全屏隐藏探测器。
 *
 * @param options.platform - 平台（默认 process.platform）；目前仅 `win32` 支持。
 * @param options.onChange - 状态翻转回调（true = 隐藏桌面宠物，false = 恢复显示）。
 * @param options.log - 诊断日志出口（单参数字符串；失败不抛）。
 * @param options.spawnProcess - 进程工厂（测试注入替身；默认 child_process.spawn）。
 * @param options.debounceMs - 事件去抖间隔（默认 FULLSCREEN_WATCH_DEBOUNCE_MS）。
 * @returns `{ supported, start, stop, state }`。
 */
function createFullscreenWatcher(options = {}) {
  const {
    platform = process.platform,
    onChange,
    log = () => {},
    spawnProcess = spawn,
    debounceMs = FULLSCREEN_WATCH_DEBOUNCE_MS,
  } = options;
  const debug = process.env.DSH_PET_FULLSCREEN_DEBUG === '1';
  let child = null;
  let stopped = false;
  let lastState = null;
  let stderrTail = '';

  const emit = (hidden) => {
    if (lastState === hidden) return;
    lastState = hidden;
    try {
      onChange(hidden);
    } catch (error) {
      log('fullscreen watcher onChange failed: ' + (error && error.message ? error.message : String(error)));
    }
  };

  const handleLine = (line) => {
    const state = parseFullscreenStateLine(line);
    if (state !== null) emit(state);
  };

  function start() {
    if (platform !== 'win32' || child || stopped) return false;
    const script = buildWindowsWatchScript(process.pid, debounceMs);
    const encoded = buildWindowsWatchCommand(script);
    let proc;
    try {
      proc = spawnProcess(
        windowsPowerShellPath(),
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-EncodedCommand',
          encoded,
        ],
        {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
    } catch (error) {
      log('failed to start fullscreen watcher: ' + (error && error.message ? error.message : String(error)));
      return false;
    }
    child = proc;
    let buffered = '';
    proc.stdout?.setEncoding?.('utf8');
    proc.stdout?.on?.('data', (chunk) => {
      if (stopped) return;
      buffered += String(chunk);
      let index;
      while ((index = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, index);
        buffered = buffered.slice(index + 1);
        handleLine(line);
      }
      // 异常输出不换行时别无限累积
      if (buffered.length > 4096) buffered = buffered.slice(-1024);
    });
    proc.stderr?.setEncoding?.('utf8');
    let stderrLines = '';
    proc.stderr?.on?.('data', (chunk) => {
      if (stopped) return;
      const text = String(chunk);
      stderrTail = (stderrTail + text).slice(-1000);
      if (!debug) return;
      stderrLines += text;
      let index;
      while ((index = stderrLines.indexOf('\n')) >= 0) {
        const line = stderrLines.slice(0, index).trim();
        stderrLines = stderrLines.slice(index + 1);
        if (line) log('fullscreen debug: ' + line);
      }
    });
    proc.on?.('error', (error) => {
      if (child === proc) child = null;
      log('fullscreen watcher failed: ' + (error && error.message ? error.message : String(error)));
      if (lastState === true) emit(false);
    });
    proc.on?.('exit', (code, signal) => {
      if (child === proc) child = null;
      if (stopped) return;
      const tail = stderrTail.trim().slice(-240);
      log(
        `fullscreen watcher exited unexpectedly (code=${code ?? 'null'}${signal ? `, signal=${signal}` : ''})` +
          (tail ? ` stderr=${tail}` : ''),
      );
      // 探测进程没了就无法知道前台状态：宁可把宠物放出来，也不能让窗口永远藏着
      if (lastState === true) emit(false);
    });
    return true;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    const proc = child;
    child = null;
    if (!proc) return;
    try {
      proc.stdout?.removeAllListeners?.();
      proc.stderr?.removeAllListeners?.();
      proc.removeAllListeners?.();
      proc.kill?.();
    } catch {
      /* 退出路径不抛 */
    }
  }

  return {
    supported: platform === 'win32',
    start,
    stop,
    state: () => lastState,
  };
}

module.exports = {
  FULLSCREEN_WATCH_DEBOUNCE_MS,
  buildWindowsWatchCommand,
  buildWindowsWatchScript,
  createFullscreenWatcher,
  hideOnFullscreenEnabledFromEnv,
  parseFullscreenStateLine,
};
