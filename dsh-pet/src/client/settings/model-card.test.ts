/**
 * 「AI 模型与对话上下文」卡（src/client/settings/model-card.ts）的契约测试。
 *
 * 两条契约：
 *   1. 三个对话开关的勾选态来自 `values`，切换回传的是配置字段名（键名错位会静默写坏别的开关）；
 *   2. 忙时全部控件禁用，模型选择器也拿到同一个 busy。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { makeModelCard, type ChatFlagValues } from './model-card.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;
/** 模型选择器替身：只把 props 原样挂出来，方便断言 busy 传到了。 */
const Picker = ((props: Record<string, unknown>) => ({ tag: 'select', props })) as never;
const ModelCard = makeModelCard({ h, t: (key: string) => key } as never, Picker);

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  return [element, ...flatten(element.props?.children)];
}

const allOff: ChatFlagValues = {
  whisperImageEnabled: false,
  chatImageEnabled: false,
  chatAnimationEnabled: false,
};

/** 三个对话开关的框：数字输入的 props 里没有 checked，据此区分。 */
const toggles = (tree: unknown): Node[] =>
  flatten(tree).filter((node) => node.tag === 'input' && node.props.checked !== undefined);

/** 四个数字输入：对话历史 / 配图上限 / 碎碎念周期 / 梦话周期。 */
const numbers = (tree: unknown): Node[] =>
  flatten(tree).filter((node) => node.tag === 'input' && node.props.type === 'number');

/** 一张卡的完整输入；未覆盖的字段给固定值。 */
function props(values: ChatFlagValues, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    busy: false,
    catalog: null,
    failed: false,
    whisperModel: { kind: 'follow' },
    chatModel: { kind: 'follow' },
    onModelChange: () => {},
    chatMemory: 6,
    chatImageLimit: 10,
    onChatMemoryChange: () => {},
    onChatImageLimitChange: () => {},
    whisperPeriod: 300,
    sleepTalkPeriod: 60,
    onWhisperPeriodChange: () => {},
    onSleepTalkPeriodChange: () => {},
    values,
    onFlagChange: () => {},
    ...over,
  };
}

describe('ModelCard —— 对话开关', () => {
  test('三个开关都在，勾选态来自 values', () => {
    const tree = ModelCard(
      props({ whisperImageEnabled: true, chatImageEnabled: false, chatAnimationEnabled: true }) as never,
    );
    const found = toggles(tree);
    assert.equal(found.length, 3, '应该有三个对话开关');
    assert.deepEqual(
      found.map((box) => box.props.checked),
      [true, false, true],
    );
  });

  test('每个开关回传自己的配置字段名', () => {
    const seen: Array<[string, boolean]> = [];
    const tree = ModelCard(
      props(allOff, { onFlagChange: (key: string, value: boolean) => seen.push([key, value]) }) as never,
    );
    for (const box of toggles(tree)) {
      (box.props.onChange as (e: { target: { checked: boolean } }) => void)({ target: { checked: true } });
    }
    assert.deepEqual(
      seen.map(([key]) => key),
      ['whisperImageEnabled', 'chatImageEnabled', 'chatAnimationEnabled'],
    );
    assert.ok(
      seen.every(([, value]) => value === true),
      '回传的必须是布尔值，不是事件对象',
    );
  });

  test('忙时开关与选择器全部禁用', () => {
    const tree = ModelCard(props(allOff, { busy: true }) as never);
    for (const box of toggles(tree)) assert.equal(box.props.disabled, true);
    // 选择器本身是组件，h 不会展开它：按组件引用找那两个格子。
    const pickers = flatten(tree).filter((node) => (node.tag as unknown) === Picker);
    assert.equal(pickers.length, 2, '两个模型格子各有一个选择器');
    for (const picker of pickers) assert.equal(picker.props.disabled, true);
  });

  test('周期输入：碎碎念 / 梦话各一个，min=1，初值与回传正确', () => {
    const seen: Array<[string, number]> = [];
    const tree = ModelCard(
      props(allOff, {
        onWhisperPeriodChange: (v: number) => seen.push(['whisper', v]),
        onSleepTalkPeriodChange: (v: number) => seen.push(['sleep', v]),
      }) as never,
    );
    const inputs = numbers(tree);
    assert.equal(inputs.length, 4, '对话历史 / 配图上限 / 碎碎念周期 / 梦话周期');
    assert.deepEqual(
      inputs.map((node) => node.props.defaultValue),
      ['6', '10', '300', '60'],
    );
    assert.equal(inputs[2].props.min, '1');
    assert.equal(inputs[3].props.min, '1');

    const commit = (node: Node, raw: string): void => {
      (node.props.onBlur as (e: { target: { value: string } }) => void)({ target: { value: raw } });
    };
    commit(inputs[2], '600');
    commit(inputs[3], '120');
    assert.deepEqual(seen, [
      ['whisper', 600],
      ['sleep', 120],
    ]);
  });
});
