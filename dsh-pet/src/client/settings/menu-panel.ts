/**
 * 「右键菜单」卡的下拉面板：已显示段（拖动或键盘调序）、未显示段（点击加回）。
 *
 * 只管列表交互与让位动画；开合、定位、点外关闭都在 menu-card。
 * 重排后按 FLIP 补位：改顺序前记矩形，渲染后用 transform 补一次，不逐帧算。
 * @module dsh-pet/src/client/settings/menu-panel
 */
import type { FunctionComponent } from 'react';
import type * as ReactNS from 'react';
import {
  menuSelectionRows,
  moveShownMenuRow,
  setMenuRowOn,
  splitMenuRows,
  type MenuSelectionRow,
} from '../../shared/menu/selection.ts';
import type { MenuItemId } from '../../shared/menu/catalog.ts';
import type { SettingsRuntime } from './runtime.ts';

/** 让位动画时长（ms）：再长会拖手，再短就看不出「谁挪去了哪」。 */
const MOVE_MS = 180;

/** 面板的输入。 */
export interface MenuPanelProps {
  /** 全部行（已显示在前、未显示在后）。 */
  readonly rows: readonly MenuSelectionRow[];
  /** 保存中时禁用一切交互。 */
  readonly busy: boolean;
  /** 列表容器：定位由外层负责，FLIP 需要在这里量矩形。 */
  readonly listRef: ReactNS.MutableRefObject<HTMLDivElement | null>;
  readonly onChange: (next: readonly MenuSelectionRow[]) => void;
}

/**
 * 造下拉面板。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @returns 面板组件。
 */
