/**
 * 对话历史解析与签名的单测：纯数据变换，不碰 DOM。
 * 跑法：node --experimental-strip-types --test src/shared/chat/history.test.ts
 * @module dsh-pet/src/shared/chat/history.test
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { historySignature, parseChatHistory } from './history.ts';

test('parseChatHistory 丢掉角色/正文不合法的条目，保留顺序', () => {
  const out = parseChatHistory({
    messages: [
      { role: 'user', content: '你好', ts: 1 },
      { role: 'system', content: '跳过' },
      { role: 'assistant', content: '' },
      { role: 'assistant', content: '在的', ts: 2 },
      'oops',
      { role: 'user', content: 42 },
    ],
  });
  assert.deepEqual(out, [
    { role: 'user', content: '你好' },
    { role: 'assistant', content: '在的' },
  ]);
});

test('parseChatHistory 对非对象/缺字段输入返回空列表', () => {
  assert.deepEqual(parseChatHistory(null), []);
  assert.deepEqual(parseChatHistory({}), []);
  assert.deepEqual(parseChatHistory({ messages: 'nope' }), []);
});

test('historySignature 相同内容签名相同，内容变化签名变化', () => {
  const a = parseChatHistory({ messages: [{ role: 'user', content: '你好' }] });
  const b = parseChatHistory({ messages: [{ role: 'user', content: '你好' }] });
  const c = parseChatHistory({ messages: [{ role: 'user', content: '你好啊' }] });
  assert.equal(historySignature(a), historySignature(b));
  assert.notEqual(historySignature(a), historySignature(c));
});
