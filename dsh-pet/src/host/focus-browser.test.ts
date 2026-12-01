/**
 * focus-browser 的单测：模块定位与平台降级。
 *
 * 不连桌面会话——真正的窗口激活由 runtime 的 linux-activate 单测与本机手动验证覆盖；
 * 这里只钉「找不找得到实现、非 Linux 会不会静默」。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { focusBrowserWindow, locateLinuxActivate } from './focus-browser.ts';

const here = dirname(fileURLToPath(import.meta.url));

test('模块定位：从源码目录向上能找到 runtime 的激活模块', () => {
  const found = locateLinuxActivate(here);
  assert.ok(found, '应能找到 runtime/electron-helper/linux-activate.js');
  assert.ok(found.endsWith('linux-activate.js'), '定位结果必须指向激活模块');
});

test('模块定位：不存在的目录返回 undefined，不抛错', () => {
  assert.equal(locateLinuxActivate('/nonexistent/dsh-pet'), undefined);
});

test('非 Linux 平台：不做任何探测，直接回 unsupported', async () => {
  assert.deepEqual(await focusBrowserWindow('win32'), { focused: false, reason: 'unsupported' });
  assert.deepEqual(await focusBrowserWindow('darwin'), { focused: false, reason: 'unsupported' });
});
