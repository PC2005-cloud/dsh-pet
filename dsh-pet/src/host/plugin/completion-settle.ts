/**
 * 完成态的延迟判定：回合结束后先查这条会话还有没有活，确认空闲才允许写完成态。
 *
 * 与通知的活动门共用同一个延迟；本模块只管定时器与代际，不碰 store——写什么由 commit 决定。
 * 有活时不写、不清理、不补发：没有完成事件，就不产生完成状态。
 * @module dsh-pet/src/host/plugin/completion-settle
 */
import { ACTIVITY_GATE_DELAY_MS } from './session-activity.ts';

/** 完成态判定器的依赖。 */
export type CompletionSettleDeps = {
  /** 这条会话是否还有在跑的活；查询失败按无活处理，由实现方保证不抛错。 */
  hasRunningWork: (sessionId: string) => Promise<boolean>;
  /** 延迟；默认与通知活动门一致。 */
  delayMs?: number;
};

/** 完成态判定器。 */
export type CompletionSettle = {
  /**
   * 本回合完成：作废旧代际并挂一次判定；同会话后到覆盖先到。
   *
   * @param sessionId - 会话标识。
   * @param commit - 确认空闲后执行；有活或期间来了新事件都不会调用。
   */
  schedule: (sessionId: string, commit: () => void) => void;
  /** 任一后续事件：作废该会话待判定的结果并清掉定时器。 */
  invalidate: (sessionId: string) => void;
  /** 会话结束（中止等）：清掉定时器与代际，不执行任何判定。 */
  forget: (sessionId: string) => void;
  /** 卸载：清掉全部定时器；之后 `schedule` 不再生效。 */
  dispose: () => void;
};

/**
 * 造一个完成态判定器。
 *
 * @param deps - 活动判据与延迟。
 * @returns 判定器；`dispose` 后不可复用。
 */
export function createCompletionSettle(deps: CompletionSettleDeps): CompletionSettle {
  const delayMs = deps.delayMs ?? ACTIVITY_GATE_DELAY_MS;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const generations = new Map<string, number>();
  let disposed = false;

  const invalidate = (sessionId: string): void => {
    generations.set(sessionId, (generations.get(sessionId) ?? 0) + 1);
    const timer = timers.get(sessionId);
    if (timer === undefined) return;
    clearTimeout(timer);
    timers.delete(sessionId);
  };

  /** 判定落定后释放该会话的代际键：此时已无定时器、也无在途判定，键留着只是泄漏。 */
  const release = (sessionId: string, generation: number): void => {
    if (generations.get(sessionId) === generation) generations.delete(sessionId);
  };

  const forget = (sessionId: string): void => {
    const timer = timers.get(sessionId);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(sessionId);
    }
    generations.delete(sessionId);
  };

  const schedule = (sessionId: string, commit: () => void): void => {
    if (disposed) return;
    invalidate(sessionId); // 代际 +1：之后任何事件再 invalidate 都会让这次判定作废
    const generation = generations.get(sessionId) ?? 0;
    const timer = setTimeout(() => {
      timers.delete(sessionId);
      void (async () => {
        try {
          if (await deps.hasRunningWork(sessionId)) {
            // 有活：不写、不清理、不补发；本次判定到此为止，释放键。
            release(sessionId, generation);
            return;
          }
        } catch {
          /* 判据抛错按放行处理，与通知链路一致 */
        }
        if (disposed || generations.get(sessionId) !== generation) return;
        commit();
        release(sessionId, generation);
      })();
    }, delayMs);
    timers.set(sessionId, timer);
  };

  const dispose = (): void => {
    disposed = true;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    generations.clear();
  };

  return { schedule, invalidate, forget, dispose };
}
