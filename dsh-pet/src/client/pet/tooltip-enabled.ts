/**
 * 悬浮名字提示的开关：main 条目的 `nameTooltipEnabled`，由容器读到配置后注入一次。
 *
 * 与 click-sound.ts 同形态：模块级单值，卡片悬浮时只读，避免把全局配置穿进每张卡的 props。
 * 缺省 true：配置缺键（旧用户）时行为与加入本开关前一致。
 * @module dsh-pet/src/client/pet/tooltip-enabled
 */

/** 当前是否显示名字提示。 */
let enabled = true;

/**
 * 注入开关。
 *
 * @param value - 成品配置的 `main.nameTooltipEnabled`；缺键时传 `true`。
 */
export function setNameTooltipEnabled(value: boolean): void {
  enabled = value;
}

/**
 * 读取当前开关。
 *
 * @returns 是否显示悬浮名字提示。
 */
export function isNameTooltipEnabled(): boolean {
  return enabled;
}
