/**
 * 余额拉取与周期换算：按配置取周期、刷新余额并写进轮询快照。
 *
 * 不实现各服务商的取数协议（归 ./balance/providers）。
 * 依赖由 apply 显式传入（见输入类型），模块内不读全局、不建单例。
 * @module dsh-pet/src/host/plugin/balance-poll
 */
import { flattenPetList, readAllConfig } from '../config.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_ROOT } from '../paths.ts';
import { queryBalance } from '../balance/index.ts';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { clampPeriodSec } from './period.ts';
import type { ChatMemory } from './chat-memory.ts';
import type { HostSetup } from './setup.ts';
import type { HostContext } from './context.ts';

/** 余额与周期的输入：装配期对象与更早的工厂。 */
export type BalancePollInput = {
  /** 宿主上下文（apply 收到的那一个）。 */
  ctx: HostContext;
} & Pick<HostSetup, 'configPaths'> &
  Pick<ChatMemory, 'getActivePetId'> &
  Pick<HostSetup, 'log'> &
  Pick<HostSetup, 'standaloneAiBalance'> &
  Pick<HostSetup, 'state'>;

/**
 * 创建余额与周期。
 */
export function createBalancePoll(deps: BalancePollInput) {
  const { ctx, configPaths, getActivePetId, log, state, standaloneAiBalance } = deps;
  /** 当前生效宠物列表：成品配置拍平（合并器已保证 id 唯一、字段填满），命令与桌面模式共用。 */
  const effectivePetList = (): Record<string, unknown>[] => flattenPetList(readAllConfig(configPaths));

  /** 余额刷新周期（秒）：成品 main 条目的 eventsRefreshSec.balance（合并器已填默认；非法兜底 1800） */
  const balancePeriodSec = (cfg: Record<string, Record<string, unknown>>): number => {
    const ers = cfg.main?.eventsRefreshSec as Record<string, unknown> | undefined;
    return clampPeriodSec(ers?.balance, 1800);
  };

  /** 配置里指定的余额服务商；空串 = 跟随当前对话服务商（也是没配过这个字段时的取值）。
   *  配置读不出来时同样按「跟随」处理：余额本身不该因为读配置失败而报成 fetch-error。 */
  const configuredBalanceProvider = (): string => {
    try {
      const value = readAllConfig(configPaths).main?.balanceProvider;
      return typeof value === 'string' ? value.trim() : '';
    } catch {
      return '';
    }
  };

  /** 碎碎念周期（秒）：该宠物所属条目的 eventsRefreshSec.whisper（合并器已填默认；非法兜底 300）。
   *  收已解析的条目配置：唯一调用方是周期调度，它的 petId 就是从同一份 cfg 拍平出来的。 */
  const whisperPeriodSec = (conf: Record<string, unknown>): number => {
    const ers = conf.eventsRefreshSec as Record<string, unknown> | undefined;
    return clampPeriodSec(ers?.whisper, 300);
  };

  /**
   * 账号服务要求的调用方身份（`AccountClientMetadata`）：只影响请求来源标识与服务端本地化文案，
   * 不参与余额数值与币种。version 读自身 package.json（读不到回落 '0.0.0'）；locale 固定 zh-CN。
   */
  const accountClientMetadata = (): { version: string; locale: string; timezoneOffsetSeconds: number } => {
    let version = '0.0.0';
    try {
      const raw = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { version?: unknown };
      if (typeof raw.version === 'string' && raw.version.length > 0) version = raw.version;
    } catch {
      // 读不到不影响查询：version 只是平台侧的来源标识
    }
    return { version, locale: 'zh-CN', timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 };
  };

  /**
   * 刷新余额并写入轮询状态：host 侧唯一的余额查询点，两端从 /state 读同一份结果。
   * 失败也写进状态（reason 区分 unsupported / credential-missing / fetch-error）：余额不可用要弹
   * 文字说明，不能静默；意外异常同样落成 fetch-error。
   *
   * @param manual - 这次刷新是否由用户触发（/balance 命令、桌面「查看余额」菜单）；标记随数据写进
   *   叶子，前端据此决定余额不可用时是否必弹文字说明（周期刷新只在原因变化时弹一次）。
   * @param petId - 这次刷新「给谁看」（右键菜单点的那只）。缺省 = 不写归属，
   *   所有开了余额的宠物都照常显示；周期刷新与 /balance 命令都走这条。
   * @param providerOverride - 本次改用这一家服务商（右键「查询列表」点的那一家）：只覆盖这一次，
   *   不写配置、不影响之后的周期刷新；缺省或空串仍按配置 → 跟随当前对话服务商。
   */
  const refreshBalance = async (manual = false, petId?: string, providerOverride?: string): Promise<void> => {
    // 开始 + 结果各一行：否则 logs.txt 里既看不出「有没有查」，也看不出「查了但余额没变」。
    log.info(`[dsh-pet] 余额刷新开始（${manual ? '手动' : '周期'}${petId === undefined ? '' : ' pet=' + petId}）`);
    // manual 与 petId 都只在有时才补键：叶子形状是对外契约，多余的 undefined 键会被严格比对打回
    const mark = <T>(v: T): T & { manual?: true; petId?: string } => ({
      ...v,
      ...(manual ? { manual: true as const } : {}),
      ...(petId === undefined ? {} : { petId }),
    });
    try {
      // 独立模式自己选余额服务商、自己持密钥：它的 provider 不是聊天用的那个，
      // 也不能经 DSH 的 credential store 解析，所以优先走 standaloneAi 交出来的凭证。
      const standalone = standaloneAiBalance();
      const follow = standalone?.provider || ctx.agentDefaultModel.currentSelection().provider;
      // 本次显式指定优先（右键「查询列表」点的那一家）：只覆盖这一次，不写配置。
      const picked = (providerOverride ?? '').trim();
      // 配置项显式指定优先；空串 = 跟随当前对话服务商（DSH 宿主里就是当前模型路由）。
      const provider = picked !== '' ? picked : configuredBalanceProvider() || follow;
      // 密钥按服务分栏存：跟随用当前服务那把，显式选了别家就取那一家那一栏。
      const auth = provider === follow ? standalone : standaloneAiBalance(provider);
      const result = await queryBalance(
        provider,
        async (ref) => {
          if (auth?.apiKey) return auth.apiKey;
          const rc = await ctx.credentials.resolve(credentialRef(ref));
          return rc?.value;
        },
        // `deepseek-account`（免费额度 / 平台登录）没有 API Key：它的凭证是 DSH 账号服务
        // 持有的授权记录，只能经 getBalance 查询。账号服务是可选服务（软取，不放进 inject）
        // ——没装账号插件时它不在场，此时该路由报 credential-missing 而不是崩。
        async () => {
          const account = ctx.get('deepseekAccount', false);
          if (!account) return undefined;
          return account.getBalance(accountClientMetadata());
        },
      );
      state.writeSection('balance', mark(result));
      // 失败也写 S（前端弹文字说明），日志同样留一条：否则「查了、失败了」与「根本没查」
      // 在文件里长得一模一样。成功用 info，失败用 warn（亮度不同，扫一眼就能分辨）。
      if (result.ok) {
        log.info(`[dsh-pet] 余额刷新成功 provider=${result.provider}（${result.shape}）`);
      } else {
        log.warn(
          `[dsh-pet] 余额刷新失败 provider=${result.provider} reason=${result.reason}` +
            (result.message ? ' ' + result.message : ''),
        );
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      state.writeSection(
        'balance',
        mark({
          ok: false,
          provider: 'unknown',
          reason: 'fetch-error',
          message,
        }),
      );
      log.warn('[dsh-pet] 余额刷新异常：' + message);
    }
  };

  /** 当前交互桌宠 id：/pet 已选且仍存在 → 该宠物；未选/已失效 → 有效宠物列表第一只（进程内，重启回默认） */
  const resolveActivePetId = (): string => {
    try {
      const eff = effectivePetList();
      if (eff.length === 0) return '';
      if (getActivePetId() && eff.some((p) => String(p.id) === getActivePetId())) return getActivePetId();
      return String(eff[0].id);
    } catch {
      return getActivePetId();
    }
  };

  /** 宠物的显示名（name，缺失回落 id）——命令文案用 */
  const petDisplayName = (pet: Record<string, unknown>): string => {
    const n = String(pet.name ?? '').trim();
    return n || String(pet.id ?? '');
  };
  return { effectivePetList, balancePeriodSec, whisperPeriodSec, refreshBalance, resolveActivePetId, petDisplayName };
}
/** 余额与周期的产出（供下游工厂按需 Pick）。 */
export type BalancePoll = ReturnType<typeof createBalancePoll>;
