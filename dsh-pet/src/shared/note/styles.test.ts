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
import {
  NOTE_CSS,
  NOTE_FONT_SCALE,
  NOTE_PANEL_METRICS,
  NOTE_SCALE_DEFAULT,
  NOTE_SCALE_MAX,
  NOTE_SCALE_MIN,
  NOTE_MIN_ROOT_PX,
  NOTE_SCALE_PRESETS,
  clampNotePanelScale,
  notePanelTopMarginPx,
  noteRootFontPx,
} from './styles.ts';
import { todoPanelTopMarginPx } from '../todo/styles.ts';
import type { FontConfig } from '../types.ts';

/** 面板自身高度（px）：两屏共用同一高度，与 notePanelTopMarginPx 同一份预算。 */
function panelHeightPx(font: FontConfig | undefined, size: number): number {
  const m = NOTE_PANEL_METRICS;
  return (m.head + m.content + m.footer) * noteRootFontPx(font, size);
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

describe('notePanelTopMarginPx —— 缩放倍率', () => {
  test('倍率越大，窗口上边距跟着等比变大', () => {
    const base = notePanelTopMarginPx(DEFAULT_FONT, 462, 1);
    const wide = notePanelTopMarginPx(DEFAULT_FONT, 462, 1.25);
    assert.ok(wide > base, `放大后面板更高，实得 ${wide}px vs ${base}px`);
  });

  test('离谱的倍率被夹回允许区间，不产出负数或无穷', () => {
    for (const raw of [0, -3, 99, Number.NaN, Number.POSITIVE_INFINITY]) {
      const px = notePanelTopMarginPx(DEFAULT_FONT, 462, raw);
      assert.ok(Number.isFinite(px) && px > 0, `raw=${raw} 实得 ${px}`);
    }
  });

  test('夹取只认有限数字，非法值回落到默认倍率', () => {
    assert.equal(clampNotePanelScale(undefined), NOTE_SCALE_DEFAULT);
    assert.equal(clampNotePanelScale('1.25' as unknown as number), NOTE_SCALE_DEFAULT);
    assert.equal(clampNotePanelScale(0), NOTE_SCALE_MIN);
    assert.equal(clampNotePanelScale(99), NOTE_SCALE_MAX);
    for (const preset of NOTE_SCALE_PRESETS) {
      assert.equal(clampNotePanelScale(preset), preset, `预设 ${preset} 应保持原值`);
    }
  });

  test('缩放靠 CSS 变量实现（宽度与高度都跟着它走，而不是只撑大外框）', () => {
    assert.ok(NOTE_CSS.includes('var(--note-scale,1)'), '根字号要乘 --note-scale');
    assert.ok(/width:min\(calc\(var\(--t\)\*\d+\)/.test(NOTE_CSS), '宽度应从 --t 推导，否则放大后行宽不变');
  });
});

describe('noteRootFontPx —— 最小可读字号', () => {
  test('宠物很小时抬到下限：240px 下不再掉到 6~7px', () => {
    const px = noteRootFontPx(DEFAULT_FONT, 240);
    assert.equal(px, NOTE_MIN_ROOT_PX, `小宠物应被抬到下限，实得 ${px}px`);
    // 对照：不设下限时只有 6.7px 左右，确实没法读。
    assert.ok(resolveFontPx(DEFAULT_FONT, 240).bubble * NOTE_FONT_SCALE < 8);
  });

  test('大宠物不受下限影响，仍按气泡字号等比放大', () => {
    const px = noteRootFontPx(DEFAULT_FONT, 600);
    assert.ok(px > NOTE_MIN_ROOT_PX, `大宠物应超过下限，实得 ${px}px`);
  });

  test('倍率作用在抬升之后：小宠物选宽松档确实更大（不是被夹成同一个值）', () => {
    const compact = noteRootFontPx(DEFAULT_FONT, 240, 0.85);
    const loose = noteRootFontPx(DEFAULT_FONT, 240, 1.25);
    assert.ok(loose > compact, `宽松(${loose}) 应大于紧凑(${compact})`);
  });

  test('CSS 的 --t 与上边距走同一口径（含 max(12px,...)）', () => {
    assert.ok(NOTE_CSS.includes('max(12px,var(--f)*0.618)'), '--t 要先抬到下限再乘倍率');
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
