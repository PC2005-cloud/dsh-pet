/**
 * 完成态的延迟判定：回合结束后确认会话已空闲，才调用调用方给的 commit。
 *
 * 本模块只管定时器与代际，不碰 store；写什么由 commit 决定。
 * @module dsh-pet/src/host/plugin/completion-settle
 */
import { ACTIVITY_GATE_DELAY_MS } from './session-activity.ts';

/** 首次判定「还有活」之后的周期复查间隔（ms）：后台任务静默收尾且无新回合事件时靠它及时回收。 */
export const ACTIVITY_RECHECK_DELAY_MS = 5000;

/** 完成态判定器的依赖。 */
export type CompletionSettleDeps = {
  /** 这条会话是否还有在跑的活；查询失败按无活处理，由实现方保证不抛错。 */
  hasRunningWork: (sessionId: string) => Promise<boolean>;
  /** 首次判定延迟；默认与通知活动门一致。 */
  delayMs?: number;
  /** 首次判定有活后的复查间隔；默认 5s。 */
  recheckMs?: number;
};

/** 完成态判定器。 */
export type CompletionSettle = {
  /**
   * 本回合完成：作废旧代际并挂一次判定；同会话后到覆盖先到。
   *
   * @param sessionId - 会话标识。
   * @param commit - 首次确认空闲后执行；有活或期间来了新事件都不会调用。
   * @param onSettledAfterBusy - 可选；首次判定有活后按周期复查，确认后台活全部结束后执行静默回收。
   */
  schedule: (sessionId: string, commit: () => void, onSettledAfterBusy?: () => void) => void;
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
  const recheckMs = deps.recheckMs ?? ACTIVITY_RECHECK_DELAY_MS;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const generations = new Map<string, number>();
  let nextGeneration = 0;
  let disposed = false;

  /** 清掉某会话挂起的定时器与当前有效代际：不分配新代际，避免未挂起会话空占 Map 以及 forget 后的 ABA 复用。 */
  const clearPending = (sessionId: string): void => {
    const timer = timers.get(sessionId);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(sessionId);
    }
    generations.delete(sessionId);
  };

  const invalidate = (sessionId: string): void => {
    clearPending(sessionId);
  };

  /** 判定落定后释放该会话的代际键：此时已无定时器、也无在途判定，先释放再回调避免同步重入被误删。 */
  const release = (sessionId: string, generation: number): void => {
    if (generations.get(sessionId) === generation) generations.delete(sessionId);
  };

  const forget = (sessionId: string): void => {
    clearPending(sessionId);
  };

  /** 首次判定仍有后台活时继续周期复查，直到后台活结束（触发静默回收）或被新事件/卸载打断。 */
  const armRecheck = (sessionId: string, generation: number, onSettledAfterBusy: () => void): void => {
    if (disposed || generations.get(sessionId) !== generation) return;
    const prev = timers.get(sessionId);
    if (prev !== undefined) clearTimeout(prev);
    const timer = setTimeout(() => {
      timers.delete(sessionId);
      void (async () => {
        let busy = false;
        try {
          busy = await deps.hasRunningWork(sessionId);
        } catch {
          /* 判据抛错按无活处理，避免因查询异常永久滞留 */
        }
        if (disposed || generations.get(sessionId) !== generation) return;
        if (busy) {
          armRecheck(sessionId, generation, onSettledAfterBusy);
          return;
        }
        release(sessionId, generation);
        onSettledAfterBusy();
      })();
    }, recheckMs);
    timer.unref?.();
    timers.set(sessionId, timer);
  };

  const schedule = (sessionId: string, commit: () => void, onSettledAfterBusy?: () => void): void => {
    if (disposed) return;
    clearPending(sessionId);
    // 实例级单调递增代际：即使旧 await 期间经历过 forget + 重新 schedule，代际号也绝不回卷碰撞。
    const generation = ++nextGeneration;
    generations.set(sessionId, generation);
    const timer = setTimeout(() => {
      timers.delete(sessionId);
      void (async () => {
        try {
          if (await deps.hasRunningWork(sessionId)) {
            if (disposed || generations.get(sessionId) !== generation) return;
            // 有活：不写完成态；若调用方给了后续回收回调，则继续周期复查直到后台活结束。
            if (onSettledAfterBusy) armRecheck(sessionId, generation, onSettledAfterBusy);
            else release(sessionId, generation);
            return;
          }
        } catch {
          /* 判据抛错按放行处理，与通知链路一致 */
        }
        if (disposed || generations.get(sessionId) !== generation) return;
        release(sessionId, generation);
        commit();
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
