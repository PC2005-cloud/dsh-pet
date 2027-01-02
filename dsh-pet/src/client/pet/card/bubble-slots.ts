/**
 * 气泡单槽：余额、说话、工作状态三种气泡的显隐、停留计时与优先级选择。
 * 不负责何时点亮与动画联动：tick 判定、抽动画、打日志都在 PetCard；也不负责外观，哑组件在 client/bubble.ts。
 * 依赖注入的 react 与两个气泡组件；三个停留计时器都归本模块清理。
 * 不变量：同一时刻只渲染一个气泡，优先级依次为终态任务、说话、余额、非终态任务。
 * @module dsh-pet/src/client/pet/card/bubble-slots
 */
import { balancePageCount as balancePageCountOf, type BalanceState } from '../../../shared/balance/index.ts';
import {
  BUBBLE_HOLD_IDLE,
  bubbleHoldRemainingMs,
  reduceBubbleHold,
  utteranceToHold,
  type BubbleHoldEvent,
  type BubbleHoldState,
} from '../../../shared/bubble-hold.ts';
import { subscribeVoiceState, subscribeVoiceUtterance, type VoiceState } from '../../../shared/voice.ts';
import type { EnvState } from '../../../shared/state.ts';
import { BUBBLE_DURATION_MS } from '../timings.ts';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type * as ReactNS from 'react';
import type { jsx } from 'react/jsx-runtime';

/** 当前该挂哪个气泡；`none` 表示哪个条件都不成立。 */
export type BubbleSlot = 'note' | 'todo' | 'work-terminal' | 'whisper' | 'balance' | 'env' | 'work' | 'none';

/** 优先级判定的输入：全部是渲染期的既成事实，判定本身不产生副作用。 */
export interface BubbleSlotInput {
  /** 笔记面板是否打开；打开时独占槽位。排在待办之前：从待办点「📝 N」跳进笔记后，
   *  两个面板可能同时处于「开着」的状态，此时应当显示笔记那一层（用户最后进的是它）。 */
  noteOn: boolean;
  /** 待办面板是否打开；打开时独占槽位，其余气泡一律让位。 */
  todoOn: boolean;
  /** 工作状态是否为终态（success / error）。 */
  workTerminal: boolean;
  /** 工作气泡是否点亮。 */
  workOn: boolean;
  /** 工作气泡文本。 */
  workText: string | null;
  /** 配置是否启用工作状态联动。 */
  workStatusEnabled: boolean;
  /** 说话气泡是否点亮。 */
  whisperOn: boolean;
  /** 说话气泡文本。 */
  whisperText: string | null;
  /** 余额气泡是否点亮。 */
  balanceOn: boolean;
  /** 余额数据是否已拉到；null 表示尚未拉到。 */
  balanceAvailable: boolean;
  /** 配置是否启用余额。 */
  balanceEnabled: boolean;
  /** 本次余额是否手动请求；手动请求不受开关门控。 */
  balanceManual: boolean;
  /** 环境气泡是否点亮。 */
  envOn: boolean;
  /** 环境数据是否已到达；null 表示还没有可用数据。 */
  envAvailable: boolean;
}

/**
 * 决定当前挂哪个气泡。
 *
 * 终态任务只活 10s，所以不让位；非终态常驻，让位 10s 没有损失。
 *
 * @param input - 各气泡的显隐与开关。
 * @returns 命中的槽位；都不成立时为 `none`。
 */
export function decideBubbleSlot(input: BubbleSlotInput): BubbleSlot {
  // 面板是用户主动打开的窗口：它占槽时其余气泡一律让位，关掉后按原规则恢复。
  // 笔记排在待办之前——两个面板都「开着」时，用户最后进的是笔记那一层。
  if (input.noteOn) return 'note';
  if (input.todoOn) return 'todo';
  if (input.workTerminal && input.workOn && input.workText && input.workStatusEnabled) return 'work-terminal';
  if (input.whisperOn && input.whisperText) return 'whisper';
  if (input.balanceOn && input.balanceAvailable && (input.balanceEnabled || input.balanceManual)) return 'balance';
  // 环境排在余额之后：它是用户主动查的一次性结果，但不如余额那种「实时花销」紧迫
  if (input.envOn && input.envAvailable) return 'env';
  if (input.workOn && input.workText && input.workStatusEnabled) return 'work';
  return 'none';
}

/**
 * 余额气泡的可翻页数。
 *
 * 页数规则归 shared（与每页内容同源），这里只补一个「还没有结果」的兜底。
 *
 * @param balance - 最近一次余额结果；`null` 表示这一拍还没有数据。
 * @returns 页数，至少 1。
 */
