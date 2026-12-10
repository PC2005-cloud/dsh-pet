/**
 * 图标集的单元测试 —— 只断言「画法表」这一层的数据完整性。
 *
 * 不测 `createNoteIcon`：它要真实 SVG 命名空间（`createElementNS`），而仓库没有 DOM 测试设施。
 * 好消息是容易写错的部分（少一条路径、空路径、名字漏了）都在数据里，数据可测就够了。
 * 跑法：node --experimental-strip-types --test src/shared/note/icons.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { NOTE_ICON_SHAPES, type NoteIconName } from './icons.ts';

/** 面板会用到的全部图标；新增按钮时这里要跟着加。 */
const EXPECTED: readonly NoteIconName[] = [
  'back',
  'close',
  'todo',
  'note',
  'pin',
  'archive',
  'trash',
  'edit',
  'preview',
];

describe('NOTE_ICON_SHAPES —— 画法表', () => {
  test('每个图标都有画法，且名字与面板用的一致', () => {
    for (const name of EXPECTED) {
      assert.ok(NOTE_ICON_SHAPES[name] !== undefined, `缺少图标：${name}`);
    }
    assert.deepEqual(Object.keys(NOTE_ICON_SHAPES).sort(), [...EXPECTED].sort());
  });

  test('每个图标至少有一条路径，且路径不是空串', () => {
    for (const name of EXPECTED) {
      const shape = NOTE_ICON_SHAPES[name];
      const total = shape.paths.length + (shape.circles?.length ?? 0);
      assert.ok(total > 0, `${name} 没有任何可画元素`);
      for (const d of shape.paths) {
        assert.ok(d.trim() !== '', `${name} 有一条空路径`);
      }
    }
  });

  test('路径都以 moveto 开头（否则 SVG 会静默不画）', () => {
    for (const name of EXPECTED) {
      for (const d of NOTE_ICON_SHAPES[name].paths) {
        assert.match(d, /^[Mm]/, `${name} 的路径没有以 M/m 开头：${d}`);
      }
    }
  });

  test('坐标量级合理（笔误写成 240 会被抓到）', () => {
    // 只查量级、不查区间：相对命令（小写 m/l）里的数字是**增量**，本来就可以是负数，
    // 想精确校验绝对坐标就得写一个真正的路径解析器，不值当。
    for (const name of EXPECTED) {
      const shape = NOTE_ICON_SHAPES[name];
      const numbers = [...shape.paths.join(' ').matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
      for (const value of numbers) {
        assert.ok(Math.abs(value) <= 24, `${name} 有量级离谱的坐标：${value}`);
      }
      for (const [cx, cy, r] of shape.circles ?? []) {
        for (const value of [cx, cy, r]) {
          assert.ok(value >= 0 && value <= 24, `${name} 的圆心/半径越界：${value}`);
        }
      }
    }
  });
});
