#!/usr/bin/env bash
set -euo pipefail

# Set up optional local directories for the mobile toolchains.
INSTALL_ROOT="${WYL_INSTALL_ROOT:-$HOME/.wyl-ops}"
APPS_DIR="${INSTALL_ROOT}/应用程序"
DEV_DIR="${INSTALL_ROOT}/dev-tools"

mkdir -p "${APPS_DIR}" \
  "${DEV_DIR}/Xcode-DerivedData" \
  "${DEV_DIR}/Xcode-Archives" \
  "${DEV_DIR}/SwiftPM-Cache" \
  "${DEV_DIR}/HarmonyOS-SDK" \
  "${DEV_DIR}/ohpm-cache" \
  "${DEV_DIR}/hvigor-cache"

echo "=== WYL Ops 移动端开发环境目录已准备（均位于 ${INSTALL_ROOT}）==="
echo "  应用目录：        ${APPS_DIR}"
echo "  Xcode DerivedData：${DEV_DIR}/Xcode-DerivedData"
echo "  HarmonyOS SDK：   ${DEV_DIR}/HarmonyOS-SDK"
echo "  OHPM/Hvigor 缓存：${DEV_DIR}/ohpm-cache"
echo ""

# 1. Detect Xcode under the configured installation root or /Applications
XCODE_APP=""
for cand in "${APPS_DIR}/Xcode.app" "${INSTALL_ROOT}/Xcode.app" "/Applications/Xcode.app"; do
  if [[ -d "${cand}/Contents/Developer" ]]; then
    XCODE_APP="${cand}"
    break
  fi
done

if [[ -n "${XCODE_APP}" ]]; then
  echo "✅ 已检测到 Xcode: ${XCODE_APP}"
  echo "   export DEVELOPER_DIR=\"$XCODE_APP/Contents/Developer\""
else
  echo "⏳ 未检测到 Xcode.app。"
  echo "   建议：下载 Xcode.xip 后直接解压至 ${APPS_DIR}/Xcode.app（或从 App Store 安装后移至 ${APPS_DIR}/Xcode.app），然后执行："
  echo "   export DEVELOPER_DIR=\"${APPS_DIR}/Xcode.app/Contents/Developer\""
fi

echo ""

# 2. Detect DevEco Studio under the configured installation root or /Applications
DEVECO_APP=""
for cand in "${APPS_DIR}/DevEco-Studio.app" "${INSTALL_ROOT}/DevEco-Studio.app" "/Applications/DevEco-Studio.app"; do
  if [[ -d "${cand}" ]]; then
    DEVECO_APP="${cand}"
    break
  fi
done

if [[ -n "${DEVECO_APP}" ]]; then
  echo "✅ 已检测到 DevEco Studio: ${DEVECO_APP}"
else
  echo "⏳ 未检测到 DevEco-Studio.app。"
  echo "   建议：从华为开发者联盟下载 macOS ARM64 版 DevEco Studio，将 DevEco-Studio.app 拖入 ${APPS_DIR}/，"
  echo "   并在首次启动向导中将 HarmonyOS SDK 路径设置为：${DEV_DIR}/HarmonyOS-SDK"
fi

echo ""
echo "=== 推荐加入 ~/.zshrc 的环境变量==="
cat <<EOF
export WYL_INSTALL_ROOT="${INSTALL_ROOT}"
export DEVECO_SDK_HOME="${DEV_DIR}/HarmonyOS-SDK"
export OHPM_CACHE_DIR="${DEV_DIR}/ohpm-cache"
export HVIGOR_USER_HOME="${DEV_DIR}/hvigor-cache"
EOF
