/**
 * 「右键菜单」卡的 14 格平铺网格：点一下切换显示/隐藏，拖动或 Alt + 方向键调序。
 *
 * 行模型仍由 `selection.ts` 决定（显示在前、隐藏在后），本文件只把三种交互都折成同一份行数组回传：
 * 点按 = 切换 `on`，拖动/键盘 = 在显示段内换位。重排后按 FLIP 补位：改顺序前记矩形，
 * 渲染后用 transform 补一次，不逐帧算。
 * 只有显示态的格子可拖；隐藏态不挂 dragover、不渲染序号，但仍然可点（加回排在最末）。
 * @module dsh-pet/src/client/settings/menu-grid
 */
import type { FunctionComponent } from 'react';
import type { MenuItemId } from '../../shared/menu/catalog.ts';
import { moveShownMenuRow, setMenuRowOn, splitMenuRows, type MenuSelectionRow } from '../../shared/menu/selection.ts';
import type { SettingsRuntime } from './runtime.ts';

/** 让位动画时长（ms）：再长会拖手，再短就看不出「谁挪去了哪」。 */
const MOVE_MS = 180;

/** 拖完这段（ms）内忽略 click：落点偶尔补一次点击，会把刚挪好的项顺手切掉。 */
export const DRAG_CLICK_GUARD_MS = 120;

/** 网格的输入。 */
export interface MenuGridProps {
  /** 全部行（已显示在前、未显示在后）。 */
  readonly rows: readonly MenuSelectionRow[];
  /** 保存中时禁用一切交互。 */
  readonly busy: boolean;
  /** 自定义配置（条目级 `menu` 非空）时才显示序号：默认态全勾，序号没有信息量。 */
  readonly showIndex: boolean;
  readonly onChange: (next: readonly MenuSelectionRow[]) => void;
}

/** 只取用得到的拖动事件成员（不把 DOM 的 DragEvent 类型绑进 props）。 */
interface DragLikeEvent {
  readonly preventDefault: () => void;
  readonly dataTransfer?: { readonly setData: (type: string, value: string) => void } | null;
}

/** 只取用得到的键盘事件成员。 */
interface KeyLikeEvent {
  readonly key: string;
  readonly altKey?: boolean;
  readonly preventDefault: () => void;
}

/**
 * Alt + 方向键 → 位移。
 *
 * @param key - `KeyboardEvent.key`。
 * @param altKey - 是否按住 Alt。
 * @returns 上调 `-1`、下调 `1`；不是调序组合时 `null`。
 */
export function menuGridKeyDelta(key: string, altKey: boolean): -1 | 1 | null {
  if (!altKey) return null;
  if (key === 'ArrowUp' || key === 'ArrowLeft') return -1;
  if (key === 'ArrowDown' || key === 'ArrowRight') return 1;
  return null;
}

/**
 * 显示段里某一项的邻居（键盘调序的目标）。
 *
 * @param shown - 已显示的项，顺序即菜单顺序。
 * @param id - 当前项。
 * @param delta - 前移还是后移一格。
 * @returns 邻居 id；到边界、或该 id 不在显示段时返回 `null`。
 */
export function menuGridNeighbor(shown: readonly MenuSelectionRow[], id: MenuItemId, delta: -1 | 1): MenuItemId | null {
  const index = shown.findIndex((row) => row.id === id);
  if (index < 0) return null;
  return shown[index + delta]?.id ?? null;
}

/**
 * 「刚拖完」的 click 是否该被吞掉。
 *
 * @param dragEndedAt - 上一次拖动结束的时间戳；没拖过是 `null`。
 * @param now - 当前时间戳。
 * @returns 落在保护窗口内为 `true`。
 */
export function isDragClickGuarded(dragEndedAt: number | null, now: number): boolean {
  return dragEndedAt !== null && now - dragEndedAt < DRAG_CLICK_GUARD_MS;
}

/**
 * 造「右键菜单」网格。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @returns 网格组件。
 */
