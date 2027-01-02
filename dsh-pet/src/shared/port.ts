/**
 * 本机 HTTP 端口的合法范围：CLI 参数、配置校验与设置页共用同一份边界。
 * @module dsh-pet/src/shared/port
 */
/** 端口下限；0 只用于测试里让系统分配，不作为用户可配置值。 */
export const PORT_MIN = 1;
/** 端口上限。 */
export const PORT_MAX = 65535;
/**
 * 是否为可显式配置的 TCP 端口。
 *
 * @param value - 待判定的值。
 * @returns `1..65535` 的整数时为 true。
 */
export function isValidPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= PORT_MIN && value <= PORT_MAX;
}
