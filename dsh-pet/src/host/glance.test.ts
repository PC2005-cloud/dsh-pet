/**
 * 「看屏幕」纯函数契约：沉默标记只认整句 [SKIP]/[跳过]，指令文案明确不念屏幕内容。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { GLANCE_AUTO_INSTRUCTION, GLANCE_MANUAL_INSTRUCTION, isSkipSignal } from './glance.ts';

describe('isSkipSignal', () => {
  test('整句 [SKIP] / [跳过]（大小写、首尾空白）算沉默', () => {
    for (const text of ['[SKIP]', ' [skip] ', '\n[Skip]\n', '[跳过]', '  [跳过]  ']) {
      assert.equal(isSkipSignal(text), true, text);
    }
  });

  test('夹在正文里、缺少方括号或为空都不算沉默', () => {
    for (const text of ['[SKIP] 才怪', '好吧 [SKIP]', 'SKIP', '跳过', '', '[]', '[SKIP][SKIP]']) {
      assert.equal(isSkipSignal(text), false, JSON.stringify(text));
    }
  });
});

describe('看屏幕指令', () => {
  test('自动偷瞄允许 SKIP；手动看屏幕要求回一句', () => {
    assert.match(GLANCE_AUTO_INSTRUCTION, /\[SKIP\]/);
    assert.doesNotMatch(GLANCE_MANUAL_INSTRUCTION, /\[SKIP\]/);
    assert.match(GLANCE_MANUAL_INSTRUCTION, /也要自然地回一句/);
  });

  test('两条指令都要求不逐字念屏幕内容、不提截图类字眼', () => {
    for (const text of [GLANCE_AUTO_INSTRUCTION, GLANCE_MANUAL_INSTRUCTION]) {
      assert.match(text, /不要逐字念出屏幕上的文字或隐私内容/);
      assert.match(text, /20 字以内/);
    }
  });
});
