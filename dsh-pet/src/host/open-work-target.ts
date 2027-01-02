/**
 * 工作目标协议注册表：按 protocol 登记处理器并执行第三方打开动作。
 * 插入顺序即注册顺序；注销只删自己那条，迟到的注销不会顶掉后来者。
 * 只路由到已注册处理器，不解释具体协议，也不碰 DSH 原生链路。
 * @module dsh-pet/src/host/open-work-target
 */

/** 一个第三方工作目标的打开处理器。 */
export interface OpenWorkTargetDefinition {
  /** 与请求和 state.protocol 里的值一致，小写 kebab-case，全局唯一。 */
  readonly protocol: string;
  /** 打开具体目标；id 已由入口校验为非空字符串，失败通过抛错或 reject 表达。 */
  open(input: { readonly id: string }): void | Promise<void>;
}

/** 已注册协议目录；Cordis `list()` 返回的形状。 */
export interface OpenWorkTargetCatalog {
  readonly protocols: readonly string[];
}

/** 打开动作的结论：路由层只负责把它映射成应答。 */
export type OpenWorkTargetOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'unsupported' | 'generate-error'; readonly message: string };

/** 协议标识的形状：与其它 provider id 一致，避免空白、斜杠等需要转义的字符。 */
const PROTOCOL_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** 已注册的协议：protocol → 定义；Map 的插入顺序就是 list 顺序。 */
const handlers = new Map<string, OpenWorkTargetDefinition>();

/**
 * 校验一个工作目标处理器定义。
 *
 * @param def - 注册方传入的原始值。
 * @throws {TypeError} 定义不是对象、protocol 不是小写 kebab-case 或 open 不是函数时。
 */
function validateOpenWorkTarget(def: unknown): asserts def is OpenWorkTargetDefinition {
  if (!def || typeof def !== 'object') throw new TypeError('工作目标协议定义必须是对象');
  const candidate = def as { protocol?: unknown; open?: unknown };
  if (typeof candidate.protocol !== 'string' || !PROTOCOL_PATTERN.test(candidate.protocol)) {
    throw new TypeError(`protocol 必须是小写 kebab-case，收到 ${JSON.stringify(candidate.protocol)}`);
  }
  if (typeof candidate.open !== 'function') {
    throw new TypeError(`protocol ${candidate.protocol} 的 open 必须是函数`);
  }
}

/**
 * 注册一个第三方工作目标处理器。
 *
 * @param def - 协议定义；同一 protocol 已被占用时拒绝，不做覆盖。
 * @returns 注销函数；只在「当前仍是这一份」时才清空自己那条。
 * @throws {TypeError} 定义不合法或 protocol 已被注册时。
 */
export function registerOpenWorkTarget(def: OpenWorkTargetDefinition): () => void {
  validateOpenWorkTarget(def);
  if (handlers.has(def.protocol)) throw new TypeError(`工作目标协议已被注册: ${def.protocol}`);
  handlers.set(def.protocol, def);
  return () => {
    if (handlers.get(def.protocol) === def) handlers.delete(def.protocol);
  };
}

/**
 * 当前已注册的协议标识。
 *
 * @returns 按注册顺序排列的目录；没有注册时 `protocols` 为空数组。
 */
export function listOpenWorkTargets(): OpenWorkTargetCatalog {
  return { protocols: [...handlers.keys()] };
}

/**
 * 按 protocol 查找并执行第三方打开处理器。
 *
 * @param protocol - 已由入口去掉首尾空白的协议标识。
 * @param id - 目标 ID，原样交给匹配到的处理器。
 * @returns 成功，或未注册协议 / 处理器失败的结构化结论。
 */
export async function openWorkTarget(protocol: string, id: string): Promise<OpenWorkTargetOutcome> {
  const handler = handlers.get(protocol);
  if (!handler) return { ok: false, reason: 'unsupported', message: `未注册工作目标协议：${protocol}` };
  try {
    await handler.open({ id });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: 'generate-error',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * 清空注册，供测试隔离用例。
 * @internal
 */
export function resetOpenWorkTargets(): void {
  handlers.clear();
}