export function balancePageCount(balance: BalanceState | null): number {
  return balance ? balancePageCountOf(balance) : 1;
}

/** 余额气泡组件；props 与 `client/bubble.ts` 的 BalanceBubble 一致。 */
export type BalanceBubbleComponent = (props: {
  state: BalanceState;
  on: boolean;
  index: number;
  onCycle: () => void;
}) => ReactNode;

/** 说话气泡组件；配图二选一，props 与 `client/bubble.ts` 的 WhisperBubble 一致。 */
export type WhisperBubbleComponent = (props: {
  text: string;
  image?: string;
  url?: string;
  assetRoot?: string;
  on: boolean;
  /** 可点时的回调；工作气泡用它跳会话，缺省即不可点。 */
  onClick?: (e: ReactNS.MouseEvent<HTMLDivElement>) => void;
  /** 戳破回调；只有说话气泡给，工作状态气泡给的是 onClick。 */
  onPop?: () => void;
}) => ReactNode;

/** 注入的 react 能力。 */
export interface BubbleSlotsRuntime {
  /** 创建元素。 */
  h: typeof jsx;
  /** 状态。 */
  useState: <T>(init: T) => [T, Dispatch<SetStateAction<T>>];
  /** 引用。 */
  useRef: <T>(initial: T) => ReactNS.MutableRefObject<T>;
  /** 副作用；用于卸载时清计时器。 */
  useEffect: (effect: ReactNS.EffectCallback, deps?: ReactNS.DependencyList) => void;
}

/** 待办面板气泡组件；props 与 `client/todo-bubble.ts` 的 TodoBubble 一致。 */
export type TodoBubbleComponent = (props: {
  on: boolean;
  onClose: () => void;
  /** 点某条待办的「📝 N」时回调，由槽位切到笔记面板。 */
  onOpenNote?: (noteId: string) => void;
  /** 点头部「打开笔记」时回调：切到笔记面板的列表屏。 */
  onOpenNotes?: () => void;
}) => ReactNode;

/** 笔记面板气泡组件；props 与 `client/note-bubble.ts` 的 NoteBubble 一致。 */
export type NoteBubbleComponent = (props: {
  on: boolean;
  onClose: () => void;
  /** 要直接打开的那一篇；null = 停在列表。 */
  noteId: string | null;
  /** 点笔记里的「关联待办」时回调，由槽位切回待办面板。 */
  onOpenTodo?: (todoId: string) => void;
}) => ReactNode;

/** 环境气泡组件；props 与 `client/bubble.ts` 的 EnvBubble 一致。 */
export type EnvBubbleComponent = (props: { state: EnvState; on: boolean }) => ReactNode;

/** 四种气泡组件。 */
export interface BubbleComponents {
  /** 余额气泡。 */
  balanceBubble: BalanceBubbleComponent;
  /** 环境气泡。 */
  envBubble: EnvBubbleComponent;
  /** 待办面板气泡。 */
  todoBubble: TodoBubbleComponent;
  /** 笔记面板气泡。 */
  noteBubble: NoteBubbleComponent;
  /** 说话气泡。 */
  whisperBubble: WhisperBubbleComponent;
}

/** 每次渲染由 PetCard 提供的视图输入。 */
export interface BubbleSlotsInput {
  /** 最近一次余额结果。 */
  balance: BalanceState | null;
  /** 配置是否启用余额。 */
  balanceEnabled: boolean;
  /** 本次余额是否手动请求。 */
  balanceManual: boolean;
  /** 配置是否启用工作状态联动。 */
  workStatusEnabled: boolean;
  /** 工作状态是否处于终态。 */
  workTerminal: boolean;
  /** 当前展示条目所属会话；有值才把工作气泡做成可点。 */
  workSessionId?: string | null;
  /** 点工作气泡时跳过去；缺省即不可点（网页端直接切，桌面端由容器转发）。 */
  onFocusSession?: (sessionId: string) => void;
  /** 说话气泡配图的素材根。 */
  assetRoot?: string;
  /** 最近一次环境结果；只有 petId 与本宠物相符时容器才会传。 */
  env: EnvState | null;
  /** 笔记面板的整体缩放倍率（配置项）；缺省按 1，面板自己会夹到允许区间。 */
  notePanelScale?: number;
}

