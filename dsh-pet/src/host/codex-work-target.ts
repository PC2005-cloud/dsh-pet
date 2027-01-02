/**
 * Codex 工作目标协议：把 ChatGPT 对话的 thread_id 转成桌面深链并交给系统 opener。
 * 只注册 open-work-target 的 codex 处理器；不查询 ChatGPT 会话，也不改变 DSH 原生唤起路径。
 * @module dsh-pet/src/host/codex-work-target
 */
import { listOpenWorkTargets, registerOpenWorkTarget, type OpenWorkTargetDefinition } from './open-work-target.ts';
import { openUrlCommand, spawnOpener } from './reveal.ts';

/** ChatGPT 桌面端本地对话的工作目标协议标识。 */
export const CODEX_PROTOCOL = 'codex';

/** thread_id 的长度上限；超过它属于畸形输入，不作为路径段编码。 */
const MAX_THREAD_ID_CHARS = 256;

/** thread_id 不允许包含控制字符，避免进入系统 URL 处理器时出现不可见字符。 */
function hasControlCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * 根据 ChatGPT 对话的 thread_id 生成官方深链。
 *
 * @param id - ChatGPT hooks 提供的根对话 thread_id。
 * @returns `codex://threads/<thread-id>`，其中 thread_id 作为单个路径段编码。
 * @throws {TypeError} id 为空、超过长度上限或包含控制字符时。
 */
export function codexThreadUrl(id: string): string {
  const threadId = id.trim();
  if (threadId === '' || threadId.length > MAX_THREAD_ID_CHARS || hasControlCharacter(threadId)) {
    throw new TypeError('codex thread id 无效');
  }
  return 'codex://threads/' + encodeURIComponent(threadId);
}

/** 用系统 opener 打开已经校验过的 Codex 深链。 */
async function openSystemUrl(url: string): Promise<void> {
  const outcome = await spawnOpener(openUrlCommand(process.platform, url));
  if (!outcome.revealed) throw new Error(`无法打开 Codex：${outcome.message ?? outcome.reason}`);
}

/**
 * 构造 Codex 工作目标处理器。
 *
 * @param openUrl - 执行系统打开的依赖；测试可注入替身，缺省使用跨平台 opener。
 * @returns open-work-target 的 codex 协议定义。
 */
export function createCodexWorkTarget(
  openUrl: (url: string) => Promise<void> = openSystemUrl,
): OpenWorkTargetDefinition {
  return {
    protocol: CODEX_PROTOCOL,
    async open({ id }) {
      await openUrl(codexThreadUrl(id));
    },
  };
}

/**
 * 确保内置 Codex 工作目标已注册；重复装配无副作用，不覆盖同名处理器。
 */
export function ensureCodexWorkTarget(): void {
  if (listOpenWorkTargets().protocols.includes(CODEX_PROTOCOL)) return;
  registerOpenWorkTarget(createCodexWorkTarget());
}
