/**
 * 「看屏幕」纯函数契约：手动看屏幕的指令文案与动作名。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { GLANCE_ANIMATION, GLANCE_MANUAL_INSTRUCTION } from './glance.ts';

describe('看屏幕指令', () => {
  test('手动看屏幕要求回一句，不出现沉默约定', () => {
    assert.doesNotMatch(GLANCE_MANUAL_INSTRUCTION, /\[SKIP\]/);
    assert.match(GLANCE_MANUAL_INSTRUCTION, /也要自然地回一句/);
  });

  test('不逐字念屏幕内容、20 字以内', () => {
    assert.match(GLANCE_MANUAL_INSTRUCTION, /不要逐字念出屏幕上的文字或隐私内容/);
    assert.match(GLANCE_MANUAL_INSTRUCTION, /20 字以内/);
  });
});

describe('GLANCE_ANIMATION', () => {
  test('看屏幕时播放的动作是「东张西望」', () => {
    assert.equal(GLANCE_ANIMATION, '东张西望');
  });
});
