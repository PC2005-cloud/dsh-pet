/**
 * restart 纯函数测试：钉住「空白输出不算进程跑起来」的判定（#286）。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { helperOutputIsMeaningful, waitChildExitWithin } from './restart.ts';

describe('helperOutputIsMeaningful —— 空白输出不算「进程真的跑起来了」', () => {
  test('纯空白（Electron abort 前写的 \\r\\n）→ 不算输出', () => {
    assert.equal(helperOutputIsMeaningful('\r\n'), false);
  });

  test('只有空格与制表符 → 不算输出', () => {
    assert.equal(helperOutputIsMeaningful(' \t '), false);
  });

  test('有实际内容 → 算输出', () => {
    assert.equal(helperOutputIsMeaningful('[dsh-pet] helper booted'), true);
  });
});

/** 造一个只有 exit 事件与退出码的最小假子进程。 */
function fakeChild(exitCode: number | null = null): import('node:child_process').ChildProcess {
  return Object.assign(new EventEmitter(), {
    exitCode,
    signalCode: null,
  }) as unknown as import('node:child_process').ChildProcess;
}

describe('waitChildExitWithin —— 请退后等它自己退，不追加 SIGKILL 宽限', () => {
  test('已经退出 → 立即 resolve，不挂监听', async () => {
    const started = Date.now();
    await waitChildExitWithin(fakeChild(0), 1000);
    assert.ok(Date.now() - started < 50, '已退出的子进程应立即返回');
  });

  test('超时前退出 → 提前 resolve', async () => {
    const child = fakeChild();
    const started = Date.now();
    const waiting = waitChildExitWithin(child, 1000);
    setTimeout(() => child.emit('exit', 0, null), 30);
    await waiting;
    assert.ok(Date.now() - started < 500, '收到 exit 后不应再等满超时');
  });

  test('到点仍不退出 → 按时 resolve，不抛也不 kill', async () => {
    const started = Date.now();
    await waitChildExitWithin(fakeChild(), 120);
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 100 && elapsed < 600, `应约 120ms 返回，实际 ${elapsed}ms`);
  });
});
