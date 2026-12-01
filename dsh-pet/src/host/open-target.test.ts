/**
 * 菜单首项去向的形态判定测试。
 *
 * 只断言 {@link resolveOpenTarget} 的行为；helper 侧的三态文案与 IPC 接线不在此处校验——
 * 读源码的正则守卫测的是文本不是行为，重构一动就红。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { resolveOpenTarget } from './plugin/desktop/spawn.ts';

describe('resolveOpenTarget：形态判定', () => {
  test('Electron 宿主：无论地址指向哪里都是 desktop', () => {
    assert.equal(resolveOpenTarget('http://127.0.0.1:3080/', true), 'desktop');
    assert.equal(
      resolveOpenTarget('http://127.0.0.1:31380/standalone-ai/#token=test-only', true),
      'desktop',
      '桌面应用下不该因为设置页地址被误判成独立模式',
    );
  });

  test('独立模式：地址落在本机设置页 → standalone', () => {
    assert.equal(resolveOpenTarget('http://127.0.0.1:31380/standalone-ai/#token=test-only', false), 'standalone');
  });

  test('web 宿主：站点根地址 → web，不能被顺带判成独立模式', () => {
    assert.equal(
      resolveOpenTarget('http://127.0.0.1:3080/#token=test-only', false),
      'web',
      'dsh web 打开的是 DSH 站点，菜单应显示「打开网站」',
    );
  });
});
