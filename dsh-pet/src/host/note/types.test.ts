/**
 * 笔记字段校验的单元测试 —— 钉住四件事：
 *   ① 标题：trim、空串回落默认文案、超长拒绝、emoji 按码点而不是按 UTF-16 单元计数；
 *   ② 正文：不 trim（Markdown 的缩进与前导空行有意义）、超长拒绝；
 *   ③ 分类与关联待办：空串与空白一律归 null，不产生「看不见的空分组」；
 *   ④ 解析：坏 id 整条丢弃，其余字段各自回落（不因为一个坏标题丢掉整篇正文）。
 *
 * 跑法：node --experimental-strip-types --test src/host/note/types.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  cloneNote,
  DEFAULT_NOTE_TITLE,
  normalizeNoteBody,
  normalizeNoteCategory,
  normalizeNoteTitle,
  normalizeNoteTodoId,
  NOTE_BODY_MAX,
  NOTE_CATEGORY_MAX,
  NOTE_TITLE_MAX,
  parseNoteFile,
  parseNoteRecord,
  sortNotes,
  type NoteRecord,
} from './types.ts';

/** 造一条合法记录，便于只改动待断言的那个字段。 */
function note(overrides: Partial<NoteRecord> = {}): NoteRecord {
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
    ...overrides,
  };
}

describe('normalizeNoteTitle', () => {
  test('trim 后原样保留', () => {
    assert.equal(normalizeNoteTitle('  交周报  '), '交周报');
  });

  test('空串与纯空白回落到默认文案（磁盘上不保存空标题）', () => {
    assert.equal(normalizeNoteTitle(''), DEFAULT_NOTE_TITLE);
    assert.equal(normalizeNoteTitle('   '), DEFAULT_NOTE_TITLE);
    assert.equal(normalizeNoteTitle('\n\t '), DEFAULT_NOTE_TITLE);
  });

  test(`超过 ${NOTE_TITLE_MAX} 个码点 → null`, () => {
    assert.equal(normalizeNoteTitle('x'.repeat(NOTE_TITLE_MAX)), 'x'.repeat(NOTE_TITLE_MAX));
    assert.equal(normalizeNoteTitle('x'.repeat(NOTE_TITLE_MAX + 1)), null);
  });

  test('emoji 按码点计数：一个 emoji 算一个字', () => {
    // 160 个 emoji 是 160 个码点（320 个 UTF-16 单元），必须仍然接受。
    assert.notEqual(normalizeNoteTitle('🐟'.repeat(NOTE_TITLE_MAX)), null);
    assert.equal(normalizeNoteTitle('🐟'.repeat(NOTE_TITLE_MAX + 1)), null);
  });

  test('非字符串 → null', () => {
    assert.equal(normalizeNoteTitle(42), null);
    assert.equal(normalizeNoteTitle(null), null);
    assert.equal(normalizeNoteTitle({}), null);
  });
});

describe('normalizeNoteBody', () => {
  test('原样保留，不 trim', () => {
    assert.equal(normalizeNoteBody('  缩进有意义\n\n'), '  缩进有意义\n\n');
  });

  test('空串合法（允许先建空白笔记再写）', () => {
    assert.equal(normalizeNoteBody(''), '');
  });

  test(`超过 ${NOTE_BODY_MAX} 个码点 → null`, () => {
    assert.notEqual(normalizeNoteBody('x'.repeat(NOTE_BODY_MAX)), null);
    assert.equal(normalizeNoteBody('x'.repeat(NOTE_BODY_MAX + 1)), null);
  });

  test('非字符串 → null', () => {
    assert.equal(normalizeNoteBody(undefined), null);
    assert.equal(normalizeNoteBody(0), null);
  });
});

describe('normalizeNoteCategory', () => {
  test('null / 缺省 / 空串 / 纯空白都归 null', () => {
    for (const raw of [null, undefined, '', '   ', '\n']) {
      assert.deepEqual(normalizeNoteCategory(raw), { ok: true, value: null });
    }
  });

  test('trim 后保留', () => {
    assert.deepEqual(normalizeNoteCategory('  SQL  '), { ok: true, value: 'SQL' });
  });

  test(`超过 ${NOTE_CATEGORY_MAX} 个码点 → ok: false`, () => {
    assert.deepEqual(normalizeNoteCategory('x'.repeat(NOTE_CATEGORY_MAX)), {
      ok: true,
      value: 'x'.repeat(NOTE_CATEGORY_MAX),
    });
    assert.deepEqual(normalizeNoteCategory('x'.repeat(NOTE_CATEGORY_MAX + 1)), { ok: false });
  });

  test('非字符串 → ok: false', () => {
    assert.deepEqual(normalizeNoteCategory(7), { ok: false });
    assert.deepEqual(normalizeNoteCategory([]), { ok: false });
  });
});

