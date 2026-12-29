/**
 * 全局开关卡：按通知、交互与桌面窗口三组展示全局开关，只有一个整卡恢复默认。
 * 切换只改本地状态，随「保存」整包写入——即时写盘会重启桌面 Helper、重建全部桌面宠物窗口。
 * 标题行右侧的「恢复默认」是唯一例外：确认后立即保存，把本卡全部开关一起改回内置默认。
 * 通知开关额外需要用户手势，开与关都要走外壳的同一个入口，因此卡里只回传键名与目标值。
 * @module dsh-pet/src/client/settings/global-card
 */
import type { FunctionComponent } from 'react';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit } from './ui.ts';

/** 全局开关的键名，与成品配置的字段名一致。 */
export type GlobalFlagKey =
  | 'notificationsEnabled'
  | 'notifyWhenFocused'
  | 'clickSoundEnabled'
  | 'nameTooltipEnabled'
  | 'automationSilent'
  | 'confineToScreen'
  | 'alwaysOnTop'
  | 'showInTaskbar'
  | 'trayEnabled';

/** 全局开关的当前值。 */
export type GlobalFlags = Record<GlobalFlagKey, boolean>;

/** 全局开关卡的输入。 */
export interface GlobalCardProps {
  /** 保存中或配置未就绪时禁用全部开关。 */
  busy: boolean;
  /** 当前值。 */
  values: GlobalFlags;
  /** 某个开关被切换；通知开关的权限申请由外壳处理。 */
  onChange: (key: GlobalFlagKey, value: boolean) => void;
  /** 内置默认值；读不到时「恢复默认」按钮禁用。 */
  defaults: GlobalFlags | null;
  /** 恢复默认：本卡全部开关的默认值，外壳先弹确认再填表并保存。 */
  onReset: (next: GlobalFlags) => void;
}

/** 全局开关的分组、组内展示顺序与文案键。 */
const GROUPS: ReadonlyArray<{
  title: string;
  toggles: ReadonlyArray<{ key: GlobalFlagKey; label: string }>;
}> = [
  {
    title: 'globalGroupNotify',
    toggles: [
      { key: 'notificationsEnabled', label: 'notifyToggle' },
      { key: 'notifyWhenFocused', label: 'notifyWhenFocusedToggle' },
      { key: 'automationSilent', label: 'automationSilentToggle' },
    ],
  },
  {
    title: 'globalGroupInteraction',
    toggles: [
      { key: 'clickSoundEnabled', label: 'clickSoundToggle' },
      { key: 'nameTooltipEnabled', label: 'nameTooltipToggle' },
    ],
  },
  {
    title: 'globalGroupDesktop',
    toggles: [
      { key: 'confineToScreen', label: 'confineToggle' },
      { key: 'alwaysOnTop', label: 'alwaysOnTopToggle' },
      { key: 'showInTaskbar', label: 'showInTaskbarToggle' },
      { key: 'trayEnabled', label: 'trayToggle' },
    ],
  },
];

/**
 * 造全局开关卡。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @returns 卡片组件。
 */
export function makeGlobalCard(rt: SettingsRuntime): FunctionComponent<GlobalCardProps> {
  const { h, t } = rt;
  const { cardHead, resetButton, toggleCell } = makeUiKit({ h, t });

  return function GlobalCard(props: GlobalCardProps) {
    const defaults = props.defaults;
    const renderGroup = (group: (typeof GROUPS)[number]) => {
      const title = t(group.title);
      return h('div', {
        key: group.title,
        className: 'dsh-pet-cfg__globalGroup',
        role: 'group',
        'aria-label': title,
        children: [
          h('div', {
            key: 'title',
            className: 'dsh-pet-cfg__globalGroupTitle',
            children: title,
          }),
          h('div', {
            key: 'items',
            className: 'dsh-pet-cfg__globalItems',
            children: group.toggles.map((toggle) =>
              h('div', {
                key: toggle.key,
                className: 'dsh-pet-cfg__globalItem',
                children: toggleCell(toggle.label, props.values[toggle.key], props.busy, (value) =>
                  props.onChange(toggle.key, value),
                ),
              }),
            ),
          }),
        ],
      });
    };
    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(
          t('globalTitle'),
          t('globalHint'),
          resetButton(
            () => {
              if (defaults !== null) props.onReset({ ...defaults });
            },
            props.busy || defaults === null,
          ),
        ),
        h('div', {
          className: 'dsh-pet-cfg__globalGroups',
          children: GROUPS.map(renderGroup),
        }),
      ],
    });
  };
}
