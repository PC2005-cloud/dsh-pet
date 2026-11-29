/**
 * 活动判据：一条会话还有没有在跑的活（后台任务、子代理、活跃提醒）。
 *
 * 通知与工作状态共用这一份判据与同一个延迟，保证「弹不弹完成」与「写不写完成态」在同一时刻
 * 得出同一个结论。判据不可用（宿主没组合 workspace、伪 ctx 没有 waterfall、抛错）一律 false＝放行。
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
