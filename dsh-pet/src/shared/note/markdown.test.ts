/**
 * Markdown 解析的单元测试 —— 钉住四件事：
 *   ① 原始 HTML 一律当文本（结构上不产出任何标签节点）；
 *   ② 链接只放行 http(s)，`javascript:` / `data:` / `file:` 一律退回纯文本；
 *   ③ 块级语义：每行自成一段、列表按序/无序分组、引用合并、围栏代码块内容原样；
 *   ④ 标题级别下移两级并夹到 6。
 *
 * 不测 DOM 构建：`appendMarkdown` 只是把节点树翻成元素，样式与观感靠手动验收。
 * 本文件全部断言节点树，因此不需要 document。
 * 跑法：node --experimental-strip-types --test src/shared/note/markdown.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { headingTagFor, parseInline, parseMarkdown, type MdBlock } from './markdown.ts';

/** 取第一块的段落内容，便于逐条断言行内节点。 */
function firstParagraphInline(source: string) {
  const blocks = parseMarkdown(source);
  assert.equal(blocks.length, 1, '应当只有一个块');
  const block = blocks[0] as Extract<MdBlock, { kind: 'paragraph' }>;
  assert.equal(block.kind, 'paragraph');
  return block.content;
}

describe('parseInline —— 行内标记', () => {
  test('行内代码 / 粗体 / 斜体', () => {
    assert.deepEqual(parseInline('用 `npm run build` 打包'), [
      { kind: 'text', text: '用 ' },
      { kind: 'code', text: 'npm run build' },
      { kind: 'text', text: ' 打包' },
    ]);
    assert.deepEqual(parseInline('**重点**'), [{ kind: 'strong', text: '重点' }]);
    assert.deepEqual(parseInline('*斜体*'), [{ kind: 'em', text: '斜体' }]);
  });

  test('粗体优先于斜体：** 不会被当成两个单星号', () => {
    assert.deepEqual(parseInline('**粗**'), [{ kind: 'strong', text: '粗' }]);
  });

  test('落单的星号与反引号当普通文本，不吞字符', () => {
    assert.deepEqual(parseInline('2 * 3 = 6'), [{ kind: 'text', text: '2 * 3 = 6' }]);
    assert.deepEqual(parseInline('一个 ` 号'), [{ kind: 'text', text: '一个 ` 号' }]);
  });

  test('http(s) 链接产出 link 节点', () => {
    assert.deepEqual(parseInline('[文档](https://example.com/doc)'), [
      { kind: 'link', text: '文档', href: 'https://example.com/doc' },
    ]);
    assert.deepEqual(parseInline('[x](http://a.b)'), [{ kind: 'link', text: 'x', href: 'http://a.b' }]);
  });
});

describe('parseInline —— 安全边界', () => {
  test('原始 HTML 只是文本，不产出任何标签节点', () => {
    const nodes = parseInline('<script>alert(1)</script>');
    assert.deepEqual(nodes, [{ kind: 'text', text: '<script>alert(1)</script>' }]);
  });

  test('javascript: 链接不产出 link 节点，原文完整保留为文本', () => {
    const nodes = parseInline('[点我](javascript:alert(1))');
    assert.ok(
      nodes.every((node) => node.kind !== 'link'),
      '绝不能产出 link 节点',
    );
    assert.equal(nodes.map((node) => (node.kind === 'text' ? node.text : '')).join(''), '[点我](javascript:alert(1))');
  });

  test('data: 与 file: 同样不放行', () => {
    for (const href of ['data:text/html,<b>x</b>', 'file:///C:/Windows/win.ini']) {
      const nodes = parseInline(`[x](${href})`);
      assert.ok(
        nodes.every((node) => node.kind !== 'link'),
        `${href} 不应产出 link 节点`,
      );
    }
  });

  test('大小写与空白不影响 http(s) 判定', () => {
    assert.equal(parseInline('[x](HTTPS://a.b)')[0]?.kind, 'link');
  });
});

