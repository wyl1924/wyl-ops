#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
IOS_DIR="${ROOT_DIR}/ios"
INSTALL_ROOT="${WYL_INSTALL_ROOT:-$HOME/.wyl-ops}"
DEV_DIR="${INSTALL_ROOT}/dev-tools"

echo "1) 构建共享前端并同步至 ios/WylOpsApp/Resources/web ..."
(cd "${ROOT_DIR}" && npm run build)
rm -rf "${IOS_DIR}/WylOpsApp/Resources/web"
mkdir -p "${IOS_DIR}/WylOpsApp/Resources/web"
cp -R "${ROOT_DIR}/dist/." "${IOS_DIR}/WylOpsApp/Resources/web/"

echo "2) 运行 iOS Swift 核心包原生测试 (WylOpsCoreSelfTest) ..."
(cd "${IOS_DIR}/WylOpsCore" && swift run WylOpsCoreSelfTest)

XCODE_DEV=""
for cand in "${DEVELOPER_DIR:-}" "${INSTALL_ROOT}/应用程序/Xcode.app/Contents/Developer" "${INSTALL_ROOT}/Xcode.app/Contents/Developer" "/Applications/Xcode.app/Contents/Developer"; do
  if [[ -d "${cand}/Platforms/iPhoneSimulator.platform" ]]; then
    XCODE_DEV="${cand}"
    break
  fi
done

if [[ -z "${XCODE_DEV}" ]]; then
  echo "未找到完整 Xcode。请将 DEVELOPER_DIR 指向 Xcode.app/Contents/Developer。" >&2
  exit 1
fi

export DEVELOPER_DIR="${XCODE_DEV}"
export PATH="${DEV_DIR}/bin:${PATH}"
mkdir -p "${DEV_DIR}/Xcode-DerivedData"

if command -v xcodegen >/dev/null 2>&1; then
  echo "3) 使用 xcodegen 生成 ios/WylOps.xcodeproj ..."
  (cd "${IOS_DIR}" && xcodegen generate)
fi

if [[ -d "${IOS_DIR}/WylOps.xcodeproj" ]]; then
  echo "4) 编译 iOS 模拟器调试包（DerivedData 置于 ${DEV_DIR}/Xcode-DerivedData）..."
  xcodebuild \
    -project "${IOS_DIR}/WylOps.xcodeproj" \
    -scheme WylOps \
    -sdk iphonesimulator \
    -configuration Debug \
    -derivedDataPath "${DEV_DIR}/Xcode-DerivedData" \
    CODE_SIGNING_ALLOWED=NO \
    build
  echo "✅ iOS 模拟器构建完成！"
else
  echo "ℹ️  请先在 Xcode 中打开 ${IOS_DIR}（或安装 xcodegen 后自动生成 WylOps.xcodeproj）完成最终构建。"
fi
