/**
 * 笔记清单判定的单元测试 —— 钉住五件事：
 *   ① 归档是互斥视图：两个视图各自只看自己那一侧；
 *   ② 分类是精确等值匹配（`sql` ≠ `SQL`）；
 *   ③ 搜索只搜标题 + 正文，**不搜分类**——分类是 SQL 但正文没提 SQL 的笔记不该被搜出来；
 *   ④ 排序：置顶在前，其余按最近修改倒序，同刻再按创建时刻倒序；
 *   ⑤ 空态分三种语境，面板不能一律说「还没有笔记」。
 *
 * 跑法：node --experimental-strip-types --test src/shared/note/format.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  bodyPreview,
  charCount,
  emptyKindFor,
  filterNotes,
  isFiltering,
  listCategories,
  relativeTime,
  sortForDisplay,
  type NoteListInput,
  type NoteListQuery,
} from './format.ts';

/** 造一条清单项；只写被断言关心的字段。 */
function note(overrides: Partial<NoteListInput> = {}): NoteListInput {
  return {
    title: '未命名',
    body: '',
    category: null,
    isArchived: false,
    todoId: null,
    isPinned: false,
    updatedAt: 1_000,
    createdAt: 1_000,
    ...overrides,
  };
}

/** 默认查询：未归档、不筛分类、不筛待办、不搜。 */
function query(overrides: Partial<NoteListQuery> = {}): NoteListQuery {
  return { query: '', category: null, archived: false, todoId: null, ...overrides };
}

/** 清单里出现过的分类。 */
const NO_FILTER = query();

describe('relativeTime', () => {
  const now = new Date(2026, 11, 9, 12, 0, 0).getTime();
  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;

  test('一分钟内、按分钟、按小时', () => {
    assert.equal(relativeTime(now - 30 * 1000, now), '刚刚');
    assert.equal(relativeTime(now - 5 * MIN, now), '5 分钟前');
    assert.equal(relativeTime(now - 3 * HOUR, now), '3 小时前');
  });

  test('跨到昨天用「昨天」，一周内用「N 天前」', () => {
    const yesterdayNoon = new Date(2026, 11, 8, 12, 0, 0).getTime();
    assert.equal(relativeTime(yesterdayNoon, now), '昨天');
    const fourDaysAgo = new Date(2026, 11, 5, 12, 0, 0).getTime();
    assert.equal(relativeTime(fourDaysAgo, now), '4 天前');
  });

  test('超过一周用日期；跨年带年份', () => {
    const lastMonth = new Date(2026, 10, 3, 12, 0, 0).getTime();
    assert.equal(relativeTime(lastMonth, now), '11月3日');
    const lastYear = new Date(2025, 2, 2, 12, 0, 0).getTime();
    assert.equal(relativeTime(lastYear, now), '2025年3月2日');
  });

  test('未来时刻按「刚刚」处理，不出现负号', () => {
    assert.equal(relativeTime(now + 5 * HOUR, now), '刚刚');
  });
});

describe('charCount 与 bodyPreview', () => {
  test('字数按码点算：一个 emoji 算一个字', () => {
    assert.equal(charCount('鱼🐟'), 2);
    assert.equal(charCount(''), 0);
  });

  test('摘要剥掉 Markdown 标记并压成一行', () => {
    assert.equal(bodyPreview('## 标题\n\n- 一条 **重点**'), '标题 一条 重点');
  });

  test('超长摘要按码点截断并加省略号', () => {
    const out = bodyPreview('🐟'.repeat(10), 4);
    assert.equal(out, '🐟🐟🐟🐟…');
  });

  test('空正文给空串', () => {
    assert.equal(bodyPreview('   '), '');
  });
});

describe('sortForDisplay', () => {
  test('置顶在前，其余按最近修改倒序', () => {
    const plainNew = note({ title: '新', updatedAt: 5_000 });
    const plainOld = note({ title: '旧', updatedAt: 1_000 });
    const pinned = note({ title: '置顶', updatedAt: 10, isPinned: true });
    assert.deepEqual(
      sortForDisplay([plainNew, pinned, plainOld]).map((item) => item.title),
      ['置顶', '新', '旧'],
    );
  });

  test('同刻按创建时刻倒序，且不改原数组', () => {
    const a = note({ title: 'a', updatedAt: 5_000, createdAt: 1_000 });
    const b = note({ title: 'b', updatedAt: 5_000, createdAt: 3_000 });
    const input = [a, b];
    assert.deepEqual(
      sortForDisplay(input).map((item) => item.title),
      ['b', 'a'],
    );
    assert.deepEqual(
      input.map((item) => item.title),
      ['a', 'b'],
    );
  });
});

describe('filterNotes —— 归档互斥视图', () => {
  const notes = [note({ title: '未归档的', isArchived: false }), note({ title: '已归档的', isArchived: true })];

  test('默认只看未归档', () => {
    assert.deepEqual(
      filterNotes(notes, NO_FILTER).map((item) => item.title),
      ['未归档的'],
    );
  });

  test('归档视图只看已归档', () => {
    assert.deepEqual(
      filterNotes(notes, query({ archived: true })).map((item) => item.title),
      ['已归档的'],
    );
  });
});

