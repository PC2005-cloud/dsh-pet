/**
 * 「余额」卡：查余额用哪个服务商。
 *
 * 选项来自宿主注册表（`GET /balance/providers`），不硬编码 id；空串表示跟随当前对话服务商。
 * 只改本地状态，随「保存」整包写入；不设「恢复默认」——「跟随」这一项本身就是默认值。
 * @module dsh-pet/src/client/settings/balance-card
 */
import type { FunctionComponent } from 'react';
import { makeSelect } from './panel/select.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit } from './ui.ts';

/** 余额卡的输入。 */
export interface BalanceCardProps {
  /** 保存中或配置未就绪时禁用下拉。 */
  readonly busy: boolean;
  /** 当前服务商 id；空串 = 跟随当前对话服务商。 */
  readonly provider: string;
  /** 可选服务商；为空时下拉只剩「跟随」一项（列表还没拉回来或拉取失败）。 */
  readonly providers: readonly { readonly id: string; readonly name: string }[];
  /** 切换服务商；回传的是配置字段值，不是事件对象。 */
  readonly onProviderChange: (value: string) => void;
}

/**
 * 造余额卡。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @returns 卡片组件。
 */
export function makeBalanceCard(rt: SettingsRuntime): FunctionComponent<BalanceCardProps> {
  const { h, t } = rt;
  const { cardHead, field } = makeUiKit({ h, t });
  const Select = makeSelect(rt);

  return function BalanceCard(props: BalanceCardProps) {
    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(t('balanceTitle'), t('balanceHint')),
        field(
          t('balanceProviderLabel'),
          h(Select, {
            label: t('balanceProviderLabel'),
            value: props.provider,
            // 「跟随」是空值选项且恒在第一位：它就是默认，因此这张卡不需要「恢复默认」按钮
            options: [
              { id: '', label: t('balanceProviderFollow') },
              ...props.providers.map((item) => ({ id: item.id, label: item.name })),
            ],
            disabled: props.busy,
            onChange: props.onProviderChange,
          }),
          t('balanceProviderHint'),
        ),
      ],
    });
  };
}
