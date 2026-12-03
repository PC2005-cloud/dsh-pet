#!/bin/sh
# Linux 绿色包的启动入口：先正常启动，沙箱起不来时改用 --no-sandbox 重试一次。
#
# 为什么需要它：Ubuntu 24.04 起默认限制非特权 user namespace，解包版 Electron 常在做沙箱
# 初始化时直接退出（"SUID sandbox helper binary ... is not configured correctly"）。在 DSH
# 宿主里这层重试由 src/host/helper/child.ts 负责，绿色包没有宿主兜底，顶进程崩了就没有第二次
# 机会，只能由这个脚本补上。
#
# 语义与宿主保持一致：只回退一次，--no-sandbox 必须排在应用参数之前。
set -u

here=$(cd "$(dirname "$0")" && pwd)

"$here/dsh-pet" "$@"
code=$?
if [ "$code" -ne 0 ] && [ "${DSH_PET_SANDBOX_RETRY:-}" != "1" ]; then
  echo "[dsh-pet] 启动失败（退出码 $code），改用 --no-sandbox 重试一次" >&2
  DSH_PET_SANDBOX_RETRY=1 exec "$here/dsh-pet" --no-sandbox "$@"
fi
exit "$code"
