/**
 * 宿主形态判定的单元测试：`process.versions.electron` 是两种宿主唯一可靠的分界。
 *
 * 拿 `process.versions.node` 判会两边都真——桌面应用正被 `ELECTRON_RUN_AS_NODE` 跑成纯 Node。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { isDesktopHost } from './host-shape.ts';

/** 装上 electron 版本号再跑，等价于「这一进程是桌面应用」；跑完删掉，不留给后面的用例。 */
function withElectron<T>(fn: () => T): T {
  Object.defineProperty(process.versions, 'electron', { value: '44.7.0', configurable: true, writable: true });
  try {
    return fn();
  } finally {
    delete (process.versions as unknown as Record<string, unknown>).electron;
  }
}

describe('isDesktopHost —— 宿主形态', () => {
  test('纯 Node（dsh web / 独立模式）判为 false', () => {
    assert.equal(isDesktopHost(), false);
  });

  test('带 process.versions.electron 时判为 true', () => {
    assert.equal(
      withElectron(() => isDesktopHost()),
      true,
    );
  });
});
