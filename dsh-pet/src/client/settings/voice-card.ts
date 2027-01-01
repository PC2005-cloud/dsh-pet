/**
 * 音效与语音卡：点击音效、四个播报开关、音色/播报音量与语音识别。
 *
 * 切换只改本地状态、随「保存」整包写入——即时写盘会重启桌面 Helper、重建全部桌面宠物窗口。
 * 音色选择器由外壳注入（与模型卡注入 picker 同构），卡片本身不硬编码任何音色 id。
 * @module dsh-pet/src/client/settings/voice-card
 */
import type { FunctionComponent } from 'react';
import { makeSelect } from './panel/select.ts';
import type { VoiceOption, VoicePickerProps } from './picker/voice-picker.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit, numberInputProps } from './ui.ts';
import { clickSoundDisplayName } from '../../shared/click-sound.ts';

export type { VoiceOption } from './picker/voice-picker.ts';

/** 音效与语音卡的默认值切片：只含本卡控件对应的十项。 */
export interface VoiceCardDefaults {
  /** 手动播报开关。 */
  readonly enabled: boolean;
  /** 点击音效开关。 */
  readonly clickSoundEnabled: boolean;
  /** 点击音效音量：0–1。 */
  readonly clickSoundVolume: number;
  /** 点击音效文件名。 */
  readonly clickSoundName: string;
  readonly voiceName: string;
  readonly volume: number;
  readonly whisperEnabled: boolean;
  readonly todoEnabled: boolean;
  readonly notifyEnabled: boolean;
  readonly speechProvider: string;
}

/** 音效与语音卡的输入。 */
export interface VoiceCardProps {
  /** 保存中或配置未就绪时禁用全部控件。 */
  readonly busy: boolean;
  /** 手动播报开关的当前值：手动触发的碎碎念与对话回复。 */
  readonly enabled: boolean;
  /** 点击音效开关。 */
  readonly clickSoundEnabled: boolean;
  /** 点击音效音量：0–1。 */
  readonly clickSoundVolume: number;
  /** 当前点击音效文件名。 */
  readonly clickSoundName: string;
  /** 可选音效文件名；`null` = 列表还没拉到或读取失败。 */
  readonly clickSoundOptions: readonly string[] | null;
  /** 当前音色 id。 */
  readonly voiceName: string;
  /** 播放音量系数：0–1 的小数，1 = 最大音量。 */
  readonly volume: number;
  /** 可选音色；为空时选择器只显示当前值（列表还没拉回来或拉取失败）。 */
  readonly voices: readonly VoiceOption[];
  /** 周期碎碎念要不要念出来。 */
  readonly whisperEnabled: boolean;
  /** 待办提醒要不要念出来。 */
  readonly todoEnabled: boolean;
  /** 工作状态播报要不要念出来。 */
  readonly notifyEnabled: boolean;
  /** 切换手动播报开关。 */
  readonly onToggle: (value: boolean) => void;
  /** 切换点击音效开关。 */
  readonly onClickSoundToggle: (value: boolean) => void;
  /** 调整点击音效音量。 */
  readonly onClickSoundVolumeChange: (volume: number) => void;
  /** 选择点击音效文件名。 */
  readonly onClickSoundNameChange: (fileName: string) => void;
  /** 选择音色。 */
  readonly onVoiceChange: (voiceName: string) => void;
  /** 调整播放音量。 */
  readonly onVolumeChange: (volume: number) => void;
  /** 切换周期碎碎念的播报。 */
  readonly onWhisperToggle: (value: boolean) => void;
  /** 切换待办提醒的播报。 */
  readonly onTodoToggle: (value: boolean) => void;
  /** 切换工作状态播报。 */
  readonly onNotifyToggle: (value: boolean) => void;
  /** 当前语音识别实现 id。 */
  readonly speechProvider: string;
  /** 可选识别实现；为空时下拉只显示当前值（列表还没拉回来或拉取失败）。 */
  readonly speechProviders: readonly { readonly id: string; readonly name: string }[];
  /** 选择语音识别实现。 */
  readonly onSpeechProviderChange: (providerId: string) => void;
  /** 内置默认值；读不到时「恢复默认」按钮禁用。 */
  readonly defaults: VoiceCardDefaults | null;
  /** 恢复默认：外壳先弹确认，确认后填表并立即保存。 */
  readonly onReset: (next: VoiceCardDefaults) => void;
}

/**
 * 造音效与语音卡。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @param picker - 音色选择器组件；与模型卡一样由装配根造一次后注入，保证组件类型跨渲染稳定。
 * @returns 卡片组件。
 */
