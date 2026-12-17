/**
 * 对话历史的解析与签名：把宿主 `GET /chat` 的响应收窄成可渲染的消息列表。
 * 只做纯数据变换（不碰 DOM、不发请求），便于单测；渲染与轮询在 chat/dialog。
 * @module dsh-pet/src/shared/chat/history
 */

/** 一条可渲染的历史消息；坏条目在解析阶段就被丢掉。 */
export interface ChatHistoryMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/**
 * `GET /chat` 响应体 → 消息列表。
 *
 * @param body - 响应 JSON（未校验）。
 * @returns 角色与正文都合法的消息（保持原顺序）；坏条目直接丢弃。
 */
export function parseChatHistory(body: unknown): ChatHistoryMessage[] {
  const raw = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(raw)) return [];
  const out: ChatHistoryMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (typeof m.content !== 'string' || m.content === '') continue;
    out.push({ role: m.role, content: m.content });
  }
  return out;
}

/** 历史内容的签名：轮询时用它判断要不要重绘，避免每 2 秒重建一次 DOM 把滚动位置打断。 */
export function historySignature(messages: readonly ChatHistoryMessage[]): string {
  return messages.map((m) => m.role[0] + ':' + m.content.length + ':' + m.content).join('\u0001');
}