describe('normalizeNoteTodoId', () => {
  test('null / 缺省 / 空串都表示解除关联', () => {
    for (const raw of [null, undefined, '', '  ']) {
      assert.deepEqual(normalizeNoteTodoId(raw), { ok: true, value: null });
    }
  });

  test('合法形状原样保留', () => {
    assert.deepEqual(normalizeNoteTodoId('todo-mfh2k1-1'), { ok: true, value: 'todo-mfh2k1-1' });
  });

  test('形状非法 → ok: false', () => {
    assert.deepEqual(normalizeNoteTodoId('todo/1'), { ok: false });
    assert.deepEqual(normalizeNoteTodoId('x'.repeat(65)), { ok: false });
    assert.deepEqual(normalizeNoteTodoId('带中文'), { ok: false });
  });

  test('非字符串 → ok: false', () => {
    assert.deepEqual(normalizeNoteTodoId(123), { ok: false });
  });
});

describe('parseNoteRecord', () => {
  test('合法记录原样读回', () => {
    assert.deepEqual(parseNoteRecord(note()), note());
  });

  test('坏 id 整条丢弃（无法定位，也不能与其它记录区分）', () => {
    assert.equal(parseNoteRecord(note({ id: 'bad id' })), null);
    assert.equal(parseNoteRecord(note({ id: '' })), null);
    assert.equal(parseNoteRecord(note({ id: 'x'.repeat(65) })), null);
    assert.equal(parseNoteRecord(null), null);
    assert.equal(parseNoteRecord([]), null);
  });

  test('坏标题回落默认文案，正文保留（不因为一个坏标题丢整篇）', () => {
    const parsed = parseNoteRecord({ ...note(), title: 42 });
    assert.equal(parsed?.title, DEFAULT_NOTE_TITLE);
    assert.equal(parsed?.body, '## 分组统计');
  });

  test('坏正文回落空串', () => {
    assert.equal(parseNoteRecord({ ...note(), body: null })?.body, '');
  });

  test('坏分类与坏关联回落 null', () => {
    assert.equal(parseNoteRecord({ ...note(), category: {} })?.category, null);
    assert.equal(parseNoteRecord({ ...note(), todoId: 'bad/id' })?.todoId, null);
  });

  test('布尔字段只认严格的 true', () => {
    const parsed = parseNoteRecord({ ...note(), isPinned: 'yes', isArchived: 1 });
    assert.equal(parsed?.isPinned, false);
    assert.equal(parsed?.isArchived, false);
  });

  test('时间戳非数字回落 0；updatedAt 缺省跟随 createdAt', () => {
    const badCreated = parseNoteRecord({ ...note(), createdAt: 'x' });
    assert.equal(badCreated?.createdAt, 0);
    // updatedAt 本身仍然合法 → 保留原值，不被 createdAt 的回落带走
    assert.equal(badCreated?.updatedAt, 2_000);
    const bothBad = parseNoteRecord({ ...note(), createdAt: 'x', updatedAt: 'y' });
    assert.equal(bothBad?.updatedAt, 0, '两个都坏时 updatedAt 跟随 createdAt');
    const noUpdated = parseNoteRecord({ ...note(), updatedAt: undefined });
    assert.equal(noUpdated?.updatedAt, 1_000);
  });
});

describe('parseNoteFile', () => {
  test('根不是对象或 notes 不是数组 → 空清单', () => {
    assert.deepEqual(parseNoteFile(null), []);
    assert.deepEqual(parseNoteFile({ notes: 'nope' }), []);
    assert.deepEqual(parseNoteFile([]), []);
  });

  test('坏条目跳过，重复 id 只留第一条', () => {
    const list = parseNoteFile({
      version: 1,
      notes: [note({ id: 'a', title: '第一篇' }), note({ id: 'a', title: '重复的' }), { id: 'bad id' }],
    });
    assert.deepEqual(
      list.map((item) => item.id),
      ['a'],
    );
    assert.equal(list[0]?.title, '第一篇');
  });
});

describe('sortNotes', () => {
  test('置顶在前，其余按最近修改倒序', () => {
    const plainOld = note({ id: 'old', updatedAt: 1_000 });
    const plainNew = note({ id: 'new', updatedAt: 5_000 });
    const pinnedOld = note({ id: 'pin', updatedAt: 100, isPinned: true });
    const sorted = sortNotes([plainOld, pinnedOld, plainNew]);
    assert.deepEqual(
      sorted.map((item) => item.id),
      ['pin', 'new', 'old'],
    );
  });

  test('修改时刻相同时按创建时刻倒序', () => {
    const a = note({ id: 'a', updatedAt: 5_000, createdAt: 1_000 });
    const b = note({ id: 'b', updatedAt: 5_000, createdAt: 3_000 });
    assert.deepEqual(
      sortNotes([a, b]).map((item) => item.id),
      ['b', 'a'],
    );
  });

  test('不改原数组', () => {
    const input = [note({ id: 'a', updatedAt: 1 }), note({ id: 'b', updatedAt: 2 })];
    const sorted = sortNotes(input);
    assert.notEqual(sorted, input);
    assert.deepEqual(
      input.map((item) => item.id),
      ['a', 'b'],
    );
  });
});

describe('cloneNote', () => {
  test('返回副本：改它不影响原记录', () => {
    const source = note();
    const copy = cloneNote(source);
    copy.title = '改过';
    assert.equal(source.title, 'SQL 常用查询');
  });
});
