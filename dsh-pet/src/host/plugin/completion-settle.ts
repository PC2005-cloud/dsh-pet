/**
 * 完成态的延迟判定：回合结束后确认会话已空闲，才调用调用方给的 commit。
 *
 * 查到仍有后台活动时保留待收尾状态，等活动结束信号重排判定；
 * 本模块只管定时器、代际与待收尾状态，不碰 store；写什么由调用方给的 commit 决定。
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
  /**
   * 后台活动结束：对仍在等待的会话重排一次判定。
   *
   * 仍有活动则继续保留待收尾；确认排空后执行最初挂起的 commit。
   *
   * @param sessionId - 会话标识。
   */
  recheck: (sessionId: string) => void;
  /** 新回合或新工作：作废该会话的待判定结果并清掉定时器，连同待收尾状态。 */
  invalidate: (sessionId: string) => void;
  /** 会话结束（中止等）：清掉定时器、待收尾状态与代际，不执行任何判定。 */
  forget: (sessionId: string) => void;
  /** 卸载：清掉全部定时器与待收尾状态；之后 `schedule` / `recheck` 不再生效。 */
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
  /** 每会话待收尾动作：后台活动排空后仍执行这份原提交。 */
  const waiting = new Map<string, () => void>();
  /** 实例级单调代际：旧异步判定永远不会撞上后来分配的新代际。 */
  let generationSeq = 0;
  let disposed = false;

  const clearTimer = (sessionId: string): void => {
    const timer = timers.get(sessionId);
    if (timer === undefined) return;
    clearTimeout(timer);
    timers.delete(sessionId);
  };

  /** 判定落定后释放该会话的代际键：此时已无定时器、也无在途判定，键留着只是泄漏。 */
  const release = (sessionId: string, generation: number): void => {
    if (generations.get(sessionId) === generation) generations.delete(sessionId);
  };

  /** 分配新代际并清掉旧定时器；待收尾动作由调用方决定是新建、替换还是保留。 */
  const beginCheck = (sessionId: string, done: () => void): void => {
    clearTimer(sessionId);
    waiting.set(sessionId, done);
    generationSeq += 1;
    const generation = generationSeq;
    generations.set(sessionId, generation);
    const timer = setTimeout(() => {
      timers.delete(sessionId);
      void (async () => {
        let busy = false;
        try {
          busy = await deps.hasRunningWork(sessionId);
        } catch {
          /* 判据抛错按放行处理，与通知链路一致 */
        }
        if (disposed || generations.get(sessionId) !== generation) return;
        const finish = waiting.get(sessionId);
        if (finish === undefined) return;
        if (busy) {
          // 还有活：保留待收尾，等下一个活动结束信号重排；本次不写、不清理、不补发。
          release(sessionId, generation);
          return;
        }
        waiting.delete(sessionId);
        finish();
        release(sessionId, generation);
      })();
    }, delayMs);
    timers.set(sessionId, timer);
  };

  const schedule = (sessionId: string, commit: () => void): void => {
    if (disposed) return;
    beginCheck(sessionId, commit);
  };

  const recheck = (sessionId: string): void => {
    if (disposed) return;
    const commit = waiting.get(sessionId);
    if (commit === undefined) return;
    beginCheck(sessionId, commit);
  };

  const invalidate = (sessionId: string): void => {
    generationSeq += 1;
    generations.set(sessionId, generationSeq);
    clearTimer(sessionId);
    waiting.delete(sessionId);
  };

  const forget = (sessionId: string): void => {
    clearTimer(sessionId);
    generations.delete(sessionId);
    waiting.delete(sessionId);
  };

  const dispose = (): void => {
    disposed = true;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    generations.clear();
    waiting.clear();
  };

  return { schedule, recheck, invalidate, forget, dispose };
}
