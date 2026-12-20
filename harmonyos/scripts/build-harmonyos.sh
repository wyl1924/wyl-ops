#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
HM_DIR="${ROOT_DIR}/harmonyos"
INSTALL_ROOT="${WYL_INSTALL_ROOT:-$HOME/.wyl-ops}"
DEV_DIR="${INSTALL_ROOT}/dev-tools"

echo "1) 构建共享前端并同步至 harmonyos/entry/src/main/resources/rawfile/web ..."
(cd "${ROOT_DIR}" && npm run build)
rm -rf "${HM_DIR}/entry/src/main/resources/rawfile/web"
mkdir -p "${HM_DIR}/entry/src/main/resources/rawfile/web"
cp -R "${ROOT_DIR}/dist/." "${HM_DIR}/entry/src/main/resources/rawfile/web/"

for cand in "${DEVECO_APP:-}" "${INSTALL_ROOT}/应用程序/DevEco-Studio.app" "${INSTALL_ROOT}/DevEco-Studio.app" "/Applications/DevEco-Studio.app"; do
  if [[ -d "${cand}" ]]; then
    DEVECO_APP="${cand}"
    break
  fi
done

if [[ ! -d "${DEVECO_APP:-}" ]]; then
  echo "未找到 DevEco Studio。请将 DEVECO_APP 指向 DevEco-Studio.app。" >&2
  exit 1
fi

export DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-${DEV_DIR}/HarmonyOS-SDK}"
export OHPM_CACHE_DIR="${OHPM_CACHE_DIR:-${DEV_DIR}/ohpm-cache}"
export HVIGOR_USER_HOME="${HVIGOR_USER_HOME:-${DEV_DIR}/hvigor-cache}"
mkdir -p "${DEVECO_SDK_HOME}" "${OHPM_CACHE_DIR}" "${HVIGOR_USER_HOME}"

TOOLS_BIN="${DEVECO_APP}/Contents/tools"
export PATH="${TOOLS_BIN}/ohpm/bin:${TOOLS_BIN}/hvigor/bin:${TOOLS_BIN}/node/bin:${PATH}"

echo "2) 安装 HarmonyOS 依赖并构建 entry-default-unsigned.hap ..."
(cd "${HM_DIR}" && ohpm install && hvigorw assembleHap --mode module -p product=default --no-daemon)
echo "✅ HarmonyOS HAP 构建完成！产物目录：${HM_DIR}/entry/build/default/outputs/default/"
