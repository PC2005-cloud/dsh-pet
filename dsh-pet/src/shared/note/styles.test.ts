/**
 * 笔记面板的尺寸预算（src/shared/note/styles.ts）：档位只改宽高、字号只服从字号设置，
 * 窗口上边距装得下整块面板。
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
  NOTE_MIN_ROOT_PX,
  NOTE_PANEL_BOX,
  NOTE_SCALE_DEFAULT,
  NOTE_SCALE_MAX,
  NOTE_SCALE_MIN,
  NOTE_SCALE_PRESETS,
  clampNotePanelScale,
  notePanelBoxOf,
  notePanelHeightEm,
  notePanelPresetOf,
  notePanelTopMarginPx,
  noteRootFontPx,
} from './styles.ts';
import { todoPanelTopMarginPx } from '../todo/styles.ts';
import type { FontConfig } from '../types.ts';

/** 面板自身高度（px）：两屏共用同一高度，与 notePanelTopMarginPx 同一份预算。 */
function panelHeightPx(font: FontConfig | undefined, size: number, scale: number = NOTE_SCALE_DEFAULT): number {
  return notePanelHeightEm(scale) * noteRootFontPx(font, size);
}

/** 取 NOTE_CSS 里某条规则（选择器 → 到右花括号）的文本，用来断言「某变量没出现在这条规则里」。 */
function cssRuleBody(selector: string): string {
  const at = NOTE_CSS.indexOf(selector);
  assert.ok(at >= 0, `NOTE_CSS 里找不到规则 ${selector}`);
  return NOTE_CSS.slice(at, NOTE_CSS.indexOf('}', at));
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

describe('尺寸档位 —— 只改盒子，不改文字', () => {
  test('档位不改变面板字号：字号只由字号设置决定', () => {
    // 这是用户明确要求的语义：档位是「一屏多读几行」，不是「把字放大」。
    // noteRootFontPx 已经没有档位参数，这里再断言一次高度会变、字号不变，防止以后被改回去。
    const heights = [0.85, 1, 1.25].map((preset) => notePanelHeightEm(preset));
    assert.equal(new Set(heights).size, 3, '三档的内容区高度必须互不相同');
    for (const size of [240, 300, 462, 600]) {
      const px = noteRootFontPx(DEFAULT_FONT, size);
      assert.ok(Number.isFinite(px) && px > 0, `size=${size} 实得 ${px}`);
    }
  });

  test('档位越大，窗口上边距越大（面板更高）', () => {
    const compact = notePanelTopMarginPx(DEFAULT_FONT, 462, 0.85);
    const standard = notePanelTopMarginPx(DEFAULT_FONT, 462, 1);
    const roomy = notePanelTopMarginPx(DEFAULT_FONT, 462, 1.25);
    assert.ok(compact < standard, `紧凑(${compact}) 应小于标准(${standard})`);
    assert.ok(standard < roomy, `标准(${standard}) 应小于宽松(${roomy})`);
  });

  test('宽松必须又更宽又更高，不能只加宽', () => {
    const standard = notePanelBoxOf(1);
    const roomy = notePanelBoxOf(1.25);
    assert.ok(roomy.widthEm > standard.widthEm, '宽松的宽度倍数要更大');
    assert.ok(roomy.contentEm > standard.contentEm, '宽松的内容区要更高，否则只让行更长');
  });

  test('紧凑绝不窄于待办面板：全尺寸区间都成立', () => {
    // 待办的宽度规则是 max(220px, calc(var(--f)*14.65))（见 shared/todo/styles.ts）。
    // 笔记的宽度锚 --t（= max(12px, --f*0.618)），这里按同一口径复算并逐尺寸比较。
    for (const size of [120, 180, 240, 300, 360, 462, 600, 900]) {
      const f = resolveFontPx(DEFAULT_FONT, size).bubble;
      const t = noteRootFontPx(DEFAULT_FONT, size);
      const noteW = t * NOTE_PANEL_BOX.compact.widthEm;
      const todoW = Math.max(220, f * 14.65);
      assert.ok(noteW >= todoW, `size=${size} 时紧凑(${noteW.toFixed(1)}) 窄于待办(${todoW.toFixed(1)})`);
    }
  });

  test('标准档精确还原加档位之前的宽度（就是 --t * 32）', () => {
    // 旧规则是 width:calc(var(--t)*32)。锚 --t 而不是 --f 才能在小宠物下也对上：
    // 宠物 240px 时 --f 只有 10.9px，但 --t 被抬到 12px，旧宽度是 384px。
    for (const size of [180, 240, 462, 600]) {
      const t = noteRootFontPx(DEFAULT_FONT, size);
      const standard = t * NOTE_PANEL_BOX.standard.widthEm;
      assert.equal(standard, t * 32, `size=${size} 时标准档应等于 --t*32`);
      // 对照：若锚 --f 而不是 --t，小宠物下会明显更窄，正是要避免的回归。
      const f = resolveFontPx(DEFAULT_FONT, size).bubble;
      if (size === 240) {
        assert.ok(standard > f * 32, `锚 --f 会算成 ${(f * 32).toFixed(0)}，比原来的 ${standard} 更窄`);
      }
    }
  });

  test('离谱的倍率被吸附回合法档位，不产出负数或无穷', () => {
    for (const raw of [0, -3, 99, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      const px = notePanelTopMarginPx(DEFAULT_FONT, 462, raw as number);
      assert.ok(Number.isFinite(px) && px > 0, `raw=${raw} 实得 ${px}`);
      assert.ok(notePanelHeightEm(raw) > 0, `raw=${raw} 高度应为正`);
    }
  });

  test('吸附：三档原值保持原档，中间值取最近一档', () => {
    assert.equal(notePanelPresetOf(0.85), 'compact');
    assert.equal(notePanelPresetOf(1), 'standard');
    assert.equal(notePanelPresetOf(1.25), 'roomy');
    assert.equal(notePanelPresetOf(1.2), 'roomy', '1.2 距 1.25 更近');
    assert.equal(notePanelPresetOf(undefined), 'standard', '非法值按标准档');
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

  test('档位靠两个几何 CSS 变量实现，且不再有 --note-scale', () => {
    assert.ok(NOTE_CSS.includes('var(--note-wm'), '宽度倍数变量应出现在 CSS 里');
    assert.ok(NOTE_CSS.includes('var(--note-ch'), '内容区高度变量应出现在 CSS 里');
    assert.ok(!NOTE_CSS.includes('--note-scale'), '旧的等比缩放变量应已移除');
  });

  test('回归：气泡外壳的规则不得引用 --t（自定义属性只向下继承，引用即整条声明失效）', () => {
    // 踩过：width 写在外层 .dsh-pet-note-bubble 上却用 var(--t)，而 --t 定义在内层 .dsh-pet-note 上，
    // 外层拿不到 → width 声明无效 → 宽度退回内容撑开的值，档位怎么调都「不变窄/不变宽」。
    const outer = cssRuleBody('.dsh-pet-bubble.dsh-pet-note-bubble');
    assert.ok(!outer.includes('var(--t)'), `外层规则不能引用 --t：${outer}`);
    const inner = cssRuleBody('.dsh-pet-note{');
    assert.ok(inner.includes('var(--t)'), '内层自带 --t，宽度与高度在这里算');
    assert.ok(inner.includes('width:min('), '宽度必须定义在内层');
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

  test('CSS 的 --t 与上边距走同一口径（含 max(12px,...)），且不含档位倍率', () => {
    assert.ok(NOTE_CSS.includes('max(12px,var(--f)*0.618)'), '--t 要先抬到最小可读字号');
    assert.ok(!/--t:calc\([^)]*note-scale/.test(NOTE_CSS), '--t 不该再乘档位');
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
