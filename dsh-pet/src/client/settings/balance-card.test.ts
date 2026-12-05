/**
 * 「余额」卡的契约测试。
 *
 * 三条契约：
 *   1. 选项 = 「跟随」（空值）在首位 + props 给的服务商，不硬编码 id；
 *   2. 列表拉不到时只剩「跟随」，卡片仍然可用；
 *   3. 切换回传的是配置字段值，不是事件对象。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { makeBalanceCard, type BalanceCardProps } from './balance-card.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;
const BalanceCard = makeBalanceCard({ h, t: (key: string) => key } as never);

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  return [element, ...flatten(element.props?.children)];
}

/** 卡片里的服务商下拉：按无障碍名找，不依赖 DOM 结构。 */
const picker = (tree: unknown): Node | undefined =>
  flatten(tree).find((node) => node.props?.label === 'balanceProviderLabel');

/** 一张卡的完整输入；未覆盖的字段给固定值。 */
function props(over: Partial<BalanceCardProps> = {}): BalanceCardProps {
  return {
    busy: false,
    provider: '',
    providers: [
      { id: 'opencode-go', name: 'opencode Go' },
      { id: 'deepseek-official', name: 'DeepSeek 官方' },
    ],
    onProviderChange: () => {},
    ...over,
  };
}

describe('BalanceCard —— 余额服务商', () => {
  test('选项 = 「跟随」在首位 + 宿主给的服务商，不硬编码 id', () => {
    const select = picker(BalanceCard(props()));
    assert.ok(select, '卡片上要有余额服务商下拉');
    assert.deepEqual(
      (select.props.options as Array<{ id: string; label: string }>).map((option) => option.id),
      ['', 'opencode-go', 'deepseek-official'],
      '空值选项就是「跟随当前对话服务商」',
    );
  });

  test('下拉的值来自 props：空串 = 跟随，其余是具体服务商', () => {
    assert.equal(picker(BalanceCard(props()))?.props.value, '');
    assert.equal(picker(BalanceCard(props({ provider: 'opencode-go' })))?.props.value, 'opencode-go');
  });

  test('列表拉不到：只剩「跟随」一项，卡片仍可用', () => {
    const select = picker(BalanceCard(props({ providers: [] })));
    assert.deepEqual(
      (select?.props.options as Array<{ id: string }>).map((option) => option.id),
      [''],
    );
    assert.equal(select?.props.disabled, false);
  });

  test('切换回传字段值（不是事件对象）', () => {
    const seen: string[] = [];
    const select = picker(BalanceCard(props({ onProviderChange: (value) => seen.push(value) })));
    (select?.props.onChange as (value: string) => void)('deepseek-official');
    assert.deepEqual(seen, ['deepseek-official']);
  });

  test('busy 时下拉禁用', () => {
    assert.equal(picker(BalanceCard(props({ busy: true })))?.props.disabled, true);
  });
});
