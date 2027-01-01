/**
 * 「音效与语音」卡（src/client/settings/voice-card.ts）的契约测试。
 *
 * 钉住点击音效在卡片最前、开关/音量回调正确，以及恢复默认会把点击音效与原语音字段一起带回。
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
  clickSoundEnabled: true,
  clickSoundVolume: 0.5,
  clickSoundName: 'click-duck.wav',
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
    clickSoundEnabled: false,
    clickSoundVolume: 0.5,
    clickSoundName: 'click-duck.wav',
    clickSoundOptions: ['click-duck.wav'],
    voiceName: '',
    volume: 0.5,
    voices: [],
    whisperEnabled: false,
    todoEnabled: false,
    notifyEnabled: false,
    speechProvider: '',
    onToggle: () => {},
    onClickSoundToggle: () => {},
    onClickSoundVolumeChange: () => {},
    onClickSoundNameChange: () => {},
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

describe('VoiceCard —— 音效与语音', () => {
  test('按点击与播报分组：点击开关一行，音效与点击音量一行', () => {
    const tree = VoiceCard(props());
    const groups = flatten(tree).filter((node) => node.props.className === 'dsh-pet-cfg__globalGroup');
    assert.equal(groups.length, 2);
    assert.deepEqual(
      groups.map(
        (group) =>
          flatten(group).find((node) => node.props.className === 'dsh-pet-cfg__globalGroupTitle')?.props.children,
      ),
      ['clickSoundGroupClick', 'clickSoundGroupBroadcast'],
    );
    const clickRows = groups[0]?.props.children as Node[];
    assert.equal(clickRows[1]?.props.className, 'dsh-pet-cfg__globalItems', '点击开关独占一行');
    assert.equal(clickRows[2]?.props.className, 'dsh-pet-cfg__grid2', '音效与点击音量并排一行');
  });

  test('点击音效开关与音量在卡片最前，回调各自回传目标值', () => {
    const toggles: boolean[] = [];
    const volumes: number[] = [];
    const tree = VoiceCard(
      props({
        clickSoundEnabled: true,
        clickSoundVolume: 0.25,
        onClickSoundToggle: (value: boolean) => toggles.push(value),
        onClickSoundVolumeChange: (value: number) => volumes.push(value),
      }),
    );
    const inputs = flatten(tree).filter((node) => node.tag === 'input');
    assert.equal(inputs[0]?.props.type, 'checkbox', '第一项是点击音效开关');
    assert.equal(inputs[0]?.props.checked, true);
    assert.equal(inputs[1]?.props.type, 'number', '紧随其后是点击音效音量');
    assert.equal(inputs[1]?.props.defaultValue, '0.25');
    assert.equal(inputs[1]?.props.min, '0');
    assert.equal(inputs[1]?.props.max, '1');
    assert.equal(inputs[1]?.props.disabled, false);
    (inputs[0]?.props.onChange as (e: { target: { checked: boolean } }) => void)({ target: { checked: false } });
    const event = { target: { value: '0.2' } };
    (inputs[1]?.props.onBlur as (e: typeof event) => void)(event);
    assert.deepEqual(toggles, [false]);
    assert.deepEqual(volumes, [0.2]);
  });

  test('恢复默认把点击音效开关、音量与原语音字段一起回传', () => {
    const seen: unknown[] = [];
    const tree = VoiceCard(props({ onReset: (next: unknown) => seen.push(next) }));
    (resetButton(tree).props.onClick as () => void)();
    assert.deepEqual(seen, [DEFAULTS]);
  });

  test('音效下拉显示去扩展名文件名，选项值仍是真实文件名', () => {
    const seen: string[] = [];
    const tree = VoiceCard(
      props({
        clickSoundName: 'click-duck.wav',
        clickSoundOptions: ['click-duck.wav', 'meow.mp3'],
        onClickSoundNameChange: (value: string) => seen.push(value),
      }),
    );
    const picker = flatten(tree).find((node) => node.props.label === 'clickSoundSelectLabel');
    assert.ok(picker, '应渲染音效选择器');
    assert.deepEqual(picker.props.options, [
      { id: 'click-duck.wav', label: 'click-duck' },
      { id: 'meow.mp3', label: 'meow' },
    ]);
    assert.equal(picker.props.value, 'click-duck.wav');
    (picker.props.onChange as (value: string) => void)('meow.mp3');
    assert.deepEqual(seen, ['meow.mp3']);
  });

  test('没有默认值时禁用', () => {
    const tree = VoiceCard(props({ defaults: null }));
    assert.equal(resetButton(tree).props.disabled, true);
  });
});
