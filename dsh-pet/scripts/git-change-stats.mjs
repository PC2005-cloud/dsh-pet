/**
 * 统计 Git 提交或提交区间的改动行数：默认 diff、去除测试文件、去除测试文件和代码注释。
 *
 * 用法：node dsh-pet/scripts/git-change-stats.mjs <rev|A..B|A...B> [--sum]
 * 单提交对比第一父提交（根提交对比空树）；范围默认按两端快照的净 diff 统计，
 * `--sum` 时按区间内每个非合并提交分别统计后相加。只读 Git 对象，不读写工作区文件。
 * 测试文件按 tests/test/__tests__/__mocks__/__snapshots__ 目录或 .test./.spec. 文件名识别。
 * 注释用 TypeScript 解析器识别 JS/TS 源码（.ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts）；
 * 只剔除整行注释，行内注释所在代码行、空白行与二进制文件仍按原规则统计。
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import ts from 'typescript';

const MAX_BUFFER_BYTES = 256 * 1024 * 1024;
const TEST_DIR_RE = /(^|\/)(?:tests?|__tests__|__mocks__|__snapshots__)(\/|$)/;
const TEST_FILE_RE = /\.(?:test|spec)(?:-d)?\.[^/]+$/i;
const TS_SCRIPT_KINDS = new Map([
  ['.ts', ts.ScriptKind.TS],
  ['.tsx', ts.ScriptKind.TSX],
  ['.mts', ts.ScriptKind.TS],
  ['.cts', ts.ScriptKind.TS],
  ['.js', ts.ScriptKind.JS],
  ['.jsx', ts.ScriptKind.JSX],
  ['.mjs', ts.ScriptKind.JS],
  ['.cjs', ts.ScriptKind.JS],
]);

let repoRoot = '';

/**
 * 在指定工作目录执行 git，失败时把 stderr 收成一条错误。
 * @param {string} cwd - 工作目录。
 * @param {string[]} args - git 参数（不含 git 本身）。
 * @param {string} [input] - 写给标准输入的文本。
 * @returns {string} 标准输出。
 */
function runGitAt(cwd, args, input) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      ...(input === undefined ? {} : { input }),
    });
  } catch (error) {
    const stderr = Buffer.isBuffer(error.stderr) ? error.stderr.toString('utf8') : String(error.stderr ?? '');
    throw new Error((stderr || error.message || String(error)).trim());
  }
}

/** 在仓库根目录执行 git。 */
function git(args, input) {
  return runGitAt(repoRoot, args, input);
}

/** 失败时返回 null 的 git 调用；只用于「是否存在父提交」这类不改变事实的可选探测。 */
function tryGit(args) {
  try {
    return git(args);
  } catch {
    return null;
  }
}

function normalizePath(file) {
  return file.replace(/\\/g, '/');
}

function isTestFile(file) {
  if (!file) return false;
  const normalized = normalizePath(file);
  return TEST_DIR_RE.test(normalized) || TEST_FILE_RE.test(normalized);
}

function isJsTsFile(file) {
  return Boolean(file) && TS_SCRIPT_KINDS.has(path.extname(file).toLowerCase());
}

function emptyTotals() {
  return {
    all: { added: 0, deleted: 0 },
    noTests: { added: 0, deleted: 0 },
    noTestsNoComments: { added: 0, deleted: 0 },
  };
}

function addTotals(target, delta) {
  for (const key of ['all', 'noTests', 'noTestsNoComments']) {
    target[key].added += delta[key].added;
    target[key].deleted += delta[key].deleted;
  }
}

/** 用行首偏移找到 0 基行号。 */
function lineAtOffset(lineStarts, offset) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (lineStarts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * 标记一个 JS/TS 文件里哪些行只有注释（不含代码）。
 *
 * 从 TypeScript AST 的所有节点/词法单元边界收集注释范围，再把注释字符替换成空格检查代码；
 * 字符串、模板字符串和正则里的注释符不属于注释范围。空白行只有在被块注释覆盖时才算注释行。
 */
function commentOnlyLines(text, fileName) {
  const kind = TS_SCRIPT_KINDS.get(path.extname(fileName).toLowerCase());
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const ranges = new Map();

  const addRanges = (found) => {
    for (const range of found ?? []) {
      ranges.set(`${range.pos}:${range.end}`, { pos: range.pos, end: range.end });
    }
  };
  const visit = (node) => {
    addRanges(ts.getLeadingCommentRanges(text, node.pos));
    addRanges(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(sourceFile)) visit(child);
  };
  visit(sourceFile);

  const sorted = [...ranges.values()].sort((a, b) => a.pos - b.pos);
  const codeChars = text.split('');
  for (const range of sorted) {
    for (let index = range.pos; index < range.end; index++) {
      if (codeChars[index] !== '\n') codeChars[index] = ' ';
    }
  }
  const codeLines = codeChars.join('').split('\n');

  const lineStarts = [0];
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '\n') lineStarts.push(index + 1);
  }
  const touched = new Uint8Array(codeLines.length);
  for (const range of sorted) {
    const first = lineAtOffset(lineStarts, range.pos);
    const last = lineAtOffset(lineStarts, Math.max(range.pos, range.end - 1));
    for (let line = first; line <= last; line++) touched[line] = 1;
  }
  return codeLines.map((line, lineIndex) => line.trim() === '' && touched[lineIndex] === 1);
}

