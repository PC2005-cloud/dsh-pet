/**
 * 「看屏幕」：把一帧屏幕截图交给模型，让它按人设说一句。
 *
 * 本模块只放纯数据与纯函数（触发类型、指令文案、[SKIP] 判定）；生成与写气泡在
 * ./plugin/chat-memory 的 publishGlance，HTTP 入口在 ./routes/glance。
 * 自动偷瞄（auto）允许模型回 [SKIP] 保持安静；主人手动点「看屏幕」（manual）必须说一句。
 * @module dsh-pet/src/host/glance
 */

/** 看屏幕的触发来源：auto = 定时偷瞄，manual = 主人点右键菜单「看屏幕」。 */
export type GlanceTrigger = 'auto' | 'manual';

/** 每次看屏幕时桌宠表演的动作名（默认配置 animations.turn 池里的「东张西望」）。 */
export const GLANCE_ANIMATION = '东张西望';

/** 看屏幕生成结果：skipped 只在 auto 且模型回 [SKIP] 时出现。 */
export type GlanceGenerateResult =
  | { ok: true; text?: string; skipped?: true }
  | { ok: false; reason: 'provider-missing' | 'generate-error' | 'unknown-pet'; message?: string };

/** 自动偷瞄的指令：允许沉默，明确不逐字念屏幕、不提“屏幕/截图”，避免幻觉。 */
export const GLANCE_AUTO_INSTRUCTION =
  '你刚刚偷偷瞄了一眼主人的屏幕。只看画面里确实能看清的内容，用你平时的口吻说一句很短的话（20 字以内）：可以吐槽、关心、好奇或提醒。' +
  '不要逐字念出屏幕上的文字或隐私内容，不要提“屏幕”“截图”“偷看”。' +
  '如果画面空白、只是静态壁纸、看不出在做什么，或者没什么值得开口的，就只回复 [SKIP]，不要写别的。';

/** 手动看屏幕的指令：主人明确让你看，必须回一句；同样不逐字念屏幕内容。 */
export const GLANCE_MANUAL_INSTRUCTION =
  '主人主动把自己的屏幕给你看，想听你说一句。看清画面里他在做什么，用你平时的口吻说一句很短的话（20 字以内）：可以吐槽、关心、好奇或提醒。' +
  '不要逐字念出屏幕上的文字或隐私内容，不要提“截图”，看不清的别编。哪怕画面很普通，也要自然地回一句。';

/**
 * 判断模型是否用约定的沉默标记回复。
 *
 * 只认「整句只有 [SKIP] 或 [跳过]」的形式（可有首尾空白）；夹在正文里的不算，
 * 避免把正常回复里碰巧出现的字样误判成沉默。
 */
export function isSkipSignal(text: string): boolean {
  return /^\s*\[(?:SKIP|跳过)\]\s*$/i.test(text);
}
