/**
 * 活动判据：一条会话还有没有在跑的活（后台任务、子代理）。
 * @module dsh-pet/src/host/plugin/session-activity
 */
import { hasBlockingActivity } from '../notify-events.ts';
import type { HostContext } from './context.ts';

/** 完成事件后延迟查活动的时长；两条链路共用，避免同一回合在不同时刻得到相反结论。 */
export const ACTIVITY_GATE_DELAY_MS = 1500;

/** waterfall 只用到签名本身：DSH 未导出该事件的请求/响应类型，这里宽松声明（与 ctx 同为 any 的现状一致）。 */
type Waterfall = (name: string, request: unknown, next: () => Promise<unknown[]>) => Promise<unknown>;

/**
 * 这条会话是否还有在跑的活。
 *
 * @param ctx - 宿主上下文；没有 `waterfall` 的伪 ctx 视为判据不可用。
 * @param sessionId - 会话标识。
 * @returns 存在阻塞活动为 `true`；判据不可用或查询失败为 `false`（放行）。
 */
export async function hasRunningWork(ctx: HostContext, sessionId: string): Promise<boolean> {
  const waterfall = (ctx as { waterfall?: Waterfall }).waterfall;
  if (typeof waterfall !== 'function') return false;
  try {
    const activity = await waterfall.call(ctx, 'workspace/session-activity', { sessionId }, () => Promise.resolve([]));
    return hasBlockingActivity(activity);
  } catch {
    return false; // 查询失败不阻塞完成态（与「判据不可用时放行」同一策略）
  }
}

/**
 * 这条会话的 Agent 是否仍在回合中（`workspace/session-activity` 的 `turn` 族）。
 *
 * `turn` 族由 dsh-agent 的 AgentRegistry 在 Agent `status === 'running'` 时加进活动表（等审批/等回答的回合也算）。
 * 供非终态静默看门狗到期复核：有 `turn` = 回合还在跑，看门狗应续期而不是当作陈旧状态清掉。
 *
 * @param ctx - 宿主上下文；没有 `waterfall` 的伪 ctx 视为判据不可用。
 * @param sessionId - 会话标识。
 * @returns Agent 仍在回合中为 `true`；判据不可用或查询失败为 `false`（维持旧行为：到期清掉）。
 */
export async function hasLiveTurn(ctx: HostContext, sessionId: string): Promise<boolean> {
  const waterfall = (ctx as { waterfall?: Waterfall }).waterfall;
  if (typeof waterfall !== 'function') return false;
  try {
    const activity = await waterfall.call(ctx, 'workspace/session-activity', { sessionId }, () => Promise.resolve([]));
    return Array.isArray(activity) && activity.some((item) => (item as { kind?: unknown } | null)?.kind === 'turn');
  } catch {
    return false; // 查询失败按「没有在跑」处理，维持旧的到期清理行为
  }
}
