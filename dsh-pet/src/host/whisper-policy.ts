/**
 * 自动碎碎念的调度结论：把「宠物自身开关」与「独立模式 AI 是否就绪」合成是否启用，周期只取宠物配置；
 * 另有「页面没人看时该不该停口」的纯判定，碎碎念与梦话共用。
 * 不负责计时与生成；周期唯一来源是宿主侧的 `eventsRefreshSec.whisper`。
 * @module dsh-pet/src/host/whisper-policy
 */

export interface StandaloneWhisperPolicy {
  /** 独立模式服务是否已就绪（配置齐全且未暂停）。 */
  isReady(): boolean;
}

/**
 * 自动碎碎念的调度结论：是否启用 + 实际周期。
 *
 * 独立模式另需 AI 就绪；DSH 宿主模式下只看宠物配置自身的开关与周期。
 */
export function automaticWhisperSchedule(
  policy: StandaloneWhisperPolicy | undefined,
  petEnabled: boolean,
  configuredPeriodSec: number,
): { enabled: boolean; periodSec: number } {
  if (!policy) return { enabled: petEnabled, periodSec: configuredPeriodSec };
  return { enabled: petEnabled && policy.isReady(), periodSec: configuredPeriodSec };
}

/**
 * 页面不可见时该不该跳过这只宠物。
 *
 * 只管 `display=web`：桌宠自己的桌面小窗不承载在这个页面里，DSH 页面看不见时它照样可见，
 * 所以 `desktop` / `both` 一律放行。与「启用与否」分开，因为它不读配置、不碰时钟，只是判断。
 *
 * @param petDisplay - 成品配置里的 `display`（`web` / `desktop` / `both` / `none`）。
 * @param pageVisible - 本拍读到的页面可见性。
 * @returns 该跳过这一拍时为 true。
 */
export function shouldSkipForHiddenPage(petDisplay: string, pageVisible: boolean): boolean {
  return petDisplay === 'web' && !pageVisible;
}
