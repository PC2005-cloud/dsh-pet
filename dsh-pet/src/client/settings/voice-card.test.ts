/**
 * 「语音播报」卡（src/client/settings/voice-card.ts）的契约测试。
 *
 * 只钉恢复默认：卡片字段名与配置字段名不同（enabled / volume / whisperEnabled…），
 * 映射写错会静默改到别的开关，所以单独断言一次。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { makeVoiceCard, type VoiceCardDefaults, type VoiceCardProps } from './voice-card.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;
/** 音色选择器替身：只把 props 原样挂出来。 */
const Picker = ((props: Record<string, unknown>) => ({ tag: 'select', props })) as never;
const VoiceCard = makeVoiceCard({ h, t: (key: string) => key } as never, Picker);

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  return [element, ...flatten(element.props?.children)];
}

/** 标题行右侧动作组里的按钮。 */
function resetButton(tree: unknown): Node {
  const acts = flatten(tree).find((node) => node.props?.className === 'dsh-pet-cfg__cardActs');
  assert.ok(acts, '标题行应有右侧动作组');
  const button = flatten(acts).find((node) => node.tag === 'button');
  assert.ok(button, '动作组里应有一个按钮');
  return button;
}

const DEFAULTS: VoiceCardDefaults = {
  enabled: true,
  voiceName: 'edge/zh-CN-XiaoxiaoNeural',
  volume: 1,
  whisperEnabled: true,
  todoEnabled: false,
  notifyEnabled: true,
  speechProvider: 'edge',
};

/** 一张卡的完整输入；未覆盖的字段给固定值。 */
function props(over: Partial<VoiceCardProps> = {}): VoiceCardProps {
  return {
    busy: false,
    enabled: false,
    voiceName: '',
    volume: 0.5,
    voices: [],
    whisperEnabled: false,
    todoEnabled: false,
    notifyEnabled: false,
    speechProvider: '',
    onToggle: () => {},
    onVoiceChange: () => {},
    onVolumeChange: () => {},
    onWhisperToggle: () => {},
    onTodoToggle: () => {},
    onNotifyToggle: () => {},
    speechProviders: [],
    onSpeechProviderChange: () => {},
    defaults: DEFAULTS,
    onReset: () => {},
    ...over,
  };
}

describe('VoiceCard —— 恢复默认', () => {
  test('点击回传七项默认值', () => {
    const seen: unknown[] = [];
    const tree = VoiceCard(props({ onReset: (next: unknown) => seen.push(next) }));
    (resetButton(tree).props.onClick as () => void)();
    assert.deepEqual(seen, [DEFAULTS]);
  });

  test('没有默认值时禁用', () => {
    const tree = VoiceCard(props({ defaults: null }));
    assert.equal(resetButton(tree).props.disabled, true);
  });
});
