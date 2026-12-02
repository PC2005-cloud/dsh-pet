import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractChatMove, hasChatMoveAnimations, moveInstruction } from './chat-move.ts';

describe('hasChatMoveAnimations', () => {
  it('returns true when moves.actions has valid entries', () => {
    assert.equal(hasChatMoveAnimations({ moves: { actions: [{ name: '螃蟹走路' }] } }), true);
  });

  it('returns true when baifan has valid entries', () => {
    assert.equal(hasChatMoveAnimations({ baifan: ['开心小跑', '侧身急躁跑'] }), true);
  });

  it('returns false when neither moves nor baifan is configured', () => {
    assert.equal(hasChatMoveAnimations({}), false);
    assert.equal(hasChatMoveAnimations({ moves: { actions: [] }, baifan: [] }), false);
    assert.equal(hasChatMoveAnimations(null), false);
  });
});

describe('moveInstruction', () => {
  it('lists relative, screen-position, and multi-screen move targets', () => {
    const prompt = moveInstruction();
    assert.match(prompt, /\[移动:目标\]/);
    assert.match(prompt, /往左一点/);
    assert.match(prompt, /另一个屏幕/);
    assert.match(prompt, /近走远跑/);
  });
});

describe('extractChatMove', () => {
  it('extracts canonical relative move and strips tag from text', () => {
    const res = extractChatMove('好呀，我往左边挪一点～\n[移动:往左一点]', true);
    assert.equal(res.text, '好呀，我往左边挪一点～');
    assert.deepEqual(res.move, { target: 'step-left-small', gait: 'auto', label: '往左一点' });
  });

  it('extracts cross-screen move and explicit gait suffix', () => {
    const res = extractChatMove('马上跑去另一个屏幕！\n[移动:另一个屏幕,跑]', true);
    assert.equal(res.text, '马上跑去另一个屏幕！');
    assert.deepEqual(res.move, { target: 'other-screen', gait: 'run', label: '另一个屏幕,跑' });
  });

  it('supports common aliases and full-width colon/comma', () => {
    const res = extractChatMove('去左屏啦\n[移动：左边的屏幕，走]', true);
    assert.equal(res.text, '去左屏啦');
    assert.deepEqual(res.move, { target: 'left-screen', gait: 'walk', label: '左边屏幕,走' });
  });

  it('strips invalid tags without emitting move', () => {
    const res = extractChatMove('好的\n[移动:飞到火星]', true);
    assert.equal(res.text, '好的');
    assert.equal(res.move, undefined);
  });

  it('strips tag but ignores move when disabled', () => {
    const res = extractChatMove('好的\n[移动:往左一点]', false);
    assert.equal(res.text, '好的');
    assert.equal(res.move, undefined);
  });
});
