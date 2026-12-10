/**
 * 笔记编辑器的 Markdown 工具条：把「当前文本 + 选区」变换成「新文本 + 新选区」。
 *
 * 全部是纯函数，不碰 DOM、不读 textarea：调用方只在变换后把结果写回控件并恢复选区。
 * 这样做的代价是调用方要负责「写回」与「聚焦」，换来的是这些边界（空选区、跨行、连续点两次要能取消）
 * 可以逐条单测，不必造一个假的 textarea。
 *
 * 选区用半开区间 `[start, end)`，与 `HTMLTextAreaElement.selectionStart/End` 一致。
 * @module dsh-pet/src/shared/note/toolbar
 */

/** 一次变换的输入与输出：文本 + 半开选区。 */
export interface TextSelection {
  text: string;
  start: number;
  end: number;
}

/** 工具条上的 7 个动作。 */
export type MarkdownAction = 'bold' | 'italic' | 'heading' | 'list' | 'quote' | 'code' | 'link';

/** 按钮顺序与文案：面板照这个顺序渲染，测试照这个顺序断言。 */
export const MARKDOWN_BUTTONS: readonly { action: MarkdownAction; label: string }[] = [
  { action: 'bold', label: '粗体' },
  { action: 'italic', label: '斜体' },
  { action: 'heading', label: '标题' },
  { action: 'list', label: '列表' },
  { action: 'quote', label: '引用' },
  { action: 'code', label: '代码' },
  { action: 'link', label: '链接' },
];

/** 无序列表前缀。 */
const LIST_PREFIX = '- ';
/** 无序列表的判定：`-` 与 `*` 都算已有前缀，否则用户改成 `*` 之后按钮认不出来。 */
const LIST_MATCHER = /^\s*[-*]\s+/;
/** 引用前缀。 */
const QUOTE_PREFIX = '> ';
/** 引用行的判定。 */
const QUOTE_MATCHER = /^\s*>\s?/;
/** 已有的标题标记。 */
const HEADING_MATCHER = /^\s*#{1,6}\s+/;

/** 选区夹进合法范围：调用方可能在控件失焦时读到越界值。 */
function clampSelection(current: TextSelection): TextSelection {
  const text = current.text;
  const start = Math.max(0, Math.min(current.start, text.length));
  const end = Math.max(start, Math.min(current.end, text.length));
  return { text, start, end };
}

/**
 * 选中区间两侧加标记。
 *
 * @param current - 已夹紧的选区。
 * @param left - 左侧标记。
 * @param right - 右侧标记。
 * @param placeholder - 空选区时插入的占位文字，插入后选中它，方便直接改。
 * @returns 变换结果。
 */
function wrapSelection(current: TextSelection, left: string, right: string, placeholder: string): TextSelection {
  const { text, start, end } = current;
  const selected = text.slice(start, end);
  const before = text.slice(0, start);
  const after = text.slice(end);
  if (selected === '') {
    const body = left + placeholder + right;
    return {
      text: before + body + after,
      start: start + left.length,
      end: start + left.length + placeholder.length,
    };
  }
  return {
    text: before + left + selected + right + after,
    start: start + left.length,
    end: end + left.length,
  };
}

/**
 * 把选区扩展成完整的行块。
 *
 * @returns 块的起止偏移（半开区间），行块本身不含行尾换行。
 */
function lineRange(text: string, start: number, end: number): { from: number; to: number } {
  const from = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const found = text.indexOf('\n', end);
  return { from, to: found === -1 ? text.length : found };
}

/**
 * 逐行加 / 去同一个前缀（列表与引用共用）。
 *
 * @param current - 已夹紧的选区。
 * @param prefix - 要加的前缀。
 * @param matcher - 判定「已有前缀」的正则，命中即去掉。
 * @returns 变换结果；整块都已有前缀时全部去掉，否则只给缺的行补上。
 */
