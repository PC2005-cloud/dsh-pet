/**
 * 笔记 wire 解析的单元测试 —— 钉住三件事：
 *   ① 合法记录逐字段读回，缺省字段按约定回落；
 *   ② 关键字段（id / 标题 / 正文）类型不对时整条跳过，而不是让面板渲染出半条脏数据；
 *   ③ 清单里坏条目逐条跳过、不抛错。
 *
 * 跑法：node --experimental-strip-types --test src/shared/note/types.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { parseNoteItem, parseNoteList, type NoteItem } from './types.ts';

/** 造一条合法 wire 记录。 */
function wire(over: Partial<Record<keyof NoteItem, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'note-1',
    title: 'SQL 常用查询',
    body: '## 分组统计',
    category: 'SQL',
    isPinned: false,
    isArchived: false,
    todoId: null,
    createdAt: 1_000,
    updatedAt: 2_000,
    ...over,
  };
}

describe('parseNoteItem', () => {
  test('合法记录逐字段读回', () => {
    assert.deepEqual(parseNoteItem(wire()), {
      id: 'note-1',
      title: 'SQL 常用查询',
      body: '## 分组统计',
      category: 'SQL',
      isPinned: false,
      isArchived: false,
      todoId: null,
      createdAt: 1_000,
      updatedAt: 2_000,
    });
  });

  test('关联待办与置顶/归档如实带回', () => {
    const parsed = parseNoteItem(wire({ todoId: 'todo-1', isPinned: true, isArchived: true }));
    assert.equal(parsed?.todoId, 'todo-1');
    assert.equal(parsed?.isPinned, true);
    assert.equal(parsed?.isArchived, true);
  });

  test('id 缺失或为空 → 整条跳过', () => {
    assert.equal(parseNoteItem(wire({ id: undefined })), null);
    assert.equal(parseNoteItem(wire({ id: '' })), null);
    assert.equal(parseNoteItem(wire({ id: 42 })), null);
  });

  test('标题或正文不是字符串 → 整条跳过（标题不会再回落，宿主已保证非空）', () => {
    assert.equal(parseNoteItem(wire({ title: null })), null);
    assert.equal(parseNoteItem(wire({ body: 42 })), null);
  });

  test('分类与关联的空值统一当 null', () => {
    assert.equal(parseNoteItem(wire({ category: '' }))?.category, null);
    assert.equal(parseNoteItem(wire({ category: undefined }))?.category, null);
    assert.equal(parseNoteItem(wire({ todoId: '' }))?.todoId, null);
    assert.equal(parseNoteItem(wire({ todoId: 7 }))?.todoId, null);
  });

  test('布尔只认严格的 true', () => {
    const parsed = parseNoteItem(wire({ isPinned: 'yes', isArchived: 1 }));
    assert.equal(parsed?.isPinned, false);
    assert.equal(parsed?.isArchived, false);
  });

  test('时间戳非法回落 0，updatedAt 缺省跟随 createdAt', () => {
    assert.equal(parseNoteItem(wire({ createdAt: 'x', updatedAt: 'y' }))?.createdAt, 0);
    assert.equal(parseNoteItem(wire({ createdAt: 500, updatedAt: undefined }))?.updatedAt, 500);
  });

  test('非对象输入一律 null', () => {
    for (const raw of [null, undefined, 'x', 42, []]) {
      assert.equal(parseNoteItem(raw), null);
    }
  });
});

describe('parseNoteList', () => {
  test('不是数组 → 空清单', () => {
    assert.deepEqual(parseNoteList(null), []);
    assert.deepEqual(parseNoteList({ notes: [] }), []);
  });

  test('坏条目跳过，好条目保持原顺序', () => {
    const list = parseNoteList([wire({ id: 'a' }), wire({ id: '' }), wire({ id: 'b' }), { nonsense: true }]);
    assert.deepEqual(
      list.map((item) => item.id),
      ['a', 'b'],
    );
  });
});
