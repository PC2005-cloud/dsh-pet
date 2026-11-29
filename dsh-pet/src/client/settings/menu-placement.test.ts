/** 下拉面板定位的契约测试：放得下就向下、放不下就向上、高度按可用空间夹取。 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MIN_SPACE_BELOW_PX,
  PANEL_GAP_PX,
  PANEL_MAX_HEIGHT_PX,
  panelPlacement,
  VIEWPORT_MARGIN_PX,
} from './menu-placement.ts';

const VIEWPORT = { width: 1000, height: 800 };

describe('panelPlacement —— 展开方向', () => {
  test('按钮偏上、下方空间充足：向下开', () => {
    const place = panelPlacement({ top: 100, bottom: 130, right: 600 }, VIEWPORT);
    assert.equal(place.top, 130 + PANEL_GAP_PX, '顶部应贴在按钮下方');
    assert.equal(place.bottom, null, '向下开时不该给 bottom');
  });

  test('按钮贴近底边：翻到上方，底边贴按钮上沿', () => {
    const anchor = { top: VIEWPORT.height - 40, bottom: VIEWPORT.height - 10, right: 600 };
    const place = panelPlacement(anchor, VIEWPORT);
    assert.equal(place.top, null, '向上开时不该给 top');
    assert.equal(place.bottom, VIEWPORT.height - anchor.top + PANEL_GAP_PX, '底边应贴在按钮上沿之上');
  });

  test('上方空间比下方大时也向上开（即使下方还有点空间）', () => {
    const anchor = { top: 700, bottom: 730, right: 600 };
    const place = panelPlacement(anchor, { width: 1000, height: 800 });
    assert.equal(place.top, null, '空间更大的一侧应优先');
  });
});

describe('panelPlacement —— 高度与右边界', () => {
  test('高度不超过面板上限', () => {
    const place = panelPlacement({ top: 10, bottom: 40, right: 600 }, VIEWPORT);
    assert.equal(place.maxHeight, PANEL_MAX_HEIGHT_PX, '空间很大时仍按上限夹住');
  });

  test('下方空间不足上限时，高度取实际可用空间（下面这句就是「被遮罩」那个 bug 的回归）', () => {
    const anchor = { top: 600, bottom: 780, right: 600 };
    const place = panelPlacement(anchor, VIEWPORT);
    assert.equal(place.top, null, '下方只剩吸入量时应向上开');
    assert.ok(place.maxHeight <= VIEWPORT.height - VIEWPORT_MARGIN_PX, '高度不能超过视口');
  });

  test('右边界按视口宽度换算，并留出边距', () => {
    const place = panelPlacement({ top: 10, bottom: 40, right: VIEWPORT.width }, VIEWPORT);
    assert.equal(place.right, VIEWPORT_MARGIN_PX, '贴右边缘时只留边距');
  });

  test('下方连最小空间都不够且上方更小：仍返回向上（调用方夹高度）', () => {
    const place = panelPlacement({ top: 20, bottom: 790, right: 500 }, VIEWPORT);
    assert.equal(place.top, null);
    assert.ok(place.maxHeight < MIN_SPACE_BELOW_PX, '可用空间小于最小阈值时高度应很小');
  });
});