/** 气泡单槽对外的读写面。 */
export interface BubbleSlots {
  /** 点亮余额气泡并回到第一页，重置停留计时。 */
  showBalance(): void;
  /** 点亮环境气泡，重置停留计时。 */
  showEnv(): void;
  /** 点余额气泡翻页，并重置停留计时。 */
  cycleBalance(): void;
  /** 点亮说话气泡；duration 为 0 时不改动当前气泡，undefined 用默认时长；token 与语音事件共用。 */
  showWhisper(text: string, parts: { image?: string; url?: string }, duration?: number, token?: string): void;
  /** 收起说话气泡；不碰动画与另两种气泡。 */
  clearWhisper(): void;
  /** 更新工作气泡文本，显隐不动。 */
  updateWorkText(text: string | null): void;
  /** 点亮工作气泡；terminal 决定 10s 后自动收起，非终态常驻。 */
  lightWork(terminal: boolean): void;
  /** 收起工作气泡但保留文本。 */
  hideWork(): void;
  /** 回空闲：收起工作气泡并清文本。 */
  resetWork(): void;
  /** 打开待办面板：它独占槽位，其余气泡让位。 */
  showTodo(): void;
  /** 收起待办面板，按原优先级恢复其余气泡。 */
  hideTodo(): void;
  /** 开关待办面板：已开则收起，供快捷键使用。 */
  toggleTodo(): void;
  /** 打开笔记面板；给了 noteId 就直接翻到那一篇（待办里点「📝 N」走这条）。 */
  showNote(noteId?: string | null): void;
  /** 打开笔记面板并翻到某条待办名下的某篇笔记。 */
  showNotesForTodo(todoId: string): void;
  /** 收起笔记面板。 */
  hideNote(): void;
  /** 开关笔记面板：已开则收起，供快捷键使用。 */
  toggleNote(): void;
  /** 从笔记跳到它关联的待办：切到待办面板。 */
  openTodoFromNote(): void;
  /** 按优先级渲染当前该挂的气泡；无气泡时为 null。 */
  node(): ReactNode;
}

/**
 * 制造气泡单槽的 hook，每个 PetCard 调一次。
 *
 * @param rt - 注入的 react 能力。
 * @param components - 余额与说话气泡组件。
 * @returns 接收视图输入的 hook；钩子内部的状态与计时器随卡片卸载一并清理。
 */
