/**
 * DSH 主目录与插件数据根：两者只在这里定义一次，别处不再拼 'dsh-pet'。
 * 不读盘、不建目录；解析出的目录是否可用由调用方决定。
 */
import { join } from 'node:path';

/** 插件在 DSH 主目录下的固定子目录名。 */
const PET_DATA_DIR_NAME = 'dsh-pet';

/**
 * $DSH_HOME（默认 ~/.dsh）；测试与独立模式共用这一处推导。
 * @returns DSH 主目录；未设 DSH_HOME 时回落到用户主目录下的 .dsh。
 */
export function dshHomeDir(): string {
  const userProfile = process.env.USERPROFILE || process.env.HOME || '';
  return process.env.DSH_HOME || join(userProfile, '.dsh');
}

/**
 * 插件用户数据根：配置、宠物素材、日志、AI 设置与运行状态的共同父目录。
 * @param home - DSH 主目录；显式传入以便测试注入，本函数不读环境变量。
 * @returns `<home>/dsh-pet`。
 */
export function petDataDir(home: string): string {
  return join(home, PET_DATA_DIR_NAME);
}