export function makeMenuGrid(rt: SettingsRuntime): FunctionComponent<MenuGridProps> {
  const { h, t, useEffect, useRef } = rt;

  return function MenuGrid(props: MenuGridProps) {
    const { shown, hidden } = splitMenuRows(props.rows);
    /** 网格容器：FLIP 在这里量矩形（与旧面板同一套做法）。 */
    const gridRef = useRef<HTMLDivElement | null>(null);
    /** 重排前的矩形快照；非空说明这次渲染是「顺序变了」，需要补位。 */
    const beforeRef = useRef<Map<string, DOMRect>>(new Map());
    /** 正在拖的项；放 ref 里，拖动期间不该触发渲染。 */
    const dragRef = useRef<string | null>(null);
    /** 上一次 dragover 命中的项：同一项连续掠过只处理一次，否则会不停重排 + 重启动画（鬼畜闪动）。 */
    const overRef = useRef<string | null>(null);
    /** 拖动结束的时间戳：紧跟着的 click 可能是浏览器补的，要吞掉。 */
    const dragEndRef = useRef<number | null>(null);

    const snapshot = (): void => {
      const map = new Map<string, DOMRect>();
      if (gridRef.current !== null) {
        for (const node of gridRef.current.querySelectorAll<HTMLElement>('[data-menu-id]')) {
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
      if (gridRef.current === null) return;
      for (const node of gridRef.current.querySelectorAll<HTMLElement>('[data-menu-id]')) {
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

    /** 只剩一项显示时不许再关：空配置会被读成「默认全显示」，等于静默回退。 */
    const isLastShown = (row: MenuSelectionRow): boolean => row.on && shown.length === 1;

    const toggle = (row: MenuSelectionRow): void => {
      if (props.busy || isLastShown(row)) return;
      if (isDragClickGuarded(dragEndRef.current, Date.now())) return;
      apply(setMenuRowOn(props.rows, row.id, !row.on));
    };

    /** 键盘调序：聚焦格子后 Alt + ↑↓（也接受 ←→）前后挪一格。 */
    const onKeyDown =
      (row: MenuSelectionRow) =>
      (event: KeyLikeEvent): void => {
        if (!row.on) return;
        const delta = menuGridKeyDelta(event.key, event.altKey === true);
        if (delta === null) return;
        // 即使到边界也吃掉默认行为：Alt+← 在部分平台是「后退」，不能让页面被导航走。
        event.preventDefault();
        if (props.busy) return;
        const target = menuGridNeighbor(shown, row.id, delta);
        if (target === null) return;
        apply(moveShownMenuRow(props.rows, row.id, target));
      };

    const tile = (row: MenuSelectionRow, index: number): ReturnType<typeof h> => {
      const lastShown = isLastShown(row);
      return h('button', {
        key: row.id,
        type: 'button',
        className: 'dsh-pet-cfg__menuTile',
        'data-menu-id': row.id,
        'aria-pressed': row.on,
        'aria-disabled': lastShown ? 'true' : undefined,
        disabled: props.busy,
        // 最后一项用说明文案解释为什么点不动；其余项的 tooltip 就是菜单名。
        title: lastShown ? t('menuHint') : row.label,
        draggable: row.on && !props.busy,
        onClick: () => toggle(row),
        onKeyDown: onKeyDown(row),
        onDragStart: (event: DragLikeEvent) => {
          if (!row.on || props.busy) return;
          dragRef.current = row.id;
          overRef.current = null;
          dragEndRef.current = null;
          event.dataTransfer?.setData('text/plain', row.id);
        },
        onDragOver: row.on
          ? (event: DragLikeEvent) => {
              event.preventDefault();
              const source = dragRef.current;
              if (source === null || source === row.id || props.busy) return;
              // 同一次掠过只处理一次：dragover 每帧都发，逐次重排会把动画不停打断（鬼畜闪动）。
              if (overRef.current === row.id) return;
              overRef.current = row.id;
              apply(moveShownMenuRow(props.rows, source as MenuItemId, row.id));
            }
          : undefined,
        onDragEnd: () => {
          dragRef.current = null;
          overRef.current = null;
          dragEndRef.current = Date.now();
        },
        children: [
          row.on && props.showIndex && index >= 0
            ? h('span', {
                key: 'i',
                className: 'dsh-pet-cfg__menuTileIdx',
                'aria-hidden': 'true',
                children: String(index + 1),
              })
            : null,
          h('span', {
            key: 'n',
            className: 'dsh-pet-cfg__menuTileName',
            title: row.label,
            children: row.label,
          }),
          row.desktopOnly
            ? h('span', { key: 't', className: 'dsh-pet-cfg__menuTileTag', children: t('menuDesktop') })
            : null,
        ],
      });
    };

    /** 两段并存时才画段标签：只显示一段时标签是多余的一行。 */
    const sect = (text: string, isSecond: boolean): ReturnType<typeof h> =>
      h('div', {
        key: isSecond ? 'sect-hidden' : 'sect-shown',
        className: 'dsh-pet-cfg__menuSect' + (isSecond ? ' is-second' : ''),
        children: text,
      });

    const both = shown.length > 0 && hidden.length > 0;
    const children: Array<ReturnType<typeof h> | null> = [];
    if (both) children.push(sect(t('menuShown'), false));
    shown.forEach((row, index) => children.push(tile(row, index)));
    if (both) children.push(sect(t('menuHidden'), true));
    hidden.forEach((row) => children.push(tile(row, -1)));

    return h('div', {
      className: 'dsh-pet-cfg__menuGrid',
      role: 'group',
      'aria-label': t('menuTitle'),
      ref: gridRef,
      children,
    });
  };
}
