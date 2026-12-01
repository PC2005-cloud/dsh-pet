/**
 * 桌面窗口唤起的契约测试：按平台选 opener、spawn 选项、失败归一化与路由语义。
 *
 * 这里守的是行为，不是源码文本：detached 与剥离 ELECTRON_RUN_AS_NODE 都是「起进程时用的选项」，
 * 直接断言选项对象就够，不必去读文件的字符。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { win32 } from 'node:path';
import {
  openerEnv,
  openerSpawnOptions,
  REVEAL_URL,
  revealCommand,
  revealDesktopWindow,
  spawnOpener,
  type RevealLogger,
} from './reveal.ts';
import { handleRevealRoutes } from './routes/reveal.ts';
import type { PetRouteDeps, RouteInput } from './routes/types.ts';

/** 记日志的替身：只收集，不输出。 */
function recordingLogger(): { logger: RevealLogger; info: string[]; warn: string[] } {
  const info: string[] = [];
  const warn: string[] = [];
  return { logger: { info: (m: string) => info.push(m), warn: (m: string) => warn.push(m) }, info, warn };
}

/** 只带 log 的最小 deps：/reveal 用不到别的东西。 */
function depsWith(log: RevealLogger): PetRouteDeps {
  return { log } as unknown as PetRouteDeps;
}

/** 构造一次路由输入。 */
function input(rest: string, method: string): RouteInput {
  return { url: new URL(`http://127.0.0.1/dsh-pet-7340/${rest}`), rest, method };
}

describe('revealCommand —— 按平台选 opener', () => {
  test('win32 用 Windows 目录下的绝对路径（宿主 PATH 未必含 C:\\Windows）', () => {
    assert.deepEqual(revealCommand('win32', 'C:\\Windows'), {
      command: 'C:\\Windows\\explorer.exe',
      args: [REVEAL_URL],
    });
  });

  test('win32 缺省回落 SystemRoot，且必须是绝对路径（按名字起会 ENOENT）', () => {
    const { command } = revealCommand('win32');
    // 断言 win32 语义：在 Linux 上跑契约测试时，POSIX 的 isAbsolute/basename 不认反斜杠路径
    assert.ok(win32.isAbsolute(command), `必须给绝对路径，否则 spawn 直接 ENOENT：${command}`);
    assert.equal(win32.basename(command), 'explorer.exe');
  });

  test('darwin 走 open、其余平台走 xdg-open', () => {
    assert.deepEqual(revealCommand('darwin'), { command: 'open', args: [REVEAL_URL] });
    assert.deepEqual(revealCommand('linux'), { command: 'xdg-open', args: [REVEAL_URL] });
  });

  test('协议 URL 就是桌面端的 focusPrimaryWindow 入口', () => {
    assert.equal(REVEAL_URL, 'dsh://open');
  });

  test('任何平台都不会去起 cmd 或 PowerShell：它们继承不到前台权限', () => {
    const allowed = ['explorer.exe', 'open', 'xdg-open'];
    for (const platform of ['win32', 'darwin', 'linux', 'freebsd'] as NodeJS.Platform[]) {
      const { command } = revealCommand(platform);
      // 用 win32.basename：win32 分支给的是反斜杠路径，POSIX basename 会把整串当文件名
      assert.ok(allowed.includes(win32.basename(command)), `${platform} 给出了非白名单 opener：${command}`);
    }
  });
});

describe('openerEnv —— 不能把宿主的纯 Node 模式透传下去', () => {
  test('删掉 ELECTRON_RUN_AS_NODE，其余原样保留', () => {
    const env = openerEnv({ ELECTRON_RUN_AS_NODE: '1', PATH: 'x', DSH_HOME: 'y' });
    assert.equal('ELECTRON_RUN_AS_NODE' in env, false);
    assert.equal(env.PATH, 'x');
    assert.equal(env.DSH_HOME, 'y');
  });

  test('不修改入参对象', () => {
    const base: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' };
    openerEnv(base);
    assert.equal(base.ELECTRON_RUN_AS_NODE, '1');
  });
});

describe('openerSpawnOptions —— 起 opener 的 spawn 选项', () => {
  test('必须 detached 起：继承控制台时 explorer 不转发协议', () => {
    const options = openerSpawnOptions({ PATH: 'x' });
    assert.equal(options.detached, true);
    assert.equal(options.stdio, 'ignore');
    assert.equal(options.windowsHide, true);
  });

  test('选项里的环境同样已剔除 ELECTRON_RUN_AS_NODE', () => {
    const options = openerSpawnOptions({ ELECTRON_RUN_AS_NODE: '1', PATH: 'x' });
    assert.equal('ELECTRON_RUN_AS_NODE' in options.env, false);
    assert.equal(options.env.PATH, 'x');
  });
});

describe('spawnOpener —— 只看 spawn 事件', () => {
  test('进程起得来就算成功', async () => {
    const outcome = await spawnOpener({ command: process.execPath, args: ['-e', '0'] });
    assert.equal(outcome.revealed, true);
    if (outcome.revealed) assert.equal(outcome.command, process.execPath);
  });

  test('命令不存在时给出 spawn-failed 而不是抛异常', async () => {
    const rec = recordingLogger();
    const outcome = await spawnOpener({ command: 'dsh-pet-no-such-command-xyz', args: [] }, rec.logger);
    assert.equal(outcome.revealed, false);
    if (!outcome.revealed) assert.equal(outcome.reason, 'spawn-failed');
    assert.equal(rec.warn.length, 1);
  });
});

describe('revealDesktopWindow —— 非桌面宿主不 spawn', () => {
  test('dsh web 直接给 not-desktop', async () => {
    const outcome = await revealDesktopWindow();
    assert.equal(outcome.revealed, false);
    if (!outcome.revealed) assert.equal(outcome.reason, 'not-desktop');
  });
});

describe('POST /reveal —— 路由契约', () => {
  test('未命中别的 rest 时不下结论', async () => {
    assert.equal(await handleRevealRoutes(depsWith(recordingLogger().logger), input('state', 'POST')), undefined);
  });

  test('只有 POST：GET 回 405', async () => {
    const result = await handleRevealRoutes(depsWith(recordingLogger().logger), input('reveal', 'GET'));
    assert.equal(result?.kind, 'json');
    if (result?.kind === 'json') assert.equal(result.status, 405);
  });

  test('非桌面宿主回 200 + revealed:false（结论不是协议错误）', async () => {
    const result = await handleRevealRoutes(depsWith(recordingLogger().logger), input('reveal', 'POST'));
    assert.equal(result?.kind, 'json');
    if (result?.kind === 'json') {
      assert.equal(result.status, 200);
      assert.deepEqual(result.obj, { revealed: false, reason: 'not-desktop' });
    }
  });
});
