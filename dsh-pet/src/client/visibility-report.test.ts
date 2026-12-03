/**
 * 页面可见性回执的纯逻辑契约：请求形状与「事件 → 上报值 + 心跳动作」的矩阵。
 * DOM 接线与定时器在 visibility-report.ts，宁可手工验证也不在这里搭假 window。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ROUTE_PATH } from '../shared/constants.ts';
import { visibilityAction, visibilityReportRequest } from './visibility-report.ts';

describe('visibilityReportRequest —— 地址与请求体', () => {
  test('打到 /page-visible，只带 visible 一个字段', () => {
    assert.deepEqual(visibilityReportRequest(true), {
      url: ROUTE_PATH + '/page-visible',
      body: { visible: true },
    });
    assert.deepEqual(visibilityReportRequest(false).body, { visible: false });
  });
});

describe('visibilityAction —— 事件矩阵', () => {
  test('加载：按当前状态上报，可见才起心跳', () => {
    assert.deepEqual(visibilityAction('load', false), { visible: true, heartbeat: 'start' });
    assert.deepEqual(visibilityAction('load', true), { visible: false, heartbeat: 'stop' });
  });

  test('切走 / 切回：值与心跳跟着 visibilityState 走', () => {
    assert.deepEqual(visibilityAction('visibility', true), { visible: false, heartbeat: 'stop' });
    assert.deepEqual(visibilityAction('visibility', false), { visible: true, heartbeat: 'start' });
  });

  test('pagehide 与 freeze 一律按没人看处理，且停心跳', () => {
    for (const event of ['pagehide', 'freeze'] as const) {
      assert.deepEqual(visibilityAction(event, true), { visible: false, heartbeat: 'stop' });
      assert.deepEqual(
        visibilityAction(event, false),
        { visible: false, heartbeat: 'stop' },
        `${event} 即使此刻显示可见也要报不可见——关闭/冻结之后没人看得到`,
      );
    }
  });

  test('pageshow 与 resume：按当前状态重发（这两条要续宿主 TTL）', () => {
    for (const event of ['pageshow', 'resume'] as const) {
      assert.deepEqual(visibilityAction(event, false), { visible: true, heartbeat: 'start' });
      assert.deepEqual(visibilityAction(event, true), { visible: false, heartbeat: 'stop' });
    }
  });
});
