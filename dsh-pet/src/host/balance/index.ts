/**
 * 余额查询入口（host 半侧）：按当前服务商取余额并归一化结果。
 *
 * 只负责路由与失败归一，不负责展示：服务商口径在 ./providers/，名录在 ./registry.ts。
 * 凭证由调用方经 DSH credentialRef 解析后注入，插件不直接读凭证存储；账号路由走注入的
 * resolveAccount。服务商声明了 `credential` 才有凭证可拿，没声明就只能自己取数。
 * 始终成立：服务商只走成功路径，任何失败都在此落成 fetch-error，绝不伪造 0 余额。
 *
 * @module dsh-pet/src/host/balance/index
 */
import { resolveBalanceProvider } from './registry.ts';
import { DEFAULT_BALANCE_TIMEOUT_MS, type AccountBalanceSnapshot, type BalanceResult } from './types.ts';

export {
  listBalanceProviders,
  registerBalanceProvider,
  resetBalanceProviders,
  resolveBalanceProvider,
} from './registry.ts';
export { DEFAULT_BALANCE_TIMEOUT_MS } from './types.ts';

/**
 * 构造失败结果：三种 reason 走同一个出口，避免各处手写字段。
 * `message` 缺省时不写这个键——叶子形状是对外契约，多一个 undefined 键会破坏严格比对。
 */
function failed(
  provider: string,
  reason: 'unsupported' | 'credential-missing' | 'fetch-error',
  message?: string,
): BalanceResult {
  return message === undefined ? { ok: false, provider, reason } : { ok: false, provider, reason, message };
}

/** 把取数异常归一成 fetch-error（内置与第三方同一口径）。 */
function fetchFailed(provider: string, e: unknown): BalanceResult {
  return failed(provider, 'fetch-error', e instanceof Error ? e.message : String(e));
}

/**
 * 按当前服务商查询余额。
 *
 * @param provider - 当前服务商 id；未注册即 `unsupported`，不做别名或回退。
 * @param resolveKey - 凭证解析：ref 名 → key；只对声明了 `credential.mode === 'ref'` 的服务商调用。
 * @param resolveAccount - 账号余额查询；只交给声明了 `credential.mode === 'none'` 的服务商。
 * @returns 成功、不支持、缺凭证或抓取失败；失败绝不返回伪造数字。
 */
export async function queryBalance(
  provider: string,
  resolveKey: (ref: string) => Promise<string | undefined>,
  resolveAccount?: () => Promise<AccountBalanceSnapshot | null | undefined>,
): Promise<BalanceResult> {
  const def = resolveBalanceProvider(provider);
  if (!def) return failed(provider, 'unsupported');

  // 凭证检查放在 try 之外：解析凭证抛错属意外，由调用方兜底。
  // 没声明 credential 的服务商拿不到 key 也拿不到 resolveAccount——它自己取数。
  const credential = def.credential;
  let key = '';
  if (credential?.mode === 'ref') {
    const resolved = await resolveKey(credential.ref);
    if (!resolved) return failed(provider, 'credential-missing', '缺少凭证 ' + credential.ref);
    key = resolved;
  } else if (credential?.mode === 'none' && !resolveAccount) {
    return failed(provider, 'credential-missing', '缺少账号服务（' + provider + '）');
  }
  // 只有账号路由能拿到账号查询：其余路由即使调用方传了也不转发，避免顺手读到用户账号余额。
  const account = credential?.mode === 'none' ? resolveAccount : undefined;

  const budgetMs = def.timeoutMs ?? DEFAULT_BALANCE_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('余额查询超时（' + Math.round(budgetMs / 1000) + ' 秒），请稍后重试')),
        budgetMs,
      );
      timer.unref();
    });
    // 超时只结束宿主等待，不宣称取消服务商请求；迟到结果由 race 丢弃。
    return await Promise.race([def.fetch({ provider, key, resolveAccount: account }), timeout]);
  } catch (e) {
    return fetchFailed(provider, e);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 对外再导出：调用方（宿主与测试）只需认这一个入口。 */
export { parseAccountBalance } from './providers/deepseek-account.ts';
export { parseCommandCode } from './providers/commandcode.ts';
export type {
  AccountBalanceSnapshot,
  BalanceCatalog,
  BalanceFetchContext,
  BalanceProvider,
  BalanceResult,
  BalanceShape,
  BalanceSuccess,
  CredentialSpec,
  CustomBalance,
  CustomNode,
  CustomTag,
  MoneyBalance,
  PointsBalance,
  PricingTier,
  WindowsUsage,
} from './types.ts';
