/**
 * 叫窗口共享判定的单元测试：去向分派与 `/reveal` 应答真假。
 *
 * 判定是纯函数，直接断言返回值；fetch 的实际行为由 helper 与页面各自装配，不在这里测。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseOpenAction, revealSucceeded } from './focus.ts';

describe('chooseOpenAction —— 菜单首项 / Ctrl+点击的去向', () => {
  test('桌面宿主：叫回宿主主窗口', () => {
    assert.equal(chooseOpenAction('desktop'), 'reveal');
  });

  test('独立模式与 web 宿主：把站点交给浏览器', () => {
    assert.equal(chooseOpenAction('standalone'), 'site');
    assert.equal(chooseOpenAction('web'), 'site');
  });
});

describe('revealSucceeded —— /reveal 的应答算不算唤起成功', () => {
  test('2xx + revealed:true 才算成功', () => {
    assert.equal(revealSucceeded(200, { revealed: true }), true);
  });

  test('2xx + revealed:false 不算成功：宿主把「没做成」也回 200', () => {
    assert.equal(revealSucceeded(200, { revealed: false, reason: 'spawn-failed' }), false);
    assert.equal(revealSucceeded(200, { revealed: false, reason: 'not-desktop' }), false);
  });

  test('非 2xx 一律不算成功', () => {
    assert.equal(revealSucceeded(405, {}), false);
    assert.equal(revealSucceeded(502, { revealed: true }), false);
  });

  test('响应体缺失或不是对象时不算成功', () => {
    assert.equal(revealSucceeded(200, undefined), false);
    assert.equal(revealSucceeded(200, null), false);
    assert.equal(revealSucceeded(200, 'ok'), false);
  });
});
