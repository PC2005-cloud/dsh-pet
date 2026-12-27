/** 设置页菜单行模型的契约测试：摊开、折回、两段拆分、勾选挪位、段内重排。 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { MENU_ORDER } from './catalog.ts';
import { menuSelectionConfig, menuSelectionRows, moveShownMenuRow, setMenuRowOn, splitMenuRows } from './selection.ts';

const ids = (rows: readonly { id: string }[]): string[] => rows.map((row) => row.id);

describe('menuSelectionRows —— 配置摊成行', () => {
  test('不配：全部显示，顺序等于目录顺序', () => {
    const { shown, hidden } = splitMenuRows(menuSelectionRows(undefined));
    assert.deepEqual(ids(shown), [...MENU_ORDER], '没配过就是默认全显示');
    assert.deepEqual(hidden, [], '默认不该有未显示的项');
  });

  test('配了部分项：已显示按配置顺序在前，未显示按目录顺序在后', () => {
    const { shown, hidden } = splitMenuRows(menuSelectionRows(['chat', 'show-balance']));
    assert.deepEqual(ids(shown), ['chat', 'show-balance'], '已显示按配置顺序');
    assert.deepEqual(
      hidden.slice(0, 2).map((row) => row.id),
      MENU_ORDER.filter((id) => id !== 'chat' && id !== 'show-balance').slice(0, 2),
      '未显示按目录顺序补齐',
    );
  });

  test('目录外的键与重复键被丢弃', () => {
    const { shown } = splitMenuRows(menuSelectionRows(['nope', 'chat', ' chat ', 'whisper']));
    assert.deepEqual(ids(shown), ['chat', 'whisper'], '未知键丢弃，重复键只留第一次');
  });

  test('指定位置：默认显示，并标成仅 Web', () => {
    const row = menuSelectionRows(undefined).find((item) => item.id === 'pick-position');
    assert.ok(row);
    assert.equal(row.label, '指定位置');
    assert.equal(row.webOnly, true);
    assert.equal(row.desktopOnly, false);
  });
});

describe('menuSelectionConfig —— 行折回配置', () => {
  test('全勾且顺序等于目录顺序：给空数组（保留「没配过」，新菜单项还能自动出现）', () => {
    assert.deepEqual(menuSelectionConfig(menuSelectionRows(undefined)), []);
    assert.deepEqual(menuSelectionConfig(menuSelectionRows([...MENU_ORDER])), []);
  });

  test('隐藏一项：输出不含它，其余保持顺序', () => {
    const rows = setMenuRowOn(menuSelectionRows(undefined), 'chat', false);
    const config = menuSelectionConfig(rows);
    assert.ok(!config.includes('chat'), '隐藏的项不该出现在配置里');
    assert.equal(config.length, MENU_ORDER.length - 1, '其余项应全部保留');
  });

  test('全勾但顺序被改过：不是默认，原样给出这个顺序', () => {
    const moved = moveShownMenuRow(menuSelectionRows(undefined), MENU_ORDER[0], MENU_ORDER[1]);
    assert.deepEqual(menuSelectionConfig(moved).slice(0, 2), [MENU_ORDER[1], MENU_ORDER[0]], '调过顺序必须写出数组');
  });
});

describe('setMenuRowOn —— 勾选挪位', () => {
  test('隐藏：该项移到「未显示」段末尾', () => {
    const rows = setMenuRowOn(menuSelectionRows(undefined), 'chat', false);
    const { shown, hidden } = splitMenuRows(rows);
    assert.ok(!ids(shown).includes('chat'), '隐藏后不该留在已显示段');
    assert.equal(ids(hidden)[ids(hidden).length - 1], 'chat', '应排到未显示段末尾');
  });

  test('重新显示：追加到「已显示」段末尾，而不是插回原位', () => {
    const hiddenOnce = setMenuRowOn(menuSelectionRows(undefined), 'chat', false);
    const restored = setMenuRowOn(hiddenOnce, 'chat', true);
    const { shown } = splitMenuRows(restored);
    assert.equal(ids(shown)[ids(shown).length - 1], 'chat', '加回时应追加到末尾');
  });

  test('状态没变时原样返回（不制造多余渲染）', () => {
    const rows = menuSelectionRows(undefined);
    assert.deepEqual(setMenuRowOn(rows, 'chat', true), rows);
  });
});

describe('moveShownMenuRow —— 段内重排', () => {
  test('把前面的项拖到后面：落点决定新位置', () => {
    const rows = menuSelectionRows(undefined);
    const next = moveShownMenuRow(rows, MENU_ORDER[0], MENU_ORDER[2]);
    assert.deepEqual(
      ids(splitMenuRows(next).shown).slice(0, 3),
      [MENU_ORDER[1], MENU_ORDER[2], MENU_ORDER[0]],
      '第一项应落到第三项的位置',
    );
  });

  test('拖到未显示的项上：不做任何改变', () => {
    const hiddenOnce = setMenuRowOn(menuSelectionRows(undefined), 'chat', false);
    assert.deepEqual(moveShownMenuRow(hiddenOnce, 'whisper', 'chat'), hiddenOnce);
  });

  test('源与目标相同时原样返回', () => {
    const rows = menuSelectionRows(undefined);
    assert.deepEqual(moveShownMenuRow(rows, 'chat', 'chat'), rows);
  });
});
