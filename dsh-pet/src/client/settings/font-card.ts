/**
 * 外观与字体卡（全局默认）：字体种类、字号、是否跟随宠物说话。
 * 字体种类作用于现在用软糖体的全部文字；字号只作用于气泡与悬浮提示，对话窗与得分弹窗不变。
 * 与其余全局默认同语义：只改本地状态，随「保存」整包写入。
 * @module dsh-pet/src/client/settings/font-card
 */
import type { FunctionComponent } from 'react';
import type { FontConfig, FontFamilyId } from '../../shared/types.ts';
import { FONT_PRESETS, FONT_SIZE_MAX, FONT_SIZE_MIN } from '../../shared/fonts.ts';
import { NOTE_SCALE_DEFAULT, NOTE_SCALE_PRESETS } from '../../shared/note/styles.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit, numberInputProps } from './ui.ts';
import { makeSelect } from './panel/select.ts';

/** 档位 → 文案键后缀（与语言文件里的 notePanelScale.* 对应）。 */
function presetLabelKey(scale: number): string {
  if (scale < NOTE_SCALE_DEFAULT) return 'compact';
  if (scale > NOTE_SCALE_DEFAULT) return 'loose';
  return 'standard';
}

/**
 * 取与给定量最接近的档位。
 *
 * 配置是开放数值（用户可能手写 0.95），下拉框只有三档；不就近取会显示不出当前值。
 *
 * @param scale - 配置里的倍率。
 * @returns 最接近的预设值。
 */
function nearestNoteScalePreset(scale: number): number {
  if (!Number.isFinite(scale)) return NOTE_SCALE_DEFAULT;
  let best = NOTE_SCALE_PRESETS[0] as number;
  for (const preset of NOTE_SCALE_PRESETS) {
    if (Math.abs(preset - scale) < Math.abs(best - scale)) best = preset;
  }
  return best;
}

/** 字体卡的输入。 */
export interface FontCardProps {
  /** 保存中或配置未就绪时禁用全部控件。 */
  busy: boolean;
  /** 当前字体配置。 */
  font: FontConfig;
  /** 改字体配置的若干字段。 */
  onChange: (patch: Partial<FontConfig>) => void;
  /** 内置默认字体；读不到时「恢复默认」按钮禁用。 */
  defaults: FontConfig | null;
  /** 恢复默认：外壳先弹确认，确认后填表并立即保存。 */
  onReset: (next: FontConfig) => void;
  /** 笔记面板的整体缩放倍率（配置项，缺省 1）。 */
  notePanelScale: number;
  /** 改笔记面板缩放倍率。 */
  onNotePanelScaleChange: (next: number) => void;
}

/**
 * 造外观与字体卡。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @returns 卡片组件。
 */
export function makeFontCard(rt: SettingsRuntime): FunctionComponent<FontCardProps> {
  const { h, t } = rt;
  const { cardHead, field, resetButton, toggleCell } = makeUiKit({ h, t });
  const Select = makeSelect(rt);

  return function FontCard(props: FontCardProps) {
    const { busy, font } = props;
    const defaults = props.defaults;
    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(
          t('fontTitle'),
          t('fontHint'),
          resetButton(
            () => {
              if (defaults !== null) props.onReset({ ...defaults });
            },
            busy || defaults === null,
          ),
        ),
        h('div', {
          className: 'dsh-pet-cfg__grid2',
          children: [
            field(
              t('fontFamilyLabel'),
              h(Select, {
                label: t('fontFamilyLabel'),
                value: font.family,
                options: FONT_PRESETS.map((preset) => ({ id: preset.id, label: t('font.' + preset.id) })),
                disabled: busy,
                onChange: (id: string) => props.onChange({ family: id as FontFamilyId }),
              }),
              t('fontFamilyHint'),
            ),
            field(
              t('fontSizeLabel'),
              h(
                'input',
                numberInputProps(font.size, (v) => props.onChange({ size: v }), {
                  step: '1',
                  min: String(FONT_SIZE_MIN),
                  max: String(FONT_SIZE_MAX),
                  disabled: busy,
                }),
              ),
              t('fontSizeHint'),
            ),
          ],
        }),
        h('div', {
          className: 'dsh-pet-cfg__grid2',
          children: [toggleCell('fontFollowToggle', font.followPet, busy, (v) => props.onChange({ followPet: v }))],
        }),
        // 笔记面板大小：三档预设，而不是宽高 px——面板里所有尺寸都锚在同一个根字号上，
        // 改倍率是整块等比放大；只改外框会变成「框变大了字还是那么小」。
        h('div', {
          className: 'dsh-pet-cfg__grid2',
          children: [
            field(
              t('notePanelScaleLabel'),
              h(Select, {
                label: t('notePanelScaleLabel'),
                // 配置里可能是任意数值（有人会直接写 0.95），档位选择只认最接近的那一档，
                // 避免下拉框显示不出当前值。
                value: String(nearestNoteScalePreset(props.notePanelScale)),
                options: NOTE_SCALE_PRESETS.map((preset) => ({
                  id: String(preset),
                  label: t('notePanelScale.' + presetLabelKey(preset)),
                })),
                disabled: busy,
                onChange: (id: string) => props.onNotePanelScaleChange(Number(id)),
              }),
              t('notePanelScaleHint'),
            ),
          ],
        }),
      ],
    });
  };
}
