/**
 * mock 对话的行为测试：钉住“存轮、只对问记忆的话召回、召回可区分、按宠物隔离、只留 5 轮、坏输入不写、碎碎念带来源和配图标记”。
 *
 * 跑法：node --test tools/cordis-probe/test/mock-memory.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MOCK_GENERATE_MARKER,
  MOCK_RECALL_MARKER,
  MOCK_WHISPER_MARKER,
  createMockMemoryProvider,
} from '../lib/mock-memory.js';

test('普通对话不召回；存过一轮后，问“记得”才注入最近一轮并要求复读标记', () => {
  const memory = createMockMemoryProvider();
  assert.equal(memory.recall({ petId: 'main', userText: '你好' }), undefined);

  memory.capture({ petId: 'main', userText: '我喜欢咖啡', replyText: '记住啦', ts: 1 });
  assert.equal(memory.recall({ petId: 'main', userText: '你好' }), undefined, '不问记忆就不注入');

  const patch = memory.recall({ petId: 'main', userText: '你记得我说过什么吗' });
  assert.ok(patch, '问记忆时必须有补丁');
  assert.ok(patch.userText.includes('我喜欢咖啡'));
  assert.ok(patch.userText.includes(MOCK_RECALL_MARKER), '必须要求模型复读标记，原生历史产生不了它');
  assert.match(patch.userText, /你记得我说过什么吗$/);
});

test('生成：接管回复，回带标记的文本并带上召回后的输入与历史条数', () => {
  const memory = createMockMemoryProvider();
  const result = memory.generate({ userText: '你好', history: [] });
  assert.equal(result.ok, true);
  assert.ok(result.text.startsWith(MOCK_GENERATE_MARKER), '回复必须带 mock 标记，才能肉眼认出模型没参与');
  assert.match(result.text, /你好/);
  assert.match(result.text, /历史 0 条/);

  const withHistory = memory.generate({ userText: '在吗', history: [{ role: 'user', content: 'a', ts: 1 }] });
  assert.match(withHistory.text, /历史 1 条/);
});

test('生成看到的是召回之后的那份输入：recall 改写的内容原样出现在回复里', () => {
  const memory = createMockMemoryProvider();
  memory.capture({ petId: 'main', userText: '我喜欢咖啡', replyText: '记住啦', ts: 1 });
  const patch = memory.recall({ petId: 'main', userText: '你记得我说过什么吗' });
  const result = memory.generate({ userText: patch.userText, history: [] });
  assert.match(result.text, /我喜欢咖啡/, '召回注入的上一轮要能出现在生成输入里');
});

test('按宠物隔离：一只宠物的记忆不会进另一只', () => {
  const memory = createMockMemoryProvider();
  memory.capture({ petId: 'main', userText: 'A', replyText: 'a', ts: 1 });
  assert.equal(memory.recall({ petId: 'second', userText: '记得吗' }), undefined);
});

test('只保留最近 5 轮：最旧的被淘汰，最新的还在', () => {
  const memory = createMockMemoryProvider();
  for (let i = 0; i < 7; i += 1) {
    memory.capture({ petId: 'main', userText: 'q' + i, replyText: 'a' + i, ts: i });
  }
  const patch = memory.recall({ petId: 'main', userText: '上次说什么' });
  assert.ok(patch);
  assert.match(patch.userText, /q6/);
  assert.doesNotMatch(patch.userText, /q1/);
});

test('坏输入不写：userText 或 replyText 不是字符串时跳过', () => {
  const memory = createMockMemoryProvider();
  memory.capture({ petId: 'main', userText: 1, replyText: 'a' });
  memory.capture({ petId: 'main', userText: 'q', replyText: null });
  assert.equal(memory.recall({ petId: 'main', userText: '记得吗' }), undefined);
});

test('碎碎念：由 whisper 节点接管，带标记、宠物、手动/自动来源与核心选中的配图名', () => {
  const memory = createMockMemoryProvider();
  const manual = memory.whisper({
    petId: 'pet-2',
    kind: 'manual',
    system: '人设',
    instruction: '随便说一句',
    meme: { name: '可爱', desc: '卖萌立绘' },
  });
  assert.deepEqual(manual, { ok: true, text: '[MOCK-WHISPER] pet=pet-2 kind=manual meme=可爱' });
  assert.equal('image' in manual, false, 'mock 只返回文字；配图由核心按 meme 附带');

  const automatic = memory.whisper({
    petId: 'pet-2',
    kind: 'whisper',
    system: '人设',
    instruction: '随便说一句',
  });
  assert.deepEqual(automatic, { ok: true, text: '[MOCK-WHISPER] pet=pet-2 kind=whisper' });
  assert.equal(automatic.text.includes('meme='), false, '没抽中配图时不带配图名');
  assert.ok(manual.text.startsWith(MOCK_WHISPER_MARKER));
  assert.equal(memory.recall({ petId: 'main', userText: '上次说什么' }), undefined, '碎碎念不写对话记忆');
});