export function makeMenuPanel(rt: SettingsRuntime): FunctionComponent<MenuPanelProps> {
  const { h, t, useEffect, useRef } = rt;

  return function MenuPanel(props: MenuPanelProps) {
    const { shown, hidden } = splitMenuRows(props.rows);
    /** 重排前的矩形快照；非空说明这次渲染是「顺序变了」，需要补位。 */
    const beforeRef = useRef<Map<string, DOMRect>>(new Map());
    /** 正在拖的项；放 ref 里，拖动期间不该触发渲染。 */
    const dragRef = useRef<string | null>(null);
    /** 上一次 dragover 命中的项：同一项连续掠过只处理一次，否则会不停重排+重启动画（鬼畜闪动）。 */
    const overRef = useRef<string | null>(null);

    const snapshot = (): void => {
      const map = new Map<string, DOMRect>();
      if (props.listRef.current !== null) {
        for (const node of props.listRef.current.querySelectorAll<HTMLElement>('[data-menu-id]')) {
          const id = node.dataset.menuId;
          if (id !== undefined) map.set(id, node.getBoundingClientRect());
        }
      }
      beforeRef.current = map;
    };

    /** 改顺序前先记位置，渲染完由下面的 effect 补动画。 */
    const apply = (next: readonly MenuSelectionRow[]): void => {
      snapshot();
      props.onChange(next);
    };

    useEffect(() => {
      const before = beforeRef.current;
      if (before.size === 0) return;
      beforeRef.current = new Map();
      if (props.listRef.current === null) return;
      for (const node of props.listRef.current.querySelectorAll<HTMLElement>('[data-menu-id]')) {
        const id = node.dataset.menuId;
        const old = id === undefined ? undefined : before.get(id);
        if (old === undefined) continue;
        // 正在被拖的那块跟着指针走，再给它补位会和拖拽预览打架（表现为来回跳）。
        if (id === dragRef.current) continue;
        const next = node.getBoundingClientRect();
        const dx = old.left - next.left;
        const dy = old.top - next.top;
        if (dx === 0 && dy === 0) continue;
        // 先取消上一轮没跑完的动画，否则新旧 translate 叠加，看起来就是抖动。
        for (const running of node.getAnimations()) running.cancel();
        node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], {
          duration: MOVE_MS,
          easing: 'cubic-bezier(.2, .7, .3, 1)',
        });
      }
    });

    /** 键盘调序：拖动柄聚焦后 ↑↓ 在已显示段内移动一格。 */
    const moveByKeyboard = (id: MenuItemId, delta: -1 | 1, event: { preventDefault: () => void }): void => {
      const index = shown.findIndex((row) => row.id === id);
      const target = shown[index + delta];
      if (index < 0 || target === undefined) return;
      event.preventDefault();
      apply(moveShownMenuRow(props.rows, id, target.id));
    };

    const item = (row: MenuSelectionRow, isShown: boolean): ReturnType<typeof h> =>
      h('div', {
        key: row.id,
        className: 'dsh-pet-cfg__menuItem' + (isShown ? '' : ' is-hidden'),
        'data-menu-id': row.id,
        onClick: () => {
          if (!props.busy) apply(setMenuRowOn(props.rows, row.id, !row.on));
        },
        onDragOver: isShown
          ? (event: { preventDefault: () => void }) => {
              event.preventDefault();
              const source = dragRef.current;
              if (source === null || source === row.id) return;
              // 同一次掠过只处理一次：dragover 每帧都发，逐次重排会把动画不停打断（鬼畜闪动）。
              if (overRef.current === row.id) return;
              overRef.current = row.id;
              apply(moveShownMenuRow(props.rows, source as MenuItemId, row.id));
            }
          : undefined,
        children: [
          isShown
            ? h('span', {
                key: 'g',
                className: 'dsh-pet-cfg__menuGrip',
                role: 'button',
                tabIndex: props.busy ? -1 : 0,
                'aria-label': t('menuGrip'),
                title: t('menuGrip'),
                draggable: !props.busy,
                onClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
                onKeyDown: (event: { key: string; preventDefault: () => void }) => {
                  if (event.key === 'ArrowUp') moveByKeyboard(row.id, -1, event);
                  else if (event.key === 'ArrowDown') moveByKeyboard(row.id, 1, event);
                },
                onDragStart: (event: { dataTransfer?: { setData: (type: string, value: string) => void } }) => {
                  dragRef.current = row.id;
                  overRef.current = null;
                  event.dataTransfer?.setData('text/plain', row.id);
                },
                onDragEnd: () => {
                  dragRef.current = null;
                  overRef.current = null;
                },
                children: '⠿',
              })
            : null,
          h('span', { key: 'n', className: 'dsh-pet-cfg__menuName', children: row.label }),
          row.desktopOnly
            ? h('span', { key: 't', className: 'dsh-pet-cfg__menuTag', children: t('menuDesktop') })
            : row.webOnly
              ? h('span', { key: 't', className: 'dsh-pet-cfg__menuTag', children: t('menuWeb') })
              : null,
        ],
      });

    return h('div', {
      className: 'dsh-pet-cfg__menuBody',
      children: [
        h('div', {
          key: 'l',
          ref: props.listRef,
          className: 'dsh-pet-cfg__menuList',
          children: [
            h('div', { key: 'sh', className: 'dsh-pet-cfg__menuSect', children: t('menuShown') }),
            ...shown.map((row) => item(row, true)),
            hidden.length > 0
              ? h('div', { key: 'hh', className: 'dsh-pet-cfg__menuSect is-second', children: t('menuHidden') })
              : null,
            ...hidden.map((row) => item(row, false)),
          ],
        }),
        h('div', {
          key: 'f',
          className: 'dsh-pet-cfg__menuFoot',
          children: [
            h('button', {
              key: 'r',
              type: 'button',
              className: 'dsh-pet-cfg__btn is-sm',
              disabled: props.busy,
              children: t('menuReset'),
              // 走 apply：先记矩形再改，恢复默认同样有让位动画（直接调 onChange 会瞬移）。
              onClick: () => apply(menuSelectionRows(undefined)),
            }),
          ],
        }),
      ],
    });
  };
}
