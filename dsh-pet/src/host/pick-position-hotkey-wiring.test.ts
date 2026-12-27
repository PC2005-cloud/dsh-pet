/**
 * 「指定位置」快捷键接线守卫：Web 与桌面都要把 G 键接到选点动作，右键菜单都要展示提示。
 * 行为由 shared 判据、全局命令与桌面 onHotkey 测试分别覆盖；这里只钉住两端接线不遗漏。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const readSource = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

test('Web 悬停 G 键接到选点，全局命令句柄也能触发同一动作', () => {
  const entry = readSource('../../src/client/pet/card/entry.ts');
  assert.match(entry, /isPickPositionHotkey\(e\)/);
  assert.match(entry, /startPickPositionRef\.current\(\)/);
  assert.match(entry, /pickPosition: \(\) => startPickPositionRef\.current\(\)/);
  assert.match(
    entry,
    /label: MENU_LABELS\['pick-position'\], action: 'pick-position', hint: PICK_POSITION_HOTKEY_HINT/,
  );
});

test('桌面右键菜单展示 G 键提示，悬停 G 键调用选点入口', () => {
  const menu = readSource('../../runtime/electron-helper/sprite/menu.js');
  assert.match(menu, /action: 'pick-position', hint: S\.PICK_POSITION_HOTKEY_HINT/);
  const input = readSource('../../runtime/electron-helper/sprite/input.js');
  assert.match(input, /S\.isPickPositionHotkey\(e\)/);
  assert.match(input, /this\.beginPickPosition\(\)/);
});
