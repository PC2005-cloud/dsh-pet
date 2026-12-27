/** 设置页菜单列表的行模型：配置数组 ↔ 「已显示 / 未显示」两段；全勾按目录序时折回空数组（= 没配过）。 */
import { MENU_DESKTOP_ONLY, MENU_LABELS, MENU_ORDER, MENU_WEB_ONLY, type MenuItemId } from './catalog.ts';

/** 列表里的一行。 */
export interface MenuSelectionRow {
  readonly id: MenuItemId;
  readonly label: string;
  readonly desktopOnly: boolean;
  readonly webOnly: boolean;
  readonly on: boolean;
}

/** 配置里的字符串是不是目录里的 id（顺便收窄类型）。 */
function isMenuItemId(value: string): value is MenuItemId {
  return (MENU_ORDER as readonly string[]).includes(value);
}

/**
 * 把配置摊成行。
 *
 * @param selected - 条目级 `menu`；缺省或空数组表示默认（全勾、目录顺序）。
 * @returns 已显示的项按配置顺序在前，未显示的项按目录顺序在后；不在目录里的键被丢弃。
 */
export function menuSelectionRows(selected: readonly string[] | undefined): MenuSelectionRow[] {
  const picked: MenuItemId[] = [];
  for (const raw of selected ?? []) {
    const id = raw.trim();
    // 目录外的键（手写笔误、旧版本遗留）直接丢：这里只渲染设置页能显示的行。
    if (isMenuItemId(id) && !picked.includes(id)) picked.push(id);
  }
  const row = (id: MenuItemId, isOn: boolean): MenuSelectionRow => ({
    id,
    label: MENU_LABELS[id],
    desktopOnly: MENU_DESKTOP_ONLY.has(id),
    webOnly: MENU_WEB_ONLY.has(id),
    on: isOn,
  });
  // 空配置（或只有认不出的键）= 默认：全部勾选、按目录顺序。设置页不该把「没配过」显示成「全不显示」。
  if (picked.length === 0) return MENU_ORDER.map((id) => row(id, true));
  const on = new Set<MenuItemId>(picked);
  return [...picked.map((id) => row(id, true)), ...MENU_ORDER.filter((id) => !on.has(id)).map((id) => row(id, false))];
}

/**
 * 把行折回配置。
 *
 * @param rows - 当前行。
 * @returns 已显示项按行顺序组成的数组；全勾且顺序等于目录顺序时返回空数组（默认）。
 */
export function menuSelectionConfig(rows: readonly MenuSelectionRow[]): string[] {
  const ids = rows.filter((row) => row.on).map((row) => row.id);
  const isDefault = ids.length === MENU_ORDER.length && ids.every((id, index) => id === MENU_ORDER[index]);
  return isDefault ? [] : ids;
}

/**
 * 拆成面板要画的两段。
 *
 * @param rows - 当前行。
 * @returns `shown` 保持行顺序（即菜单顺序），`hidden` 保持目录顺序。
 */
export function splitMenuRows(rows: readonly MenuSelectionRow[]): {
  readonly shown: readonly MenuSelectionRow[];
  readonly hidden: readonly MenuSelectionRow[];
} {
  return { shown: rows.filter((row) => row.on), hidden: rows.filter((row) => !row.on) };
}

/**
 * 勾选或取消某一项，并按面板语义挪位。
 *
 * @param rows - 当前行。
 * @param id - 要改的项。
 * @param on - 显示还是隐藏。
 * @returns 新行数组；重新显示时追加到「已显示」末尾，隐藏时移到「未显示」末尾。
 */
export function setMenuRowOn(rows: readonly MenuSelectionRow[], id: MenuItemId, on: boolean): MenuSelectionRow[] {
  const row = rows.find((item) => item.id === id);
  if (row === undefined || row.on === on) return [...rows];
  const rest = rows.filter((item) => item.id !== id);
  const shownCount = rest.filter((item) => item.on).length;
  // 显示 → 插在最后一个已显示项之后；隐藏 → 丢到数组末尾（也就是「未显示」段的末尾）。
  rest.splice(on ? shownCount : rest.length, 0, { ...row, on });
  return rest;
}

/**
 * 在「已显示」段内把一项挪到另一项的位置。
 *
 * @param rows - 当前行。
 * @param sourceId - 被拖的项。
 * @param targetId - 落点所在的项。
 * @returns 新行数组；任一侧未显示时原样返回。
 */
export function moveShownMenuRow(
  rows: readonly MenuSelectionRow[],
  sourceId: MenuItemId,
  targetId: MenuItemId,
): MenuSelectionRow[] {
  const { shown, hidden } = splitMenuRows(rows);
  const from = shown.findIndex((row) => row.id === sourceId);
  const to = shown.findIndex((row) => row.id === targetId);
  if (from < 0 || to < 0 || from === to) return [...rows];
  const next = [...shown];
  const moved = next.splice(from, 1)[0];
  if (moved === undefined) return [...rows];
  next.splice(to, 0, moved);
  return [...next, ...hidden];
}
