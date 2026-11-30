/**
 * 宿主形态判定：这一进程是不是 DSH 桌面应用（Electron 宿主）。
 * 桌面应用以 `ELECTRON_RUN_AS_NODE` 跑成纯 Node，但 `process.versions.electron` 仍在；`dsh web` 与独立模式没有该字段。
 * @module dsh-pet/src/host/host-shape
 */

/**
 * 宿主是不是 DSH 桌面应用。
 *
 * @returns 桌面宿主为 true；`dsh web` 与独立模式为 false。
 */
export function isDesktopHost(): boolean {
  return Boolean(process.versions.electron);
}