function readBlob(ref, file, cache) {
  const key = `${ref}\0${file}`;
  if (cache.has(key)) return cache.get(key);
  const text = git(['show', `${ref}:${file}`]);
  cache.set(key, text);
  return text;
}

/** 统计一侧（新增或删除）的改动行；只对非测试的 JS/TS 代码文件做注释过滤。 */
function countCommentAwareLines(lineNumbers, file, ref, cache) {
  if (lineNumbers.length === 0) return 0;
  if (!isJsTsFile(file)) return lineNumbers.length;
  const commentOnly = commentOnlyLines(readBlob(ref, file, cache), file);
  let count = 0;
  for (const lineNumber of lineNumbers) {
    if (commentOnly[lineNumber - 1] !== true) count += 1;
  }
  return count;
}

/**
 * 解析 `git diff -U0 --no-prefix`：只记录每个文件的旧/新路径和改动的旧/新行号。
 * 不依赖 `diff --git` 行拆路径，文件路径取自 `---`/`+++`，因此普通修改、重命名、增删文件都适用。
 */
function parseDiff(text) {
  const files = [];
  let file = null;
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;

  for (const rawLine of text.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith('diff --git ')) {
      file = { oldPath: null, newPath: null, added: [], deleted: [] };
      files.push(file);
      inHunk = false;
      continue;
    }
    if (!file) continue;
    if (line.startsWith('@@ ')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (match) {
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
        inHunk = true;
      }
      continue;
    }
    if (inHunk) {
      if (line.startsWith('+')) {
        file.added.push(newLine);
        newLine += 1;
        continue;
      }
      if (line.startsWith('-')) {
        file.deleted.push(oldLine);
        oldLine += 1;
        continue;
      }
      if (line.startsWith(' ')) {
        oldLine += 1;
        newLine += 1;
        continue;
      }
      if (line.startsWith('\\')) continue;
      inHunk = false;
    }
    if (line.startsWith('--- ')) {
      const p = line.slice(4);
      file.oldPath = p === '/dev/null' ? null : p;
    } else if (line.startsWith('+++ ')) {
      const p = line.slice(4);
      file.newPath = p === '/dev/null' ? null : p;
    }
  }
  return files;
}

function diffTotals(oldRef, newRef) {
  const patch = git([
    '-c',
    'core.quotePath=false',
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--unified=0',
    '--no-prefix',
    oldRef,
    newRef,
  ]);
  const totals = emptyTotals();
  const cache = new Map();
  for (const file of parseDiff(patch)) {
    const added = file.added.length;
    const deleted = file.deleted.length;
    if (added === 0 && deleted === 0) continue;
    totals.all.added += added;
    totals.all.deleted += deleted;
    if (isTestFile(file.oldPath) || isTestFile(file.newPath)) continue;
    totals.noTests.added += added;
    totals.noTests.deleted += deleted;
    totals.noTestsNoComments.added += countCommentAwareLines(file.added, file.newPath, newRef, cache);
    totals.noTestsNoComments.deleted += countCommentAwareLines(file.deleted, file.oldPath, oldRef, cache);
  }
  return totals;
}

function resolveCommit(ref) {
  const found = tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (found === null) throw new Error(`不是有效的提交：${ref}`);
  return found.trim();
}

function parentOf(commit) {
  const found = tryGit(['rev-parse', '--verify', '--quiet', `${commit}^`]);
  return found === null ? null : found.trim();
}

let cachedEmptyTree = null;

function emptyTreeHash() {
  if (cachedEmptyTree === null) {
    cachedEmptyTree = git(['hash-object', '-t', 'tree', '--stdin'], '').trim();
  }
  return cachedEmptyTree;
}

function shortHashOf(commit) {
  return git(['rev-parse', '--short', commit]).trim();
}

