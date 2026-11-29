/** 「右键菜单」卡收起态的契约测试：只有摘要行，不渲染列表；展开/定位交给 menu-panel 与 menu-placement。 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { makeMenuCard } from './menu-card.ts';

/** 用真实 react 渲染收起态：只有真实渲染能证明文字真的进了 DOM。 */
function markup(value: readonly string[] = []): string {
  const rt = {
    h: React.createElement,
    t: (key: string) => key,
    useState: (init: unknown) => [init, () => {}],
    useEffect: () => {},
    useRef: (initial: unknown) => ({ current: initial }),
  };
  const Card = makeMenuCard(rt as never);
  return renderToStaticMarkup(Card({ busy: false, value, onChange: () => {} }) as never);
}

describe('MenuCard —— 收起态', () => {
  test('只有一行：标题、问号、摘要按钮，没有列表项', () => {
    const html = markup();
    assert.ok(html.includes('menuTitle'), '卡片标题必须渲染出来');
    assert.ok(html.includes('menuSummary'), '摘要按钮必须有文案（不是空白按钮）');
    assert.ok(html.includes('▾'), '摘要按钮要有展开箭头');
    assert.ok(!html.includes('data-menu-id'), '收起态不该渲染任何列表项');
    assert.ok(!html.includes('menuPanel'), '收起态不该渲染面板');
  });

  test('摘要按钮带 aria-expanded=false（无障碍状态）', () => {
    assert.ok(markup().includes('aria-expanded="false"'), '收起时应声明为未展开');
  });

  test('计数取已显示项数：只配两项时摘要走同一份文案', () => {
    const html = markup(['chat', 'whisper']);
    assert.ok(html.includes('menuSummary'), '计数由 {n} 替换，测试里 t 返回 key 所以只验证按钮在');
    assert.ok(!html.includes('data-menu-id'), '仍然不该渲染列表');
  });
});