describe('parseMarkdown —— 块级语义', () => {
  test('每个非空行各成一段，不合并（粘命令行时保结构）', () => {
    const blocks = parseMarkdown('docker save -o a.tar\n\ndocker load -i a.tar');
    assert.equal(blocks.length, 2);
    assert.deepEqual(
      blocks.map((block) => block.kind),
      ['paragraph', 'paragraph'],
    );
  });

  test('空文本 → 空数组', () => {
    assert.deepEqual(parseMarkdown(''), []);
    assert.deepEqual(parseMarkdown('\n\n  \n'), []);
  });

  test('标题：1–6 个 # 且 # 后必须有空格', () => {
    const blocks = parseMarkdown('# 一级\n\n#### 四级\n\n#话题不是标题');
    assert.equal(blocks[0]?.kind, 'heading');
    assert.equal((blocks[0] as Extract<MdBlock, { kind: 'heading' }>).level, 1);
    assert.equal((blocks[1] as Extract<MdBlock, { kind: 'heading' }>).level, 4);
    assert.equal(blocks[2]?.kind, 'paragraph', '#话题 应当按段落处理');
  });

  test('无序列表：连续条目合成一个 list', () => {
    const blocks = parseMarkdown('- 甲\n- 乙\n* 丙');
    assert.equal(blocks.length, 1);
    const list = blocks[0] as Extract<MdBlock, { kind: 'list' }>;
    assert.equal(list.kind, 'list');
    assert.equal(list.ordered, false);
    assert.equal(list.items.length, 3);
  });

  test('有序与无序相邻时断开成两个列表', () => {
    const blocks = parseMarkdown('1. 甲\n2. 乙\n- 丙');
    assert.equal(blocks.length, 2);
    assert.equal((blocks[0] as Extract<MdBlock, { kind: 'list' }>).ordered, true);
    assert.equal((blocks[1] as Extract<MdBlock, { kind: 'list' }>).ordered, false);
  });

  test('引用：连续的 > 行合并成一段', () => {
    const blocks = parseMarkdown('> 第一行\n> 第二行');
    assert.equal(blocks.length, 1);
    const quote = blocks[0] as Extract<MdBlock, { kind: 'quote' }>;
    assert.equal(quote.kind, 'quote');
    assert.deepEqual(quote.content, [{ kind: 'text', text: '第一行 第二行' }]);
  });

  test('围栏代码块：语言标记与内容原样，不做行内解析', () => {
    const blocks = parseMarkdown('```sql\nselect **1** from t;\n```');
    assert.equal(blocks.length, 1);
    const code = blocks[0] as Extract<MdBlock, { kind: 'code' }>;
    assert.equal(code.kind, 'code');
    assert.equal(code.lang, 'sql');
    assert.equal(code.text, 'select **1** from t;', '块内不该被当成粗体解析');
  });

  test('没有收尾围栏时吃到末尾，不丢内容', () => {
    const blocks = parseMarkdown('```\n甲\n乙');
    const code = blocks[0] as Extract<MdBlock, { kind: 'code' }>;
    assert.equal(code.text, '甲\n乙');
  });

  test('CRLF 与 CR 都按换行处理', () => {
    assert.equal(parseMarkdown('甲\r\n乙').length, 2);
    assert.equal(parseMarkdown('甲\r乙').length, 2);
  });

  test('段落里的行内标记照常解析', () => {
    assert.deepEqual(firstParagraphInline('加粗 **这里** 结束'), [
      { kind: 'text', text: '加粗 ' },
      { kind: 'strong', text: '这里' },
      { kind: 'text', text: ' 结束' },
    ]);
  });
});

describe('headingTagFor', () => {
  test('整体下移两级并夹到 h6', () => {
    assert.equal(headingTagFor(1), 'h3');
    assert.equal(headingTagFor(2), 'h4');
    assert.equal(headingTagFor(3), 'h5');
    assert.equal(headingTagFor(4), 'h6');
    assert.equal(headingTagFor(6), 'h6');
  });

  test('越界输入不会产出非法标签', () => {
    assert.equal(headingTagFor(0), 'h3');
    assert.equal(headingTagFor(-5), 'h3');
    assert.equal(headingTagFor(99), 'h6');
  });
});
