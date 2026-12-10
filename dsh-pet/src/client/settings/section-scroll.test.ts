/**
 * 切板块复位的位移契约测试。
 *
 * 五条契约：
 *   1. 需要滚动：section 顶边对到容器顶部下方 8px；
 *   2. 已在目标位置：返回 null，调用方不写 scrollTop（避免抖动）；
 *   3. 接近底部：钳到 maxScroll，不越过容器可滚范围；
 *   4. 没有可滚区间（maxScroll 为 0）：返回 null；
 *   5. 位移只按容器顶边算，且目标不低于 0（容器在页面中部、section 在容器上方都成立）。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { planSectionScroll, scrollSectionToTop } from './section-scroll.ts';

describe('planSectionScroll —— 切板块回顶的位移', () => {
  test('需要滚动：section 顶边对到容器顶部下方 8px', () => {
    const target = planSectionScroll({ sectionTop: 320, scrollerTop: 60, scrollTop: 100, maxScroll: 2000 });
    assert.equal(target, 100 + 320 - 60 - 8, '位移 = 当前 scrollTop + 间距差 - 8px');
    assert.equal(target, 352);
  });

  test('已在目标位置：返回 null，不重复写同一个值', () => {
    const target = planSectionScroll({ sectionTop: 108, scrollerTop: 100, scrollTop: 0, maxScroll: 2000 });
    assert.equal(target, null, 'section 已距容器顶部 8px，不应再写 scrollTop');
  });

  test('亚像素级的「已就位」也返回 null，不触发无意义的重排', () => {
    const target = planSectionScroll({ sectionTop: 108.4, scrollerTop: 100, scrollTop: 0.5, maxScroll: 2000 });
    assert.equal(target, null, '差 0.1px 时写入只换来抖动');
  });

  test('接近底部：钳到 maxScroll，不越过容器可滚范围', () => {
    const target = planSectionScroll({ sectionTop: 2400, scrollerTop: 0, scrollTop: 1500, maxScroll: 1600 });
    assert.equal(target, 1600, '最多滚到 maxScroll');
  });

  test('没有可滚动容器：maxScroll 为 0 时返回 null', () => {
    const target = planSectionScroll({ sectionTop: 300, scrollerTop: 0, scrollTop: 0, maxScroll: 0 });
    assert.equal(target, null, '内容装得下就没有可滚区间');
  });

  test('容器在页面中部：按容器顶边算，不按视口顶边算', () => {
    const target = planSectionScroll({ sectionTop: 900, scrollerTop: 400, scrollTop: 730, maxScroll: 2000 });
    assert.equal(target, 730 + 900 - 400 - 8, '位移同样与视口无关，只看 section 与容器的相对位置');
  });

  test('section 在容器上方：目标不低于 0', () => {
    const target = planSectionScroll({ sectionTop: 92, scrollerTop: 100, scrollTop: 2, maxScroll: 2000 });
    assert.equal(target, 0, '算出来是负值时贴住顶部，不写负 scrollTop');
  });

  test('实测值非法（NaN / Infinity）：返回 null，不写半套坐标', () => {
    const target = planSectionScroll({ sectionTop: Number.NaN, scrollerTop: 0, scrollTop: 0, maxScroll: 100 });
    assert.equal(target, null, '取不到尺寸时宁可不动');
  });
});

describe('scrollSectionToTop —— 无 section 时是空操作', () => {
  test('ref 还是 null：直接返回，不抛也不碰任何滚动容器', () => {
    assert.doesNotThrow(() => scrollSectionToTop(null), '首帧还没挂载时常走到这里');
  });
});
