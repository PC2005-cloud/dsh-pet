/**
 * 笔记正文的 Markdown 解析与渲染：先解析成节点树，再由节点树建 DOM。
 *
 * 分两段是为了「可测」与「安全」各得其所：
 *   · {@link parseMarkdown} 是纯函数，测试不需要 DOM，安全规则（原始 HTML 当文本、链接只认 http(s)）
 *     可以直接对节点树断言；
 *   · {@link appendMarkdown} 只认识节点树里的几种 kind，文本一律走 textContent —— 结构上无法注入 HTML，
 *     不依赖「先把字符串转义干净」这种容易漏一步的做法。
 *
 * 不追求 CommonMark 完整语义，只覆盖笔记里真会用的几种：围栏代码块、标题、列表、引用、段落，
 * 外加行内的代码 / 粗体 / 斜体 / 链接。表格、脚注、内嵌 HTML、嵌套强调都明确不做——
 * 为一个宠物面板引入整棵解析器不划算。
 * @module dsh-pet/src/shared/note/markdown
 */
import { element } from './dom.ts';

/** 行内节点：全部只承载纯文本，渲染时不需要再判一次安全性。 */
export type MdInline =
  /** 普通文本（原始 HTML 也走这里，永远是文本）。 */
  | { kind: 'text'; text: string }
  /** 行内代码。 */
  | { kind: 'code'; text: string }
  /** 粗体。 */
  | { kind: 'strong'; text: string }
  /** 斜体。 */
  | { kind: 'em'; text: string }
  /** 链接；`href` 在解析阶段就已确认是 http(s)，渲染阶段不再判断。 */
  | { kind: 'link'; text: string; href: string };

/** 块级节点。 */
export type MdBlock =
  /** 段落：正文里每一行非特殊文本各成一段。 */
  | { kind: 'paragraph'; content: MdInline[] }
  /** 标题：`level` 是作者写的 `#` 个数（1–6），渲染时才加上偏移。 */
  | { kind: 'heading'; level: number; content: MdInline[] }
  /** 列表：连续的同类条目合成一个。 */
  | { kind: 'list'; ordered: boolean; items: MdInline[][] }
  /** 引用：连续的 `>` 行合成一段。 */
  | { kind: 'quote'; content: MdInline[] }
  /** 围栏代码块：内容原样保留，不做行内解析。 */
  | { kind: 'code'; lang: string; text: string };

/**
 * 只放行 http(s) 链接。
 *
 * `javascript:` / `data:` / `file:` 一律不产出链接节点，退回成纯文本——
 * 这是本模块唯一的安全边界，也在测试里单独钉住。
 */
const SAFE_HREF = /^https?:\/\//i;

/**
 * 解析一行里的行内标记。
 *
 * 从左到右扫描、遇到不成对的标记就当普通字符，因此「只有一个 `*` 的文本」不会被吞掉。
 *
 * @param source - 单行文本（不含换行）。
 * @returns 行内节点列表；空行返回空数组。
 */
