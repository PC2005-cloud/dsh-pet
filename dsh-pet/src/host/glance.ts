/**
 * 「看屏幕」：主人主动让桌宠看一帧屏幕截图，并说一句回应。
 *
 * 本模块只放纯数据与纯函数（指令文案、动作名）；生成与写气泡在
 * ./plugin/chat-memory 的 publishGlance，HTTP 入口在 ./routes/glance。
 * 只有手动触发（右键菜单 / 悬停 S 键）。
 * @module dsh-pet/src/host/glance
 */

/** 每次看屏幕时桌宠表演的动作名（默认配置 animations.turn 池里的「东张西望」）。 */
export const GLANCE_ANIMATION = '东张西望';

/** 看屏幕生成结果。 */
export type GlanceGenerateResult =
  | { ok: true; text?: string }
  | { ok: false; reason: 'provider-missing' | 'generate-error' | 'unknown-pet'; message?: string };

/** 手动看屏幕的指令：主人明确让你看，必须回一句；不逐字念屏幕内容。 */
export const GLANCE_MANUAL_INSTRUCTION =
  '主人主动把自己的屏幕给你看，想听你说一句。看清画面里他在做什么，用你平时的口吻说一句很短的话（20 字以内）：可以吐槽、关心、好奇或提醒。' +
  '不要逐字念出屏幕上的文字或隐私内容，不要提“截图”，看不清的别编。哪怕画面很普通，也要自然地回一句。';
