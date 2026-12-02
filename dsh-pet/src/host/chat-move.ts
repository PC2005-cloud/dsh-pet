/**
 * 对话移动联动的纯逻辑：判定宠物是否具备移动动画、注入提示词的移动指令、解析回复里的移动标记。
 *
 * 与 ./chat-action 同一分工：不发请求、不落盘、不写 S；宿主不 import src/shared，目标与步态字面量
 * 与 shared/walk-to.ts 保持一致，改动时两边同步。
 * @module dsh-pet/src/host/chat-move
 */

/** 移动步态：`auto` 由渲染端按距离/跨屏自动选走或跑，`walk` / `run` 强制对应步态。 */
export type ChatWalkGait = 'auto' | 'walk' | 'run';

/** 移动目标字面量（与 shared/walk-to.ts 的 WalkTarget 一致）。 */
export type ChatWalkTarget =
  | 'step-left-small'
  | 'step-left'
  | 'step-left-far'
  | 'step-right-small'
  | 'step-right'
  | 'step-right-far'
  | 'step-up-small'
  | 'step-up'
  | 'step-up-far'
  | 'step-down-small'
  | 'step-down'
  | 'step-down-far'
  | 'step-up-left'
  | 'step-up-right'
  | 'step-down-left'
  | 'step-down-right'
  | 'edge-left'
  | 'edge-right'
  | 'edge-top'
  | 'edge-bottom'
  | 'center'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'home'
  | 'other-screen'
  | 'left-screen'
  | 'right-screen'
  | 'up-screen'
  | 'down-screen'
  | 'primary-screen'
  | 'secondary-screen';

/** 解析出的移动指令：供宿主写入 `pets.<id>.walk` 叶子与回放历史。 */
export interface ChatMoveCommand {
  /** 语义目标（相对位移 / 当前屏落点 / 跨屏）。 */
  target: ChatWalkTarget;
  /** 步态偏好；缺省为 `auto`（近走远跑，跨屏自动跑）。 */
  gait: ChatWalkGait;
  /** 规范化后的中文标签，用于记忆回填 `[移动:标签]`。 */
  label: string;
}

/** 规范中文指令 → 语义目标。 */
const TARGET_LABELS: Readonly<Record<string, ChatWalkTarget>> = {
  往左一点: 'step-left-small',
  往左: 'step-left',
  往左远一点: 'step-left-far',
  往右一点: 'step-right-small',
  往右: 'step-right',
  往右远一点: 'step-right-far',
  往上一点: 'step-up-small',
  往上: 'step-up',
  往上远一点: 'step-up-far',
  往下一点: 'step-down-small',
  往下: 'step-down',
  往下远一点: 'step-down-far',
  往左上: 'step-up-left',
  往右上: 'step-up-right',
  往左下: 'step-down-left',
  往右下: 'step-down-right',
  屏幕左侧: 'edge-left',
  屏幕右侧: 'edge-right',
  屏幕顶部: 'edge-top',
  屏幕底部: 'edge-bottom',
  屏幕中央: 'center',
  左上角: 'top-left',
  右上角: 'top-right',
  左下角: 'bottom-left',
  右下角: 'bottom-right',
  回原位: 'home',
  另一个屏幕: 'other-screen',
  左边屏幕: 'left-screen',
  右边屏幕: 'right-screen',
  上面屏幕: 'up-screen',
  下面屏幕: 'down-screen',
  主屏幕: 'primary-screen',
  副屏幕: 'secondary-screen',
};

/** 常见同义写法兜底：模型轻微改写时仍能命中正确目标。 */
const TARGET_ALIASES: Readonly<Record<string, string>> = {
  向左一点: '往左一点',
  左移一点: '往左一点',
  向左: '往左',
  左移: '往左',
  向左远一点: '往左远一点',
  向右一点: '往右一点',
  右移一点: '往右一点',
  向右: '往右',
  右移: '往右',
  向右远一点: '往右远一点',
  向上一点: '往上一点',
  上移一点: '往上一点',
  向上: '往上',
  上移: '往上',
  向上远一点: '往上远一点',
  向下一点: '往下一点',
  下移一点: '往下一点',
  向下: '往下',
  下移: '往下',
  向下远一点: '往下远一点',
  向左上方: '往左上',
  向左上: '往左上',
  向右上方: '往右上',
  向右上: '往右上',
  向左下方: '往左下',
  向左下: '往左下',
  向右下方: '往右下',
  向右下: '往右下',
  左边: '屏幕左侧',
  左侧: '屏幕左侧',
  最左边: '屏幕左侧',
  右边: '屏幕右侧',
  右侧: '屏幕右侧',
  最右边: '屏幕右侧',
  顶部: '屏幕顶部',
  最上面: '屏幕顶部',
  底部: '屏幕底部',
  最下面: '屏幕底部',
  中间: '屏幕中央',
  中央: '屏幕中央',
  屏幕中间: '屏幕中央',
  回到原位: '回原位',
  回家: '回原位',
  初始位置: '回原位',
  另一屏: '另一个屏幕',
  别的屏幕: '另一个屏幕',
  换个屏幕: '另一个屏幕',
  左屏: '左边屏幕',
  左边的屏幕: '左边屏幕',
  左侧屏幕: '左边屏幕',
  右屏: '右边屏幕',
  右边的屏幕: '右边屏幕',
  右侧屏幕: '右边屏幕',
  上屏: '上面屏幕',
  上面的屏幕: '上面屏幕',
  下屏: '下面屏幕',
  下面的屏幕: '下面屏幕',
  主屏: '主屏幕',
  副屏: '副屏幕',
};

