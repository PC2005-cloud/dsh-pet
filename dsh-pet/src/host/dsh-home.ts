/**
 * DSH 主目录与插件数据根（默认目录与独立模式本地目录）只在这里定义一次。
 * 不读盘、不建目录；解析出的目录是否可用由调用方决定。
 */
import { join } from 'node:path';

/** 插件在 DSH 主目录下的固定子目录名。 */
const PET_DATA_DIR_NAME = 'dsh-pet';

/** 独立模式本地数据目录名（位于程序根下）。 */
const LOCAL_DATA_DIR_NAME = 'data';

/**
 * $DSH_HOME（默认 ~/.dsh）；测试与独立模式共用这一处推导。
 * @returns DSH 主目录；未设 DSH_HOME 时回落到用户主目录下的 .dsh。
 */
export function dshHomeDir(): string {
  const userProfile = process.env.USERPROFILE || process.env.HOME || '';
  return process.env.DSH_HOME || join(userProfile, '.dsh');
}

/**
 * 独立模式的本地数据目录：程序根下的 data/。
 * @param programRoot - 程序根；控制台模式是包根，打包应用是 exe 所在目录。
 * @returns `<programRoot>/data`。
 */
export function localDataDir(programRoot: string): string {
  return join(programRoot, LOCAL_DATA_DIR_NAME);
}

/**
 * 插件用户数据根：配置、宠物素材、日志、AI 设置与运行状态的共同父目录。
 * @param home - DSH 主目录；显式传入以便测试注入，本函数不读环境变量。
 * @param localDir - 已解析的本地数据目录；给了就用它，否则回落到默认目录。
 * @returns `<home>/dsh-pet`，或 `localDir`。
 */
export function petDataDir(home: string, localDir?: string): string {
  return localDir ?? join(home, PET_DATA_DIR_NAME);
}