export function createBubbleSlots(rt: BubbleSlotsRuntime, components: BubbleComponents) {
  const { h, useState, useRef, useEffect } = rt;
  const BalanceBubble = components.balanceBubble;
  const EnvBubble = components.envBubble;
  const TodoBubble = components.todoBubble;
  const NoteBubble = components.noteBubble;
  const WhisperBubble = components.whisperBubble;

  return function useBubbleSlots(input: BubbleSlotsInput): BubbleSlots {
    // 余额气泡：显隐与展开页。
    const [balanceOn, setBalanceOn] = useState(false);
    const [balancePage, setBalancePage] = useState(0);
    const balanceTimerRef = useRef<number | null>(null);
    // 环境气泡：只有显隐，没有翻页（一屏放得下）。
    const [envOn, setEnvOn] = useState(false);
    const envTimerRef = useRef<number | null>(null);
    // 说话气泡：显隐、文本与配图（池内名与完整地址二选一）。收起时机在 bubbleHoldRef：
    // 文本基础时长是下限，语音等待只把它往后延（见 shared/bubble-hold）。
    const [whisperOn, setWhisperOn] = useState(false);
    const [whisperText, setWhisperText] = useState<string | null>(null);
    const [whisperImage, setWhisperImage] = useState<string | undefined>(undefined);
    const [whisperUrl, setWhisperUrl] = useState<string | undefined>(undefined);
    const whisperHoldRef = useRef<BubbleHoldState>(BUBBLE_HOLD_IDLE);
    const whisperTokenRef = useRef<string | null>(null);
    const whisperTimerRef = useRef<number | null>(null);
    // 待办面板：独占槽位，没有停留计时，显隐只由用户开关。
    const [todoOn, setTodoOn] = useState(false);
    // 笔记面板：同样独占槽位；noteId 非空表示要直接翻到那一篇。
    // 不在这里清 noteId：用户从笔记返回列表是面板内部的事，槽位只在「跳进去」时给一次地址。
    const [noteOn, setNoteOn] = useState(false);
    const [noteId, setNoteId] = useState<string | null>(null);
    // 按待办打开时给的目标待办；与 noteId 二选一，面板自己决定翻到哪一篇。
    const [noteTodoId, setNoteTodoId] = useState<string | null>(null);
    // 工作状态气泡：显隐与文本。
    const [workOn, setWorkOn] = useState(false);
    const [workText, setWorkText] = useState<string | null>(null);
    const workTimerRef = useRef<number | null>(null);
    // 语音播报状态：只在手动触发的那一句上有值，气泡据此显示转圈 / 喇叭
    const [voiceState, setVoiceState] = useState<VoiceState>('idle');

    // 订阅是模块级单例：卸载时必须退订，否则旧卡片会被后续状态推送重渲染
    useEffect(() => subscribeVoiceState(setVoiceState), []);

    // 卸载后不再 setState：四个计时器都在这里清。
    useEffect(
      () => () => {
        if (balanceTimerRef.current !== null) window.clearTimeout(balanceTimerRef.current);
        if (envTimerRef.current !== null) window.clearTimeout(envTimerRef.current);
        if (whisperTimerRef.current !== null) window.clearTimeout(whisperTimerRef.current);
        if (workTimerRef.current !== null) window.clearTimeout(workTimerRef.current);
      },
      [],
    );

    /** 重置余额气泡的停留计时；重复触发先清旧定时器，否则旧的会提前收起。 */
    const armBalanceTimeout = () => {
      if (balanceTimerRef.current !== null) window.clearTimeout(balanceTimerRef.current);
      balanceTimerRef.current = window.setTimeout(() => setBalanceOn(false), BUBBLE_DURATION_MS);
    };

    const showBalance = () => {
      setBalancePage(0); // 新一轮查询从第一页开始。
      setBalanceOn(true);
      armBalanceTimeout();
    };

    const cycleBalance = () => {
      const pages = balancePageCount(input.balance);
      setBalancePage((page) => (page + 1) % pages);
      // 重新计时：第 8 秒点开才剩 2 秒，看不清下一页。
      armBalanceTimeout();
    };

    /** 环境气泡：点一次亮一次，停留时长与余额相同；重复触发先清旧定时器。 */
    const showEnv = () => {
      setEnvOn(true);
      if (envTimerRef.current !== null) window.clearTimeout(envTimerRef.current);
      envTimerRef.current = window.setTimeout(() => {
        envTimerRef.current = null;
        setEnvOn(false);
      }, BUBBLE_DURATION_MS);
    };

    /** 推进说话气泡的收起计划，并按新计划重排计时器。 */
    const applyWhisperHold = (event: BubbleHoldEvent): void => {
      const nowMs = Date.now();
      const next = reduceBubbleHold(whisperHoldRef.current, event, nowMs);
      if (next === whisperHoldRef.current) return; // 同引用 = 无事发生，别白白重排计时器
      whisperHoldRef.current = next;
      setWhisperOn(next.on);
      if (whisperTimerRef.current !== null) window.clearTimeout(whisperTimerRef.current);
      whisperTimerRef.current = null;
      const delayMs = bubbleHoldRemainingMs(next, nowMs);
      if (delayMs === null) return;
      whisperTimerRef.current = window.setTimeout(() => {
        whisperTimerRef.current = null;
        applyWhisperHold({ kind: 'hide' });
      }, delayMs);
    };

    // 语音报开始/结束时推进收起计划：配置等待、合成与播放期间气泡都保持。
    // 只认本气泡的说话标识——同一页面上的其他宠物共用这份模块单例状态。
    useEffect(
      () =>
        subscribeVoiceUtterance((event) => {
          if (whisperTokenRef.current === null || event.token !== whisperTokenRef.current) return;
          applyWhisperHold(utteranceToHold(event));
        }),
      // eslint-disable-next-line react-hooks/exhaustive-deps -- 订阅只建一次：收起计划全部经 ref 现读，重订阅只会漏事件
      [],
    );

    const showWhisper = (text: string, parts: { image?: string; url?: string }, duration?: number, token?: string) => {
      if (duration === 0) return; // 只联动动画、不改气泡时走这里。
      setWhisperText(text);
      whisperTokenRef.current = token ?? null;
      setWhisperImage(parts.image);
      setWhisperUrl(parts.url);
      applyWhisperHold({ durationMs: duration ?? BUBBLE_DURATION_MS, kind: 'show' });
    };

    const clearWhisper = () => {
      whisperTokenRef.current = null;
      setWhisperText(null);
      setWhisperImage(undefined);
      applyWhisperHold({ kind: 'clear' });
    };

    const lightWork = (terminal: boolean) => {
      setWorkOn(true);
      if (workTimerRef.current !== null) window.clearTimeout(workTimerRef.current);
      // 非终态常驻，不设自动收起。
      workTimerRef.current = terminal ? window.setTimeout(() => setWorkOn(false), BUBBLE_DURATION_MS) : null;
    };

    const hideWork = () => {
      if (workTimerRef.current !== null) window.clearTimeout(workTimerRef.current);
      workTimerRef.current = null;
      setWorkOn(false);
    };

    const resetWork = () => {
      hideWork();
      setWorkText(null);
    };

    const showTodo = (): void => setTodoOn(true);
    const hideTodo = (): void => setTodoOn(false);
    const toggleTodo = (): void => setTodoOn((on) => !on);

    // 笔记与待办互斥：打开一个就把另一个关掉，避免单槽里两个面板互相抢（优先级已保证显示顺序，
    // 但让另一个继续「开着」会让用户按 Esc 或点关闭后突然跳回一个他没在看的面板）。
    const showNote = (id: string | null = null): void => {
      setNoteId(id);
      setNoteTodoId(null);
      setNoteOn(true);
      setTodoOn(false);
    };
    /** 从待办的「📝 N」进来：只给待办 id，具体是哪篇由笔记面板自己挑。 */
    const showNotesForTodo = (todoId: string): void => {
      setNoteId(null);
      setNoteTodoId(todoId);
      setNoteOn(true);
      setTodoOn(false);
    };
    const hideNote = (): void => setNoteOn(false);
    const toggleNote = (): void => {
      setNoteOn((on) => {
        if (on) return false;
        setTodoOn(false);
        setNoteId(null);
        setNoteTodoId(null);
        return true;
      });
    };
    /** 从笔记跳到关联的待办：切回待办面板。
     *  目前不按具体待办定位（待办面板没有「高亮某一条」的能力），所以这里不接 todoId。 */
    const openTodoFromNote = (): void => {
      setNoteOn(false);
      setTodoOn(true);
    };

    const node = (): ReactNode => {
      const slot = decideBubbleSlot({
        noteOn,
        todoOn,
        workTerminal: input.workTerminal,
        workOn,
        workText,
        workStatusEnabled: input.workStatusEnabled,
        whisperOn,
        whisperText,
        balanceOn,
        balanceAvailable: input.balance !== null,
        balanceEnabled: input.balanceEnabled,
        balanceManual: input.balanceManual,
        envOn,
        envAvailable: input.env !== null,
      });
      if (slot === 'note') {
        return h(NoteBubble, {
          on: noteOn,
          noteId,
          todoId: noteTodoId,
          onClose: hideNote,
          onOpenTodo: openTodoFromNote,
          ...(input.notePanelScale === undefined ? {} : { scale: input.notePanelScale }),
        });
      }
      if (slot === 'todo') {
        return h(TodoBubble, {
          on: todoOn,
          onClose: hideTodo,
          onOpenNote: (id: string) => showNotesForTodo(id),
          onOpenNotes: () => showNote(null),
        });
      }
      if (slot === 'env') {
        return input.env === null ? null : h(EnvBubble, { state: input.env, on: envOn });
      }
      if (slot === 'balance') {
        return input.balance === null
          ? null
          : h(BalanceBubble, { state: input.balance, on: balanceOn, index: balancePage, onCycle: cycleBalance });
      }
      if (slot === 'whisper') {
        return whisperText === null
          ? null
          : h(WhisperBubble, {
              text: whisperText,
              image: whisperImage,
              url: whisperUrl,
              assetRoot: input.assetRoot,
              on: whisperOn,
              voiceState,
              // 戳破：动画播完由组件回调收起，只动气泡，不碰动画与另三种气泡。
              onPop: clearWhisper,
            });
      }
      // 终态与非终态共用同一个组件，差别只在停留时长与优先级。
      if (slot === 'work' || slot === 'work-terminal') {
        if (workText === null) return null;
        const sessionId = input.workSessionId ?? '';
        const onFocus = input.onFocusSession;
        // 拿不到会话就别做成可点：点下去没有任何去处，比不可点更糟。
        const onClick = sessionId !== '' && onFocus !== undefined ? () => onFocus(sessionId) : undefined;
        return h(WhisperBubble, {
          text: workText,
          on: workOn,
          ...(onClick === undefined ? {} : { onClick }),
        });
      }
      return null;
    };

    return {
      clearWhisper,
      cycleBalance,
      hideNote,
      hideTodo,
      hideWork,
      lightWork,
      node,
      openTodoFromNote,
      resetWork,
      showBalance,
      showEnv,
      showNote,
      showNotesForTodo,
      showTodo,
      showWhisper,
      toggleNote,
      toggleTodo,
      updateWorkText: setWorkText,
    };
  };
}
