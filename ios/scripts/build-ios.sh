#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
IOS_DIR="${ROOT_DIR}/ios"
INSTALL_ROOT="${WYL_INSTALL_ROOT:-$HOME/.wyl-ops}"
if [[ -z "${WYL_INSTALL_ROOT:-}" && -d "$ROOT_DIR/../dev-tools" ]]; then
  INSTALL_ROOT="$(cd "$ROOT_DIR/.." && pwd)"
fi
DEV_DIR="${INSTALL_ROOT}/dev-tools"
export TMPDIR="$DEV_DIR/tmp" npm_config_cache="$DEV_DIR/npm-cache"
mkdir -p "$TMPDIR" "$npm_config_cache" "$DEV_DIR/SwiftPM-Cache"


echo "1) 构建共享前端并同步至 ios/WylOpsApp/Resources/web ..."
(cd "${ROOT_DIR}" && npm run build)
rm -rf "${IOS_DIR}/WylOpsApp/Resources/web"
mkdir -p "${IOS_DIR}/WylOpsApp/Resources/web"
cp -R "${ROOT_DIR}/dist/." "${IOS_DIR}/WylOpsApp/Resources/web/"

echo "2) 运行 iOS Swift 核心包原生测试 (WylOpsCoreSelfTest) ..."
(cd "${IOS_DIR}/WylOpsCore" && swift run --cache-path "$DEV_DIR/SwiftPM-Cache" WylOpsCoreSelfTest)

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

# Build the checked-in project. Regeneration is optional and requires XcodeGen presets.
echo "3) 构建 iOS 模拟器调试版"
xcodebuild -project "$IOS_DIR/WylOps.xcodeproj" -scheme WylOps \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -configuration Debug -derivedDataPath "$DEV_DIR/Xcode-DerivedData" \
  -clonedSourcePackagesDirPath "$DEV_DIR/SwiftPM-Cache/SourcePackages" \
  build
app="$DEV_DIR/Xcode-DerivedData/Build/Products/Debug-iphonesimulator/WylOps.app"
test -s "$app/web/index.html"
echo "$app"
