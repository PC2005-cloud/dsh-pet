/**
 * 设置页「右键菜单」卡：一行摘要 + 下拉面板（面板本体在 ./menu-panel）。
 *
 * 只改内存里的顺序数组，随页面「保存」整包写入；不碰磁盘。
 * 面板用 fixed 定位并按可视空间上翻：设置页在滚动容器里，向下开会被窗口底边裁掉。
 * @module dsh-pet/src/client/settings/menu-card
 */
import type { FunctionComponent } from 'react';
import type * as ReactNS from 'react';
import {
  menuSelectionConfig,
  menuSelectionRows,
  splitMenuRows,
  type MenuSelectionRow,
} from '../../shared/menu/selection.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit } from './ui.ts';
import { makeMenuPanel } from './menu-panel.ts';
import { panelPlacement, type PanelPlacement } from './menu-placement.ts';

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
  const { h, t, useState, useEffect, useRef } = rt;
  const { q } = makeUiKit({ h, t });
  const MenuPanel = makeMenuPanel(rt);

  return function MenuCard(props: MenuCardProps) {
    const rows = menuSelectionRows(props.value);
    const { shown } = splitMenuRows(rows);
    const [open, setOpen] = useState(false);
    const [place, setPlace] = useState<PanelPlacement | null>(null);
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);
    const listRef = useRef<HTMLDivElement | null>(null);

    const position = (): PanelPlacement | null => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (rect === undefined) return null;
      return panelPlacement(
        { top: rect.top, bottom: rect.bottom, right: rect.right },
        { width: window.innerWidth, height: window.innerHeight },
      );
    };

    // 点面板外或按 Esc 收起；滚动/改窗口大小时直接收起，免得面板和按钮脱节。
    useEffect(() => {
      if (!open) return;
      const owns = (target: Node | null): boolean =>
        panelRef.current?.contains(target) === true || buttonRef.current?.contains(target) === true;
      const onDown = (event: MouseEvent): void => {
        if (!owns(event.target as Node | null)) setOpen(false);
      };
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') setOpen(false);
      };
      // 只收起「外部」滚动：面板自己的列表滚动（含滚到底再带动页面）不能把面板关掉。
      const onDetach = (event: Event): void => {
        const target = event.target;
        if (target instanceof Node && panelRef.current?.contains(target) === true) return;
        setOpen(false);
      };
      document.addEventListener('mousedown', onDown, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('scroll', onDetach, true);
      window.addEventListener('resize', onDetach);
      return () => {
        document.removeEventListener('mousedown', onDown, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('scroll', onDetach, true);
        window.removeEventListener('resize', onDetach);
      };
    }, [open]);

    const toggle = (): void => {
      if (open) {
        setOpen(false);
        return;
      }
      setPlace(position());
      setOpen(true);
    };

    const panel = open
      ? h('div', {
          key: 'p',
          ref: panelRef,
          className: 'dsh-pet-cfg__menuPanel',
          role: 'dialog',
          'aria-label': t('menuTitle'),
          style:
            place === null
              ? { visibility: 'hidden' as const }
              : {
                  right: place.right + 'px',
                  ...(place.top === null ? { bottom: place.bottom + 'px' } : { top: place.top + 'px' }),
                  maxHeight: place.maxHeight + 'px',
                },
          children: h(MenuPanel, {
            rows,
            busy: props.busy,
            listRef: listRef as ReactNS.MutableRefObject<HTMLDivElement | null>,
            onChange: (next: readonly MenuSelectionRow[]) => props.onChange(menuSelectionConfig(next)),
          }),
        })
      : null;

    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        h('div', {
          key: 'head',
          className: 'dsh-pet-cfg__menuHead',
          children: [
            h('span', { key: 't', className: 'dsh-pet-cfg__cardTitle', children: t('menuTitle') }),
            q(t('menuHint')),
            h('span', { key: 's', className: 'dsh-pet-cfg__menuSpacer' }),
            h('button', {
              key: 'b',
              ref: buttonRef,
              type: 'button',
              className: 'dsh-pet-cfg__btn is-sm dsh-pet-cfg__menuSummary',
              'aria-expanded': open,
              'aria-haspopup': 'dialog',
              disabled: props.busy,
              onClick: toggle,
              children: [
                h('span', { key: 'c', children: t('menuSummary').replace('{n}', String(shown.length)) }),
                h('span', { key: 'a', className: 'dsh-pet-cfg__menuCaret', children: '▾' }),
              ],
            }),
          ],
        }),
        panel,
      ],
    });
  };
}
