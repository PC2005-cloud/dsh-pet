/**
 * 插件数据位置的开关：本地标记的读写与本次启动的数据根解析。
 *
 * 独立模式的两个入口启动时按标记算出数据根写进 DSH_PET_DATA_DIR，宿主据此装配路径；
 * DSH 内的插件不设这两个变量，所以始终用默认目录——否则数据会被搬进 node_modules，重装即丢。
 * 标记存在即启用，因此没有「先读配置才知道去哪」的循环依赖。
 * @module dsh-pet/src/host/pet-data-location
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { petDataDir } from './dsh-home.ts';

/** 启用本地数据目录的标记名；存在即启用。 */
const LOCAL_MARKER_NAME = '.enabled';

/** 启动期数据根覆盖：独立模式入口写入，宿主只读。 */
export const DATA_DIR_ENV = 'DSH_PET_DATA_DIR';

/** 本地候选目录：独立模式入口写入，托盘据此显示开关并定位标记。 */
export const LOCAL_DATA_DIR_ENV = 'DSH_PET_LOCAL_DATA_DIR';

/**
 * 标记文件路径。
 * @param localDir - 程序根下的本地数据目录。
 * @returns `<localDir>/.enabled`。
 */
export function localMarkerPath(localDir: string): string {
  return join(localDir, LOCAL_MARKER_NAME);
}

/**
 * 本地数据目录此刻是否启用。
 * @param localDir - 程序根下的本地数据目录。
 * @returns 标记存在时为 true。
 */
export function isLocalDataEnabled(localDir: string): boolean {
  return existsSync(localMarkerPath(localDir));
}

/**
 * 切换本地数据目录。
 *
 * 只增删标记，不移动也不删除已有数据：关掉后本地目录里那份配置原样保留，重新开启继续使用。
 * @param localDir - 程序根下的本地数据目录。
 * @param enabled - true 建标记并确保目录存在；false 删除标记。
 * @throws 开启时目录不可写，或关闭时删除失败。
 */
export function setLocalDataEnabled(localDir: string, enabled: boolean): void {
  const marker = localMarkerPath(localDir);
  if (!enabled) {
    try {
      rmSync(marker, { force: true });
    } catch (error) {
      throw new Error(`无法关闭本地数据目录：${marker} 删除失败`, { cause: error });
    }
    return;
  }
  try {
    mkdirSync(localDir, { recursive: true });
    writeFileSync(marker, '', 'utf8');
  } catch (error) {
    throw new Error(`数据目录不可用：${localDir} 不可写（是否安装在需要管理员权限的目录？）`, { cause: error });
  }
}

/**
 * 按标记解析本次启动的数据根。
 * @param home - DSH 主目录。
 * @param localDir - 程序根下的本地候选目录。
 * @returns 标记存在时为 `localDir`，否则为 `<home>/dsh-pet`。
 */
export function resolveStartupDataDir(home: string, localDir: string): string {
  return isLocalDataEnabled(localDir) ? localDir : petDataDir(home);
}

/**
 * 当前生效的插件数据根。
 *
 * 独立模式入口启动时把解析结果写进 {@link DATA_DIR_ENV}；没有参数通道可用的模块（宿主装配、
 * 独立模式的设置与运行状态）经这里取值，保证「配置读哪个目录」与「日志写哪个目录」不会分叉。
 * @param home - DSH 主目录；未被覆盖时用它推默认目录。
 * @returns 覆盖值，或 `<home>/dsh-pet`。
 */
export function currentPetDataDir(home: string): string {
  return process.env[DATA_DIR_ENV] || petDataDir(home);
}
