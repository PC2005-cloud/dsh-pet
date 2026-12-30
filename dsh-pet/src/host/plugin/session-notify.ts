/**
 * 会话事件到系统通知的判定：完成提醒、终止清理与活动去抖。
 *
 * 不订阅事件（订阅在装配层），不渲染气泡；只做纯判定与定时器。
 * 依赖由 apply 显式传入（见输入类型），模块内不读全局、不建单例。
 * @module dsh-pet/src/host/plugin/session-notify
 */
import { reduceNotifyFrame, withSessionId, type HostNotifyFrame } from '../notify-events.ts';
import { type WorkStatusTurnContext } from '../work-status.ts';
import { ACTIVITY_GATE_DELAY_MS, hasRunningWork } from './session-activity.ts';
import type { WorkStatusBridge } from './work-status-bridge.ts';
import type { HostSetup } from './setup.ts';
import type { HostContext } from './context.ts';

/** 在途调用的键：宿主给的 `callId`；没有标识时用临时 `Symbol` 占位。 */
export type ToolCallKey = string | symbol;

/** 每会话在途调用的记账表：会话标识 → （调用键 → 气泡文案）。 */
export type ToolCallLedger = Map<string, Map<ToolCallKey, string>>;

/** 会话通知的输入：装配期对象与更早的工厂。 */
export type SessionNotifyInput = {
  /** 宿主上下文（apply 收到的那一个）。 */
  ctx: HostContext;
} & Pick<WorkStatusBridge, 'publishWorkStatus'> &
  Pick<HostSetup, 'state'> &
  Pick<HostSetup, 'workStatus'>;

/**
 * 创建会话通知。
 */