describe('filterNotes —— 分类与搜索', () => {
  const notes = [
    note({ title: 'SQL 常用查询', body: 'select 1', category: 'SQL' }),
    note({ title: '部署记录', body: 'docker save', category: '部署' }),
    note({ title: '随手记', body: '想起一件事', category: null }),
  ];

  test('分类是精确等值匹配，大小写不同不算命中', () => {
    assert.deepEqual(
      filterNotes(notes, query({ category: 'SQL' })).map((item) => item.title),
      ['SQL 常用查询'],
    );
    assert.deepEqual(filterNotes(notes, query({ category: 'sql' })), []);
  });

  test('搜索命中标题或正文，且忽略大小写', () => {
    assert.deepEqual(
      filterNotes(notes, query({ query: 'docker' })).map((item) => item.title),
      ['部署记录'],
    );
    assert.deepEqual(
      filterNotes(notes, query({ query: 'sql' })).map((item) => item.title),
      ['SQL 常用查询'],
    );
  });

  test('搜索不搜分类：分类命中但标题正文都没有关键字时不应命中', () => {
    // 「部署记录」的分类是「部署」，正文里没有「SQL」；「SQL 常用查询」的正文也没有「部署」
    assert.deepEqual(
      filterNotes(notes, query({ query: '部署' })).map((item) => item.title),
      ['部署记录'],
    );
    const categoryOnly = [note({ title: '无关标题', body: '无关正文', category: 'SQL' })];
    assert.deepEqual(filterNotes(categoryOnly, query({ query: 'SQL' })), []);
  });

  test('关键字两端空白被忽略', () => {
    assert.equal(filterNotes(notes, query({ query: '  docker  ' })).length, 1);
  });

  test('分类与关键字同时生效（取交集）', () => {
    assert.equal(filterNotes(notes, query({ query: 'select', category: 'SQL' })).length, 1);
    assert.equal(filterNotes(notes, query({ query: 'docker', category: 'SQL' })).length, 0);
  });
});

describe('filterNotes —— 按待办筛选', () => {
  const notes = [
    note({ title: '甲', todoId: 'todo-1' }),
    note({ title: '乙', todoId: 'todo-1' }),
    note({ title: '丙', todoId: 'todo-2' }),
    note({ title: '丁', todoId: null }),
  ];

  test('只留该待办名下的笔记', () => {
    assert.deepEqual(
      filterNotes(notes, query({ todoId: 'todo-1' })).map((item) => item.title),
      ['甲', '乙'],
    );
  });

  test('待办筛选与关键字、分类取交集', () => {
    assert.equal(filterNotes(notes, query({ todoId: 'todo-1', query: '乙' })).length, 1);
    assert.equal(filterNotes(notes, query({ todoId: 'todo-1', category: 'SQL' })).length, 0);
  });

  test('待办筛选也算「正在筛选」（筛选按钮要能高亮）', () => {
    assert.equal(isFiltering(query({ todoId: 'todo-1' })), true);
  });

  test('待办筛不出结果时按「筛选无结果」处理', () => {
    assert.equal(emptyKindFor(notes, query({ todoId: 'todo-missing' })), 'filtered');
  });
});

describe('listCategories', () => {
  test('去重、忽略空分类并按中文排序', () => {
    const notes = [
      note({ category: '部署' }),
      note({ category: 'SQL' }),
      note({ category: '部署' }),
      note({ category: null }),
      note({ category: '' }),
    ];
    assert.deepEqual(listCategories(notes), ['SQL', '部署']);
  });

  test('没有分类时返回空数组', () => {
    assert.deepEqual(listCategories([note(), note()]), []);
  });
});

describe('emptyKindFor', () => {
  test('真的没有笔记 → no-notes', () => {
    assert.equal(emptyKindFor([], NO_FILTER), 'no-notes');
  });

  test('有笔记但筛选无结果 → filtered', () => {
    const notes = [note({ title: '甲', body: '乙' })];
    assert.equal(emptyKindFor(notes, query({ query: '找不到' })), 'filtered');
  });

  test('归档视图没有归档笔记 → archived-empty', () => {
    const notes = [note({ title: '甲' })];
    assert.equal(emptyKindFor(notes, query({ archived: true })), 'archived-empty');
  });

  test('有结果时返回 null（不该显示空态）', () => {
    const notes = [note({ title: '甲' })];
    assert.equal(emptyKindFor(notes, NO_FILTER), null);
  });
});

describe('isFiltering', () => {
  test('任一条件生效即为 true', () => {
    assert.equal(isFiltering(NO_FILTER), false);
    assert.equal(isFiltering(query({ query: '甲' })), true);
    assert.equal(isFiltering(query({ category: 'SQL' })), true);
    assert.equal(isFiltering(query({ archived: true })), true);
    // 纯空白不算筛选
    assert.equal(isFiltering(query({ query: '   ' })), false);
  });
});