/** 步态后缀映射。 */
const GAIT_LABELS: Readonly<Record<string, ChatWalkGait>> = {
  走: 'walk',
  走路: 'walk',
  慢走: 'walk',
  walk: 'walk',
  跑: 'run',
  奔跑: 'run',
  快跑: 'run',
  run: 'run',
};

/**
 * 判定该宠物的动画配置里是否具备可用的移动动画（moves.actions 或 baifan 跑动段）。
 *
 * @param animations - 成品配置的 animations 段。
 * @returns 至少有一段移动动画时返回 `true`。
 */
export function hasChatMoveAnimations(animations: unknown): boolean {
  const a = (animations && typeof animations === 'object' ? animations : {}) as Record<string, unknown>;
  const moves = a.moves && typeof a.moves === 'object' ? (a.moves as { actions?: unknown }) : null;
  if (
    moves &&
    Array.isArray(moves.actions) &&
    moves.actions.some(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof (item as { name?: unknown }).name === 'string' &&
        (item as { name: string }).name !== '',
    )
  ) {
    return true;
  }
  if (Array.isArray(a.baifan) && a.baifan.some((name) => typeof name === 'string' && name !== '')) {
    return true;
  }
  return false;
}

/**
 * 移动指令：与配图 / 动作指令并列附在 user 正文之后。
 *
 * 只在用户明确要求移动、走位、让开或切换屏幕时使用；与 `[动作:...]` 互斥，避免原地动作顶掉走路动画。
 *
 * @returns 附在 user 消息末尾的移动提示片段。
 */
export function moveInstruction(): string {
  return (
    '\n\n[移动] 如果用户明确让你移动位置、挪开一点、去屏幕某处或去另一个屏幕，请在回复最后另起一行写 [移动:目标]（此时不要再写 [动作:...]），可选目标：\n' +
    '- 相对位移：往左一点 / 往左 / 往左远一点 / 往右一点 / 往右 / 往右远一点 / 往上一点 / 往上 / 往上远一点 / 往下一点 / 往下 / 往下远一点 / 往左上 / 往右上 / 往左下 / 往右下\n' +
    '- 屏幕位置：屏幕左侧 / 屏幕右侧 / 屏幕顶部 / 屏幕底部 / 屏幕中央 / 左上角 / 右上角 / 左下角 / 右下角 / 回原位\n' +
    '- 多屏切换：另一个屏幕 / 左边屏幕 / 右边屏幕 / 上面屏幕 / 下面屏幕 / 主屏幕 / 副屏幕\n' +
    '系统会自动按距离近走远跑（跨屏会自动跑过去）；仅当用户明确要求「跑」或「慢慢走」时才加后缀，如 [移动:往左一点,跑] 或 [移动:屏幕左侧,走]。用户没有要求移动时完全不要写这个标记。'
  );
}

/**
 * 把原始标记内容解析成移动指令；不认识的目标返回 `undefined`。
 *
 * @param raw - `[移动:...]` 冒号后的原文。
 * @returns 合法指令或 `undefined`。
 */
function parseMovePayload(raw: string): ChatMoveCommand | undefined {
  const parts = raw
    .split(/[,，]/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0) return undefined;
  const rawTarget = parts[0];
  const canonical = TARGET_LABELS[rawTarget] !== undefined ? rawTarget : TARGET_ALIASES[rawTarget];
  if (canonical === undefined) return undefined;
  const target = TARGET_LABELS[canonical];
  let gait: ChatWalkGait = 'auto';
  if (parts.length >= 2) {
    const parsedGait = GAIT_LABELS[parts[1].toLowerCase()];
    if (parsedGait !== undefined) gait = parsedGait;
  }
  const label = gait === 'auto' ? canonical : canonical + ',' + (gait === 'run' ? '跑' : '走');
  return { target, gait, label };
}

/**
 * 从模型回复里提取移动指令，并剥离所有 `[移动:...]` 标记。
 *
 * 与 {@link extractChatAction} 同口径：无效标记也会被剥掉，只在 `enabled` 为真时采纳第一个合法指令。
 *
 * @param text - 模型回复原文。
 * @param enabled - 是否启用对话移动联动；`false` 时照剥标记但不采纳。
 * @returns 剥离标记后的正文与可选的移动指令。
 */
export function extractChatMove(text: string, enabled: boolean): { text: string; move?: ChatMoveCommand } {
  const tag = /\[移动[:：]\s*([^\]\n]+?)\s*\]/g;
  let move: ChatMoveCommand | undefined;
  let tagged = false;
  const cleaned = text.replace(tag, (_match, raw: string) => {
    tagged = true;
    if (enabled && move === undefined) {
      move = parseMovePayload(raw);
    }
    return '';
  });
  if (!tagged) return { text };
  const body = cleaned
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return move === undefined ? { text: body } : { text: body, move };
}