export function createSessionNotify(deps: SessionNotifyInput) {
  const { ctx, publishWorkStatus, state, workStatus } = deps;
  // 系统通知帧：host 监听 DSH 宿主事件生成通知帧（帧契约与 shared/notify.ts 一致），写进 S 的
  // sections.notify，浏览器轮询 /state 后弹 toast。
  // 单槽（后到覆盖先到）：1 秒内连弹多条本身没有意义，所以不带 seq / 增量帧队列。
  const pushNotifyFrame = (frame: HostNotifyFrame): void => {
    state.writeSection('notify', frame);
  };

  const turnFlags = new Map<string, WorkStatusTurnContext>();

  /** 终态（success/error）展示窗口定时器：约 5s 后清掉该会话条目，陈旧完成态不再浮上来。 */
  const terminalTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const TERMINAL_KEEP_MS = 5 * 1000;

  /**
   * 每会话最近一条 todo 文案：工具跑完要把气泡「还」给它。没有这份缓存，`tool/result` 写 null
   * 就只能回落到通用档位文案，用户刚看到的清单进度会被抹掉。
   */
  const lastTodoText = new Map<string, string | null>();

  /**
   * 每会话最后一段回复文本：完成通知的正文靠它。排完成通知时取用即出队，改由待发通知持有到发送
   * 或取消；不留在表里，避免跨回合串文本。
   */
  const lastReplyText = new Map<string, string>();

  /**
   * 每会话在途调用的详情：键为调用标识（缺标识时用临时 `Symbol`），值为气泡文案。
   * 结果事件只删自己那一条，并行调用因此不会互相顶掉，全部删完才回落 todo 文案。
   */
  const toolsInFlight: ToolCallLedger = new Map();

  /** 取消某会话待执行的终态清理：会话已回到非终态，那次清理到点后既不清理也不重排，留着只会误导 */
  const cancelTerminalCleanup = (sessionId: string): void => {
    const t = terminalTimers.get(sessionId);
    if (t === undefined) return;
    clearTimeout(t);
    terminalTimers.delete(sessionId);
  };

  /** 排一个终态清理定时器（每会话一个，已排则跳过） */
  const scheduleTerminalCleanup = (sessionId: string): void => {
    if (terminalTimers.has(sessionId)) return;
    const t = setTimeout(() => {
      terminalTimers.delete(sessionId);
      const sessionState = workStatus.stateOf(sessionId);
      if (sessionState === 'success' || sessionState === 'error') {
        workStatus.clear(sessionId); // 条目连同它的任务详情文案一起消失，不残留到后续活动
        turnFlags.delete(sessionId);
        lastTodoText.delete(sessionId); // 会话都没了，这两份按会话记的缓存也一起清（防泄漏）
        toolsInFlight.delete(sessionId);
        publishWorkStatus(); // 清完要写 S：否则前端一直挂着那条陈旧完成态
      }
    }, TERMINAL_KEEP_MS);
    terminalTimers.set(sessionId, t);
  };

  // 通知活动门（issue #114）：「对话完成」先挂起，到点确认这条会话确实没活了再弹。
  // 还有活时不丢弃这一帧，保留待发内容；后台活动结束后由 job/settled 重查，新回合接管则取消。
  // 判据与延迟见 session-activity；不能同步查：turn/end 是在回合体的 finally 里追加的，
  // 同步那一刻该回合自己仍是 running，照「任一非空就不弹」写会把通知全吞掉。
  /** 每会话一个待查定时器（同会话连续收尾只保留最后一次：后到覆盖先到，与单槽帧同语义） */
  const notifyActivityTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** 每会话待发的完成通知：事件与正文在挂起时固定，活动门重查复用同一份。 */
  const pendingCompletions = new Map<string, { event: unknown; replyText: string | undefined; generation: number }>();
  /** 实例级单调代际：旧异步查询结果不会撞上后来的重查或新完成。 */
  let notifyGenerationSeq = 0;

  /** 清掉某会话的待查定时器，不动待发内容。 */
  const clearCompletionNotifyTimer = (sessionId: string): void => {
    const prev = notifyActivityTimers.get(sessionId);
    if (prev === undefined) return;
    clearTimeout(prev);
    notifyActivityTimers.delete(sessionId);
  };

  /** 挂一帧完成通知并排活动门；还有活时保留待发内容，等 job/settled 重查。 */
  const armCompletionNotify = (sessionId: string, event: unknown, replyText: string | undefined): void => {
    clearCompletionNotifyTimer(sessionId);
    notifyGenerationSeq += 1;
    const generation = notifyGenerationSeq;
    pendingCompletions.set(sessionId, { event, replyText, generation });
    notifyActivityTimers.set(
      sessionId,
      setTimeout(() => {
        notifyActivityTimers.delete(sessionId);
        void (async () => {
          const current = pendingCompletions.get(sessionId);
          if (current === undefined || current.generation !== generation) return;
          if (await hasRunningWork(ctx, sessionId)) return; // 还有活：保留待发，等活动结束信号重查
          const pending = pendingCompletions.get(sessionId);
          if (pending === undefined || pending.generation !== generation) return;
          pendingCompletions.delete(sessionId);
          const frame = reduceNotifyFrame(pending.event as Parameters<typeof reduceNotifyFrame>[0], pending.replyText);
          // 这条延迟路径（活动门等 1.5s 确认没活了才推的「对话完成」）最常被点，同样要带会话 id
          if (frame) pushNotifyFrame(withSessionId(frame, sessionId));
        })();
      }, ACTIVITY_GATE_DELAY_MS),
    );
  };

  /** 排一个完成通知：取走回复正文并挂起，由活动门确认后再弹。 */
  const scheduleCompletionNotify = (sessionId: string, event: unknown): void => {
    // 取用即出队：同一回合的 assistant/message 已经到齐；待发通知负责持有到发送或取消。
    const replyText = lastReplyText.get(sessionId);
    lastReplyText.delete(sessionId);
    armCompletionNotify(sessionId, event, replyText);
  };

  /** 后台活动结束：有待发完成通知就重排一次活动门；没有则忽略。 */
  const recheckCompletionNotify = (sessionId: string): void => {
    const pending = pendingCompletions.get(sessionId);
    if (pending === undefined) return;
    armCompletionNotify(sessionId, pending.event, pending.replyText);
  };

  /** 新回合或会话收尾：取消待发完成通知与定时器。 */
  const cancelCompletionNotify = (sessionId: string): void => {
    clearCompletionNotifyTimer(sessionId);
    pendingCompletions.delete(sessionId);
  };

  /** 卸载：清掉全部通知定时器与待发完成通知。 */
  const clearCompletionNotify = (): void => {
    for (const timer of notifyActivityTimers.values()) clearTimeout(timer);
    notifyActivityTimers.clear();
    pendingCompletions.clear();
  };

  return {
    pushNotifyFrame,
    turnFlags,
    terminalTimers,
    lastTodoText,
    lastReplyText,
    toolsInFlight,
    cancelTerminalCleanup,
    scheduleTerminalCleanup,
    scheduleCompletionNotify,
    recheckCompletionNotify,
    cancelCompletionNotify,
    clearCompletionNotify,
  };
}
/** 会话通知的产出（供下游工厂按需 Pick）。 */
export type SessionNotify = ReturnType<typeof createSessionNotify>;
