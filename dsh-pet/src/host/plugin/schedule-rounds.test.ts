/**
 * 自动化轮判定（src/host/plugin/schedule-rounds.ts）的行为测试。
 *
 * 钉住：开关关闭不判定；首条 schedule 消息标记整轮；变更通知并入已有轮次不算；
 * 手动轮不受影响；turn/end 返回结果后清状态。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createScheduleRounds } from './schedule-rounds.ts';

const started = { type: 'turn/start' };
const ended = { type: 'turn/end', data: { reason: { kind: 'completed' } } };

/** 一条 user/message；缺省按手动输入处理。 */
function userMessage(kind?: string): Record<string, unknown> {
  return { type: 'user/message', data: { source: kind === undefined ? { kind: 'user' } : { kind } } };
}

describe('createScheduleRounds —— 自动化轮判定', () => {
  test('开关关闭：schedule 消息也不标记', () => {
    const rounds = createScheduleRounds(() => false);
    rounds.observe('s1', started);
    assert.equal(rounds.observe('s1', userMessage('schedule')), false);
  });

  test('开关开启：首条 schedule 消息标记整轮，turn/end 后清除', () => {
    const rounds = createScheduleRounds(() => true);
    rounds.observe('s1', started);
    assert.equal(rounds.observe('s1', userMessage('schedule')), true);
    assert.equal(rounds.observe('s1', { type: 'tool/call', data: { name: 'read' } }), true);
    assert.equal(rounds.observe('s1', ended), true, 'turn/end 本身也要被拦住');
    assert.equal(rounds.observe('s1', { type: 'assistant/message' }), false, '结束后不再算静默');
  });

  test('手动轮不受影响；轮内后到的 schedule 通知不算自动化轮', () => {
    const rounds = createScheduleRounds(() => true);
    rounds.observe('s1', started);
    assert.equal(rounds.observe('s1', userMessage()), false);
    assert.equal(rounds.observe('s1', userMessage('schedule')), false, '变更通知并入已有轮次，不开启新轮');
  });

  test('新一轮 turn/start 清掉上一轮状态', () => {
    const rounds = createScheduleRounds(() => true);
    rounds.observe('s1', started);
    assert.equal(rounds.observe('s1', userMessage('schedule')), true);
    rounds.observe('s1', ended);
    rounds.observe('s1', started);
    assert.equal(rounds.observe('s1', userMessage()), false);
  });

  test('按会话隔离', () => {
    const rounds = createScheduleRounds(() => true);
    rounds.observe('s1', started);
    rounds.observe('s1', userMessage('schedule'));
    rounds.observe('s2', started);
    assert.equal(rounds.observe('s2', userMessage()), false);
    assert.equal(rounds.observe('s1', { type: 'tool/call' }), true);
  });
});