function toggleLinePrefix(current: TextSelection, prefix: string, matcher: RegExp): TextSelection {
  const { text, start, end } = current;
  const { from, to } = lineRange(text, start, end);
  const block = text.slice(from, to);
  const lines = block.split('\n');
  const nonEmpty = lines.filter((line) => line.trim() !== '');
  const allPrefixed = nonEmpty.length > 0 && nonEmpty.every((line) => matcher.test(line));
  const next = lines.map((line) => {
    if (line.trim() === '') return line;
    if (allPrefixed) return line.replace(matcher, '');
    return matcher.test(line) ? line : prefix + line;
  });
  const nextBlock = next.join('\n');
  return {
    text: text.slice(0, from) + nextBlock + text.slice(to),
    start: from,
    end: from + nextBlock.length,
  };
}

/**
 * 标题级别循环：无 → `#` → `##` → `###` → 无。
 *
 * 只到三级：笔记正文里出现四级以下的标题，在面板里已经和正文分不开了。
 *
 * @param current - 已夹紧的选区。
 * @returns 变换结果。
 */
function cycleHeading(current: TextSelection): TextSelection {
  const { text, start, end } = current;
  const { from, to } = lineRange(text, start, end);
  const block = text.slice(from, to);
  const lines = block.split('\n');
  const firstNonEmpty = lines.find((line) => line.trim() !== '') ?? '';
  const existing = HEADING_MATCHER.exec(firstNonEmpty);
  const level = existing === null ? 0 : (existing[0].match(/#/g) ?? []).length;
  const nextLevel = level >= 3 ? 0 : level + 1;
  const next = lines.map((line) => {
    if (line.trim() === '') return line;
    const stripped = line.replace(HEADING_MATCHER, '');
    return nextLevel === 0 ? stripped : '#'.repeat(nextLevel) + ' ' + stripped;
  });
  const nextBlock = next.join('\n');
  return {
    text: text.slice(0, from) + nextBlock + text.slice(to),
    start: from,
    end: from + nextBlock.length,
  };
}

/**
 * 行内代码 / 围栏代码块。
 *
 * 选区含换行就包成围栏块（说明用户在写多行代码），否则按行内代码处理。
 *
 * @param current - 已夹紧的选区。
 * @returns 变换结果。
 */
function wrapCode(current: TextSelection): TextSelection {
  const { text, start, end } = current;
  const selected = text.slice(start, end);
  if (!selected.includes('\n')) {
    return wrapSelection(current, '`', '`', '代码');
  }
  const body = '```\n' + selected + '\n```';
  return {
    text: text.slice(0, start) + body + text.slice(end),
    start: start + 4,
    end: start + 4 + selected.length,
  };
}

/**
 * 链接。
 *
 * 插入后选中 `https://` 那一小段：绝大多数情况下用户接下来就是粘贴网址，
 * 让选区正好落在可覆盖的位置，比让他自己删掉再粘更顺手。
 *
 * @param current - 已夹紧的选区。
 * @returns 变换结果。
 */
function wrapLink(current: TextSelection): TextSelection {
  const { text, start, end } = current;
  const selected = text.slice(start, end);
  const label = selected === '' ? '链接文字' : selected;
  const url = 'https://';
  const body = '[' + label + '](' + url + ')';
  const urlStart = start + 1 + label.length + 2;
  return {
    text: text.slice(0, start) + body + text.slice(end),
    start: urlStart,
    end: urlStart + url.length,
  };
}

/**
 * 执行一次工具条动作。
 *
 * @param action - 要执行的动作。
 * @param current - 当前文本与选区（越界会被夹紧）。
 * @returns 变换后的文本与选区。
 */
export function applyMarkdownAction(action: MarkdownAction, current: TextSelection): TextSelection {
  const safe = clampSelection(current);
  switch (action) {
    case 'bold':
      return wrapSelection(safe, '**', '**', '粗体');
    case 'italic':
      return wrapSelection(safe, '*', '*', '斜体');
    case 'heading':
      return cycleHeading(safe);
    case 'list':
      return toggleLinePrefix(safe, LIST_PREFIX, LIST_MATCHER);
    case 'quote':
      return toggleLinePrefix(safe, QUOTE_PREFIX, QUOTE_MATCHER);
    case 'code':
      return wrapCode(safe);
    case 'link':
      return wrapLink(safe);
    default: {
      // dataset 来的 action 运行时是任意字符串：兜底原样返回；新增 MarkdownAction 却没补分支时在这里编译失败。
      const unknown: never = action;
      void unknown;
      return safe;
    }
  }
}
