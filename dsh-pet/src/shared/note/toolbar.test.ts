/**
 * Markdown 工具条的单元测试 —— 钉住每个动作的边界：
 *   ① 空选区插入占位文字并选中它；有选区则包裹原选区；
 *   ② 连续点两次要能**取消**（列表与引用），标题按 无 → # → ## → ### → 无 循环；
 *   ③ 选区跨行时整块一起处理，而不是只改第一行；
 *   ④ 代码块按「选区是否含换行」在行内与围栏之间切换；链接插入后选中协议头；
 *   ⑤ 越界选区被夹紧，不抛错也不产生负索引。
 *
 * 跑法：node --experimental-strip-types --test src/shared/note/toolbar.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { applyMarkdownAction, MARKDOWN_BUTTONS, type MarkdownAction, type TextSelection } from './toolbar.ts';

/** 用「光标记」写选区：`|` 表示 start 与 end，`<>` 之间的部分表示选中区间。 */
function sel(raw: string): TextSelection {
  const start = raw.indexOf('|');
  if (start >= 0) return { text: raw.replace('|', ''), start, end: start };
  const from = raw.indexOf('[');
  const to = raw.indexOf(']');
  assert.ok(from >= 0 && to > from, '标记写法不合法');
  return { text: raw.replace('[', '').replace(']', ''), start: from, end: to - 1 };
}

/** 把结果还原成同样的标记写法，便于断言整段文本与选区。 */
function show(result: TextSelection): string {
  const { text, start, end } = result;
  if (start === end) return text.slice(0, start) + '|' + text.slice(start);
  return text.slice(0, start) + '[' + text.slice(start, end) + ']' + text.slice(end);
}

/** 跑一次动作再还原成标记写法。 */
function run(action: MarkdownAction, raw: string): string {
  return show(applyMarkdownAction(action, sel(raw)));
}

describe('工具条 —— 按钮清单', () => {
  test('7 个动作按固定顺序排列', () => {
    assert.deepEqual(
      MARKDOWN_BUTTONS.map((button) => button.action),
      ['bold', 'italic', 'heading', 'list', 'quote', 'code', 'link'],
    );
  });
});

describe('工具条 —— 包裹类（粗体 / 斜体）', () => {
  test('空选区：插入占位文字并选中它', () => {
    assert.equal(run('bold', '前缀|后缀'), '前缀**[粗体]**后缀');
    assert.equal(run('italic', '前缀|后缀'), '前缀*[斜体]*后缀');
  });

  test('有选区：包裹原选区，选中内容不变', () => {
    assert.equal(run('bold', '把[重点]标出来'), '把**[重点]**标出来');
    assert.equal(run('italic', '把[重点]标出来'), '把*[重点]*标出来');
  });
});

describe('工具条 —— 标题循环', () => {
  test('无 → 一级 → 二级 → 三级 → 无', () => {
    const raw = '|正文';
    const h1 = applyMarkdownAction('heading', sel(raw));
    assert.equal(show(h1), '[# 正文]');
    const h2 = applyMarkdownAction('heading', h1);
    assert.equal(show(h2), '[## 正文]');
    const h3 = applyMarkdownAction('heading', h2);
    assert.equal(show(h3), '[### 正文]');
    const back = applyMarkdownAction('heading', h3);
    assert.equal(show(back), '[正文]', '第四下必须回到无标题');
  });

  test('光标在行中间也能正确取整行', () => {
    assert.equal(run('heading', '前面后|面'), '[# 前面后面]');
  });

  test('跨多行时每行都加标题（或都去掉）', () => {
    assert.equal(run('heading', '[甲\n乙]'), '[# 甲\n# 乙]');
    assert.equal(run('heading', '[# 甲\n# 乙]'), '[## 甲\n## 乙]');
  });
});

describe('工具条 —— 行前缀（列表 / 引用）', () => {
  test('列表：加前缀，再点一次去掉', () => {
    const added = applyMarkdownAction('list', sel('[甲\n乙]'));
    assert.equal(show(added), '[- 甲\n- 乙]');
    const removed = applyMarkdownAction('list', added);
    assert.equal(show(removed), '[甲\n乙]');
  });

  test('列表：用户写成 * 也认得出已有前缀', () => {
    assert.equal(run('list', '[* 甲]'), '[甲]');
  });

  test('列表：部分行已有前缀时只补缺的，不重复加', () => {
    assert.equal(run('list', '[- 甲\n乙]'), '[- 甲\n- 乙]');
  });

  test('引用：加前缀，再点一次去掉', () => {
    const added = applyMarkdownAction('quote', sel('[甲\n乙]'));
    assert.equal(show(added), '[> 甲\n> 乙]');
    const removed = applyMarkdownAction('quote', added);
    assert.equal(show(removed), '[甲\n乙]');
  });

  test('空行不参与加前缀', () => {
    assert.equal(run('quote', '[甲\n\n乙]'), '[> 甲\n\n> 乙]');
  });
});

describe('工具条 —— 代码', () => {
  test('不含换行 → 行内代码', () => {
    assert.equal(run('code', '用 [npm i] 装'), '用 `[npm i]` 装');
    assert.equal(run('code', '用 | 装'), '用 `[代码]` 装');
  });

  test('含换行 → 围栏块，并选中块内原文', () => {
    assert.equal(run('code', '先[SELECT 1;\nSELECT 2;]后'), '先```\n[SELECT 1;\nSELECT 2;]\n```后');
  });
});

describe('工具条 —— 链接', () => {
  test('有选区：文字进方括号，选中协议头便于粘贴网址', () => {
    assert.equal(run('link', '看[文档]吧'), '看[文档]([https://])吧');
  });

  test('空选区：插入「链接文字」占位', () => {
    assert.equal(run('link', '看|吧'), '看[链接文字]([https://])吧');
  });
});

describe('工具条 —— 选区越界', () => {
  test('负值与超出长度都被夹紧，不抛错', () => {
    const negative = applyMarkdownAction('bold', { text: '甲', start: -5, end: 99 });
    assert.equal(negative.text, '**甲**');
    assert.equal(negative.start, 2);
    assert.equal(negative.end, 3);
  });

  test('end 小于 start 时按空选区处理', () => {
    const result = applyMarkdownAction('bold', { text: '甲乙', start: 2, end: 1 });
    assert.equal(result.text, '甲乙**粗体**');
  });
});
