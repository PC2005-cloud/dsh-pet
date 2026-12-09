/**
 * 笔记面板的尺寸预算（src/shared/note/styles.ts）：面板随字号缩放，窗口上边距装得下整块面板。
 *
 * 只覆盖纯计算与常量部分；CSS 的实际观感由手动验收。
 *
 * 这里的上界（< 420px）不是随手写的：桌面窗口高 = 宠物盒 + 上边距(面板) + 下边距，
 * 默认宠物 462px 时已经吃掉一千上下，面板再高就会在 1080p 屏幕上被工作区钳掉、顶端被切。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { BUBBLE_OVERLAP_RATIO, DEFAULT_FONT, bubbleTopMarginPx, resolveFontPx } from '../fonts.ts';
import { NOTE_CSS, NOTE_FONT_SCALE, NOTE_PANEL_METRICS, notePanelTopMarginPx } from './styles.ts';
import { todoPanelTopMarginPx } from '../todo/styles.ts';
import type { FontConfig } from '../types.ts';

/** 面板自身高度（px）：两屏共用同一高度，与 notePanelTopMarginPx 同一份预算。 */
function panelHeightPx(font: FontConfig | undefined, size: number): number {
  const m = NOTE_PANEL_METRICS;
  return (m.head + m.content + m.footer) * resolveFontPx(font, size).bubble * NOTE_FONT_SCALE;
}

describe('notePanelTopMarginPx —— 桌面窗口上边距', () => {
  test('默认配置：面板比纯气泡预算高，窗口要按面板加高', () => {
    const px = notePanelTopMarginPx(DEFAULT_FONT, 462);
    assert.ok(px > bubbleTopMarginPx(DEFAULT_FONT, 462), '面板比气泡高，窗口要按面板加高');
    assert.ok(px < 420, `不该离谱，实得 ${px}px`);
  });

  test('上边距覆盖面板高度减去底边探出的部分', () => {
    const px = notePanelTopMarginPx(DEFAULT_FONT, 462);
    const need = panelHeightPx(DEFAULT_FONT, 462) - 462 * BUBBLE_OVERLAP_RATIO;
    assert.ok(px >= need, `上边距 ${px} < 面板需求 ${need}`);
  });

  test('与待办面板同量级：两块面板不该一块比另一块高出一大截', () => {
    const note = notePanelTopMarginPx(DEFAULT_FONT, 462);
    const todo = todoPanelTopMarginPx(DEFAULT_FONT, 462);
    assert.ok(
      Math.abs(note - todo) < 80,
      `两块面板高度应接近（笔记 ${note}px / 待办 ${todo}px），否则切面板时窗口会明显跳变`,
    );
  });

  test('字号调大：上边距跟着面板等比变大', () => {
    const base = notePanelTopMarginPx(DEFAULT_FONT, 462);
    const big = notePanelTopMarginPx({ ...DEFAULT_FONT, size: 42 }, 462);
    assert.ok(big > base * 1.5, `字号翻倍后上边距应显著变大，实得 ${big}px`);
  });

  test('font 缺失：按默认口径换算，不产出 NaN 或负数', () => {
    const px = notePanelTopMarginPx(undefined, 462);
    assert.ok(Number.isFinite(px) && px > 0, `实得 ${px}`);
  });
});

describe('NOTE_CSS —— hidden 守卫', () => {
  test('凡是「有 display 声明又用 hidden 切换」的容器，都有对应的 [hidden] 守卫', () => {
    // 这几条都用 parts.xxx.hidden 切换，且自身声明了 display:flex —— 缺守卫时 hidden 会被覆盖，
    // 表现是「加载中…」常驻、阅读态工具条不消失、筛选条关不掉。
    for (const name of ['empty', 'list', 'tools', 'chiprow']) {
      assert.ok(
        NOTE_CSS.includes(`.dsh-pet-note-${name}[hidden]`),
        `缺少 .dsh-pet-note-${name}[hidden]{display:none} 守卫`,
      );
    }
  });
});

describe('NOTE_CSS —— 尺寸锚字号', () => {
  test('面板尺寸从 --f 派生，不写死字号与宽度', () => {
    assert.ok(NOTE_CSS.includes('var(--f)'), '面板尺寸应锚 --f');
    assert.ok(!/font-size:\s*\d+px/.test(NOTE_CSS), '面板字号不应写死像素');
  });

  test('宽度留了视口兜底：宠物调小、窗口变窄时面板不会溢出', () => {
    assert.ok(NOTE_CSS.includes('calc(100vw - 16px)'), '宽度要有视口上限');
  });

  test('两屏共用一个固定高度（高度随内容变会让窗口尺寸跟着跳）', () => {
    // 内容区高度写在根节点上，两屏都是 flex:1；若某一屏写死高度，切屏时窗口就会变。
    assert.ok(NOTE_CSS.includes('height:calc(var(--t)*'), '根节点应有固定高度');
  });
});