export function parseInline(source: string): MdInline[] {
  const out: MdInline[] = [];
  let buffer = '';
  const flush = (): void => {
    if (buffer !== '') {
      out.push({ kind: 'text', text: buffer });
      buffer = '';
    }
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;

    if (ch === '`') {
      const close = source.indexOf('`', i + 1);
      if (close > i + 1) {
        flush();
        out.push({ kind: 'code', text: source.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    if (ch === '*' && source[i + 1] === '*') {
      const close = source.indexOf('**', i + 2);
      if (close > i + 2) {
        flush();
        out.push({ kind: 'strong', text: source.slice(i + 2, close) });
        i = close + 2;
        continue;
      }
    }

    if (ch === '*') {
      const close = source.indexOf('*', i + 1);
      if (close > i + 1) {
        flush();
        out.push({ kind: 'em', text: source.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    if (ch === '[') {
      const match = /^\[([^\]]*)\]\(([^)\s]*)\)/.exec(source.slice(i));
      if (match) {
        const href = (match[2] ?? '').trim();
        // 协议不在白名单：整段留作普通文本，不产出链接节点。
        if (SAFE_HREF.test(href)) {
          flush();
          out.push({ kind: 'link', text: match[1] ?? '', href });
          i += match[0].length;
          continue;
        }
      }
    }

    buffer += ch;
    i += 1;
  }

  flush();
  return out;
}

/** 围栏代码块的开头；语言标记取行尾剩余部分。 */
const FENCE_OPEN = /^```(.*)$/;
/** 围栏代码块的收尾。 */
const FENCE_CLOSE = /^```\s*$/;
/** 标题：`#` 后必须跟空格，避免把 `#话题` 误判成标题。 */
const HEADING = /^(#{1,6})\s+(.*)$/;
/** 列表条目：无序 `-` / `*`，或有序 `1.`。 */
const LIST_ITEM = /^(?:([-*])|(\d+)\.)\s+(.*)$/;
/** 引用行。 */
const QUOTE = /^>\s?(.*)$/;

/**
 * 解析整篇正文。
 *
 * 每个非空、非特殊语法的行都自成一个段落，**不把连续的几行合并成一段**：
 * 笔记里常常直接粘命令行、堆栈和日志，合并会把行结构压平，而这恰恰是用户要保留的东西。
 *
 * @param source - Markdown 源码。
 * @returns 块级节点列表；空文本返回空数组。
 */
export function parseMarkdown(source: string): MdBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed === '') {
      i += 1;
      continue;
    }

    const fence = FENCE_OPEN.exec(trimmed);
    if (fence) {
      const lang = (fence[1] ?? '').trim();
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE_CLOSE.test(lines[i]!.trim())) {
        body.push(lines[i]!);
        i += 1;
      }
      // 没有收尾围栏时吃到文件末尾，不丢内容。
      if (i < lines.length) i += 1;
      blocks.push({ kind: 'code', lang, text: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(trimmed);
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: (heading[1] ?? '').length,
        content: parseInline((heading[2] ?? '').trim()),
      });
      i += 1;
      continue;
    }

    if (LIST_ITEM.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const items: MdInline[][] = [];
      while (i < lines.length) {
        const item = LIST_ITEM.exec(lines[i]!.trim());
        if (!item) break;
        // 有序与无序混排时断开，各自成表：混在一个列表里会让编号跳得莫名其妙。
        const itemOrdered = item[2] !== undefined;
        if (itemOrdered !== ordered) break;
        items.push(parseInline((item[3] ?? '').trim()));
        i += 1;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }

    if (QUOTE.test(trimmed)) {
      const parts: string[] = [];
      while (i < lines.length) {
        const quoted = QUOTE.exec(lines[i]!.trim());
        if (!quoted) break;
        parts.push(quoted[1] ?? '');
        i += 1;
      }
      blocks.push({ kind: 'quote', content: parseInline(parts.join(' ')) });
      continue;
    }

    blocks.push({ kind: 'paragraph', content: parseInline(trimmed) });
    i += 1;
  }

  return blocks;
}

/**
 * 把行内节点写进一个元素。
 *
 * 文本一律 `textContent`：即便原文里写着 `<script>`，到了这里也只是一串字符。
 *
 * @param parent - 目标元素。
 * @param nodes - 行内节点列表。
 */
function appendInline(parent: HTMLElement, nodes: readonly MdInline[]): void {
  for (const node of nodes) {
    if (node.kind === 'text') {
      parent.appendChild(document.createTextNode(node.text));
      continue;
    }
    if (node.kind === 'link') {
      const anchor = element('a', 'dsh-pet-note-link');
      anchor.href = node.href;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = node.text === '' ? node.href : node.text;
      parent.appendChild(anchor);
      continue;
    }
    // 行内代码用独立 class：`dsh-pet-note-code` 是围栏块的外框（pre），
    // 两者共用会让行内代码继承整块的 margin/padding，在正文里凸出一块。
    const tag = node.kind === 'code' ? 'code' : node.kind === 'strong' ? 'strong' : 'em';
    const className = node.kind === 'code' ? 'dsh-pet-note-inline' : `dsh-pet-note-${node.kind}`;
    const wrapped = element(tag, className);
    wrapped.textContent = node.text;
    parent.appendChild(wrapped);
  }
}

/**
 * 作者的标题级别 → 实际用的标签。
 *
 * 整体下移两级并夹到 6：面板自带标题栏，h1/h2 留给面板自身，
 * 否则用户写个 `# 标题` 会把面板的层级压下去。
 *
 * @param level - 作者写的 `#` 个数（1–6）。
 * @returns 实际使用的标题标签。
 */
export function headingTagFor(level: number): 'h3' | 'h4' | 'h5' | 'h6' {
  const shifted = Math.min(Math.max(level, 1) + 2, 6);
  return `h${shifted}` as 'h3' | 'h4' | 'h5' | 'h6';
}

/** 段落元素的唯一构造函数：正常段落与「不认识的块」的兜底都走它。 */
function paragraphOf(content: readonly MdInline[]): HTMLElement {
  const paragraph = element('p', 'dsh-pet-note-p');
  appendInline(paragraph, content);
  return paragraph;
}

/**
 * 一个块级节点 → 一个元素。
 *
 * 五个 kind 逐个列出，`default` 里对 `never` 赋值：新增 kind 却没补分支时会在编译期报错，
 * 而不是像 if 链那样静默按段落渲染。
 *
 * @param block - 块级节点。
 * @returns 对应的元素（尚未挂进文档）。
 */
function blockElement(block: MdBlock): HTMLElement {
  switch (block.kind) {
    case 'code': {
      const pre = element('pre', 'dsh-pet-note-code' + (block.lang === '' ? '' : ' is-lang'));
      if (block.lang !== '') pre.dataset.lang = block.lang;
      const code = element('code', 'dsh-pet-note-code-body');
      code.textContent = block.text;
      pre.appendChild(code);
      return pre;
    }
    case 'heading': {
      const heading = element(headingTagFor(block.level), 'dsh-pet-note-h');
      appendInline(heading, block.content);
      return heading;
    }
    case 'list': {
      const list = element(block.ordered ? 'ol' : 'ul', 'dsh-pet-note-list');
      for (const item of block.items) {
        const li = element('li', 'dsh-pet-note-li');
        appendInline(li, item);
        list.appendChild(li);
      }
      return list;
    }
    case 'quote': {
      const quote = element('blockquote', 'dsh-pet-note-quote');
      appendInline(quote, block.content);
      return quote;
    }
    case 'paragraph':
      return paragraphOf(block.content);
    default: {
      // 解析器与渲染器同版本、同上限，正常走不到这里；真走到了也只少一层样式，不让面板白屏。
      const unknown: never = block;
      void unknown;
      return paragraphOf([]);
    }
  }
}

/**
 * 把块级节点渲染进容器。
 *
 * 调用方负责容器本身（class、滚动、尺寸），本函数只往里追加子节点。
 *
 * @param parent - 目标容器。
 * @param blocks - 块级节点列表。
 */
export function appendMarkdown(parent: HTMLElement, blocks: readonly MdBlock[]): void {
  for (const block of blocks) parent.appendChild(blockElement(block));
}