export function makeVoiceCard(
  rt: SettingsRuntime,
  picker: FunctionComponent<VoicePickerProps>,
): FunctionComponent<VoiceCardProps> {
  const { h, t } = rt;
  const { cardHead, field, resetButton, toggleCell } = makeUiKit({ h, t });
  // 识别下拉单层、无副标题，直接复用通用下拉；与音色选择器分开造，两者布局不同
  const Select = makeSelect(rt);
  const SoundSelect = makeSelect(rt);

  return function VoiceCard(props: VoiceCardProps) {
    const soundFiles = props.clickSoundOptions ?? [];
    const soundNames = soundFiles.includes(props.clickSoundName) ? soundFiles : [...soundFiles, props.clickSoundName];
    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(
          t('voiceTitle'),
          t('voiceHint'),
          resetButton(
            () => {
              if (props.defaults !== null) props.onReset({ ...props.defaults });
            },
            props.busy || props.defaults === null,
          ),
        ),
        // 沿用全局开关卡的小分类样式：点击开关独占一行，音效与音量并排一行。
        h('div', {
          key: 'click',
          className: 'dsh-pet-cfg__globalGroup',
          role: 'group',
          'aria-label': t('clickSoundGroupClick'),
          children: [
            h('div', {
              key: 'title',
              className: 'dsh-pet-cfg__globalGroupTitle',
              children: t('clickSoundGroupClick'),
            }),
            h('div', {
              key: 'toggle',
              className: 'dsh-pet-cfg__globalItems',
              children: [toggleCell('clickSoundToggle', props.clickSoundEnabled, props.busy, props.onClickSoundToggle)],
            }),
            h('div', {
              key: 'fields',
              className: 'dsh-pet-cfg__grid2',
              children: [
                field(
                  t('clickSoundSelectLabel'),
                  h(SoundSelect, {
                    label: t('clickSoundSelectLabel'),
                    value: props.clickSoundName,
                    options: soundNames.map((name) => ({ id: name, label: clickSoundDisplayName(name) })),
                    disabled: props.busy,
                    onChange: props.onClickSoundNameChange,
                  }),
                  t('clickSoundSelectHint'),
                ),
                field(
                  t('clickSoundVolumeLabel'),
                  h(
                    'input',
                    numberInputProps(props.clickSoundVolume, props.onClickSoundVolumeChange, {
                      step: '0.05',
                      min: '0',
                      max: '1',
                      disabled: props.busy,
                    }),
                  ),
                  t('clickSoundVolumeHint'),
                ),
              ],
            }),
          ],
        }),
        h('div', {
          key: 'broadcast',
          className: 'dsh-pet-cfg__globalGroup',
          role: 'group',
          'aria-label': t('clickSoundGroupBroadcast'),
          children: [
            h('div', {
              key: 'title',
              className: 'dsh-pet-cfg__globalGroupTitle',
              children: t('clickSoundGroupBroadcast'),
            }),
            // 四类语音各一个开关，必须相邻，读得出是「同一类」；下方是音色与播报音量。
            h('div', {
              key: 'toggles',
              className: 'dsh-pet-cfg__grid4',
              children: [
                toggleCell('voiceEnabled', props.enabled, props.busy, props.onToggle),
                toggleCell('voiceWhisperEnabled', props.whisperEnabled, props.busy, props.onWhisperToggle),
                toggleCell('voiceTodoEnabled', props.todoEnabled, props.busy, props.onTodoToggle),
                toggleCell('voiceNotifyEnabled', props.notifyEnabled, props.busy, props.onNotifyToggle),
              ],
            }),
            h('div', {
              key: 'fields',
              className: 'dsh-pet-cfg__grid2',
              children: [
                field(
                  t('voiceNameLabel'),
                  h(picker, {
                    label: t('voiceNameLabel'),
                    value: props.voiceName,
                    options: props.voices,
                    disabled: props.busy,
                    onChange: props.onVoiceChange,
                  }),
                  t('voiceNameHint'),
                ),
                field(
                  t('voiceVolumeLabel'),
                  h(
                    'input',
                    numberInputProps(props.volume, props.onVolumeChange, {
                      step: '0.05',
                      min: '0',
                      max: '1',
                      disabled: props.busy,
                    }),
                  ),
                  t('voiceVolumeHint'),
                ),
              ],
            }),
          ],
        }),
        // 识别实现：一层选择，与上面的播报设置分开一行——它决定「谁来听」，不是「说不说」
        h('div', {
          className: 'dsh-pet-cfg__grid2',
          children: [
            field(
              t('speechProviderLabel'),
              h(Select, {
                label: t('speechProviderLabel'),
                value: props.speechProvider,
                options: props.speechProviders.map((item) => ({ id: item.id, label: item.name })),
                disabled: props.busy,
                onChange: props.onSpeechProviderChange,
              }),
              t('speechProviderHint'),
            ),
          ],
        }),
      ],
    });
  };
}
