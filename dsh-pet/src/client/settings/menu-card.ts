/**
 * 设置页「右键菜单」卡：一级菜单项（按 MENU_ORDER 全量）平铺成玻璃格子，点一下显示/隐藏。
 *
 * 显示态亮色实边、隐藏态暗色虚线；显示项排在前面，两段并存时各带一枚段标签。
 * 顺序仍只活在内存里的行数组，随页面「保存」整包写入；不碰磁盘。
 * 只剩最后一项显示时 UI 禁止再关：条目级 `menu` 空数组的语义是「默认全显示」，
 * 真的关空会被静默读回默认，所以这一层必须拦住（不改 `selection.ts` 的语义）。
 * @module dsh-pet/src/client/settings/menu-card
 */
import type { FunctionComponent } from 'react';
import {
  menuSelectionConfig,
  menuSelectionRows,
  splitMenuRows,
  type MenuSelectionRow,
} from '../../shared/menu/selection.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeMenuGrid } from './menu-grid.ts';
import { makeUiKit } from './ui.ts';

/** 卡的输入。 */
export interface MenuCardProps {
  /** 保存中或配置未就绪时禁用全部控件。 */
  readonly busy: boolean;
  /** 条目级 `menu`；空数组表示默认（全显示、目录顺序）。 */
  readonly value: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
}

/**
 * 造「右键菜单」卡。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @returns 卡片组件。
 */
export function makeMenuCard(rt: SettingsRuntime): FunctionComponent<MenuCardProps> {
  const { h, t } = rt;
  const { cardHead } = makeUiKit({ h, t });
  const MenuGrid = makeMenuGrid(rt);

  return function MenuCard(props: MenuCardProps) {
    const rows = menuSelectionRows(props.value);
    const { shown } = splitMenuRows(rows);
    // 默认态（空配置）没有可恢复的东西：折回空数组才说明真的「已是默认」。
    const isDefault = menuSelectionConfig(rows).length === 0;

    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(
          t('menuTitle'),
          t('menuHint'),
          h('span', {
            key: 'acts',
            className: 'dsh-pet-cfg__menuActs',
            children: [
              h('span', {
                key: 'c',
                className: 'dsh-pet-cfg__menuCount',
                children: t('menuSummary').replace('{n}', String(shown.length)),
              }),
              h('button', {
                key: 'r',
                type: 'button',
                className: 'dsh-pet-cfg__btn is-sm is-ghost',
                disabled: props.busy || isDefault,
                onClick: () => {
                  if (!props.busy) props.onChange([]);
                },
                children: t('menuReset'),
              }),
            ],
          }),
        ),
        h(MenuGrid, {
          rows,
          busy: props.busy,
          // 默认态没有「自定义顺序」可言，序号只在用户改过之后才有信息量。
          showIndex: props.value.length > 0,
          onChange: (next: readonly MenuSelectionRow[]) => props.onChange(menuSelectionConfig(next)),
        }),
      ],
    });
  };
}
