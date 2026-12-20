#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${WYL_INSTALL_ROOT:-}" && -d "$root/../dev-tools" ]]; then
  WYL_INSTALL_ROOT="$(cd "$root/.." && pwd)"
fi
export WYL_INSTALL_ROOT="${WYL_INSTALL_ROOT:-$HOME/.wyl-ops}"
apps="$WYL_INSTALL_ROOT/应用程序"
tools="$WYL_INSTALL_ROOT/dev-tools"
export TMPDIR="$tools/tmp"
mkdir -p "$apps" "$TMPDIR"

build_if_available() {
  local dev
  for dev in "${DEVELOPER_DIR:-}" "$apps"/Xcode*.app/Contents/Developer \
    "$WYL_INSTALL_ROOT/Xcode.app/Contents/Developer" /Applications/Xcode*.app/Contents/Developer; do
    [[ "$dev" == *.app ]] && dev="$dev/Contents/Developer"
    if [[ -n "$dev" && -d "$dev/Platforms/iPhoneSimulator.platform" ]]; then
      export DEVELOPER_DIR="$dev"
      exec bash "$root/ios/scripts/build-ios.sh"
    fi
  done
}

build_if_available
export PATH="$tools/bin:$PATH"
if ! command -v xcodes >/dev/null; then
  echo "请先安装 xcodes，或将 DEVELOPER_DIR 指向已安装的 Xcode.app/Contents/Developer。" >&2
  exit 1
fi

echo "将 Xcode 安装到 $apps。如需登录，请按 xcodes 提示操作。"
xcodes install --latest --directory "$apps" --no-superuser
build_if_available
echo "未找到 iOS 模拟器平台。请打开 Xcode 完成首次设置后重试。" >&2
exit 1