function subjectOf(commit) {
  return git(['show', '-s', '--format=%s', commit]).trim();
}

function parseArgs(argv) {
  let target = '';
  let sum = false;
  let help = false;
  for (const arg of argv) {
    if (arg === '--sum') sum = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (arg.startsWith('-')) throw new Error(`未知选项：${arg}`);
    else if (target !== '') throw new Error('一次只能统计一个提交或一个范围');
    else target = arg;
  }
  return { target, sum, help };
}

function resolveTarget(rawTarget) {
  const target = rawTarget.trim();
  const triple = /^(.+?)\.\.\.(.+)$/.exec(target);
  if (triple) {
    const left = resolveCommit(triple[1]);
    const right = resolveCommit(triple[2]);
    return {
      kind: 'range',
      raw: target,
      oldRef: git(['merge-base', left, right]).trim(),
      newRef: right,
    };
  }
  const range = /^(.+?)\.\.(.+)$/.exec(target);
  if (range) {
    return {
      kind: 'range',
      raw: target,
      oldRef: resolveCommit(range[1]),
      newRef: resolveCommit(range[2]),
    };
  }
  return { kind: 'single', raw: target, commit: resolveCommit(target) };
}

function printHelp() {
  console.log(
    [
      'Git 改动量统计',
      '',
      '用法：',
      '  node dsh-pet/scripts/git-change-stats.mjs <rev> [--sum]',
      '  node dsh-pet/scripts/git-change-stats.mjs <base>..<tip> [--sum]',
      '  node dsh-pet/scripts/git-change-stats.mjs <base>...<tip> [--sum]',
      '',
      '提交与范围：',
      '  单个提交对比第一父提交；根提交对比空树。',
      '  A..B 是 A 到 B 的净 diff（不包含 A 自身的提交；要包含 A，用 A^..B）。',
      '  A...B 从 A、B 的共同祖先到 B。',
      '  --sum 只对范围生效：对区间内每个非合并提交分别统计后相加；缺省是净 diff。',
      '',
      '三行口径：',
      '  默认 diff                 全部文件、测试文件与注释都计入',
      '  去除测试文件              排除 tests/test/__tests__/__mocks__/__snapshots__ 目录及 *.test.* / *.spec.*',
      '  去除测试文件和注释        再排除 JS/TS 代码文件里的整行注释（.ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts）',
      '',
      '注释按 TypeScript 解析器识别，字符串、模板字符串和正则中的注释符不会被误判；',
      '文档、配置和其它语言文件按原文统计；空白行仍计入。二进制文件没有行数。',
    ].join('\n'),
  );
}

function printTotals(label, mode, totals) {
  const rows = [
    ['默认 diff', totals.all],
    ['去除测试文件', totals.noTests],
    ['去除测试文件和注释', totals.noTestsNoComments],
  ];
  console.log(`目标：${label}`);
  console.log(`模式：${mode}`);
  console.log('口径（+新增 / -删除 / 合计）：');
  for (const [name, counts] of rows) {
    console.log(`  ${name}：+${counts.added} / -${counts.deleted} / 合计 ${counts.added + counts.deleted}`);
  }
  console.log('说明：注释只处理 JS/TS 代码文件的整行注释；其他文件按原行数计，空白行仍计入。');
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      printHelp();
      return;
    }
    if (options.target === '') {
      console.error('请提供提交或范围（--help 查看用法）');
      process.exitCode = 1;
      return;
    }
    repoRoot = runGitAt(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
    const target = resolveTarget(options.target);

    if (target.kind === 'single') {
      const parent = parentOf(target.commit);
      const oldRef = parent ?? emptyTreeHash();
      printTotals(
        `${shortHashOf(target.commit)} ${subjectOf(target.commit)}`,
        parent ? '单个提交（相对第一父提交）' : '根提交（相对空树）',
        diffTotals(oldRef, target.commit),
      );
      return;
    }

    if (options.sum) {
      const commits = git(['rev-list', '--reverse', '--no-merges', `${target.oldRef}..${target.newRef}`])
        .trim()
        .split('\n')
        .filter(Boolean);
      const totals = emptyTotals();
      for (const commit of commits) {
        addTotals(totals, diffTotals(parentOf(commit) ?? emptyTreeHash(), commit));
      }
      printTotals(target.raw, `逐提交相加（${commits.length} 个非合并提交）`, totals);
      return;
    }

    const count = git(['rev-list', '--count', `${target.oldRef}..${target.newRef}`]).trim();
    printTotals(target.raw, `整体净 diff（${count} 个提交）`, diffTotals(target.oldRef, target.newRef));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

main();
