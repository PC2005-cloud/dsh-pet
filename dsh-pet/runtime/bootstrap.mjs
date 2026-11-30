/**
 * 打包应用的主进程入口：按 DSH_PET_DPI_PROBE 在探测子进程与正式应用之间分叉。
 * 只进打包产物（electron-builder 收 runtime/**）；npm 包的 files 白名单只发 runtime/electron-helper。
 * 不变量：探测臂绝不加载 lib/app.js；helper 用 require / __filename，须经 createRequire 加载；
 * 应用臂保持顶层动态 import，静态 import 会在分叉前求值 lib/app.js。
 * DSH_PET_DPI_PROBE 的取值必须与 electron-helper/main.js 的判断、main/dpi.js 的注入值逐字一致。
 * @module dsh-pet/runtime/bootstrap
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const isProbe = process.env.DSH_PET_DPI_PROBE === '1';

try {
  if (isProbe) {
    require('./electron-helper/main.js');
  } else {
    await import('../lib/app.js');
  }
} catch (error) {
  // 打包应用没有控制台：这里不写出来，用户那边只剩「双击没反应」，连哪条臂失败都看不出来。
  process.stderr.write(
    `[dsh-pet] 打包入口加载失败（${isProbe ? '探测臂' : '应用臂'}）：` +
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
}
