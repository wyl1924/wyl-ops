#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${WYL_INSTALL_ROOT:-}" && -d "$root/../dev-tools" ]]; then
  WYL_INSTALL_ROOT="$(cd "$root/.." && pwd)"
fi
export WYL_INSTALL_ROOT="${WYL_INSTALL_ROOT:-$HOME/.wyl-ops}"
apps="$WYL_INSTALL_ROOT/应用程序"
archive="${1:-}"
export DEVECO_APP="${DEVECO_APP:-$apps/DevEco-Studio.app}"

# Use a private staging directory and never overwrite an existing application.
install_studio() (
  local work source
  mkdir -p "$(dirname "$DEVECO_APP")"
  work="$(mktemp -d "$(dirname "$DEVECO_APP")/.deveco.XXXXXXXX")"
  trap 'rm -rf "$work"' EXIT
  mkdir "$work/files"
  case "$archive" in
    *.dmg)
      hdiutil attach "$archive" -nobrowse -readonly -mountpoint "$work/files"
      trap 'hdiutil detach "$work/files" -quiet && rm -rf "$work"' EXIT
      ;;
    *.zip) ditto -xk "$archive" "$work/files" ;;
    *) echo "仅支持 .dmg 或 .zip 安装包。" >&2; exit 1 ;;
  esac
  source="$(find "$work/files" -maxdepth 3 -type d -name DevEco-Studio.app -prune -print)"
  if [[ -z "$source" || ! -d "$source/Contents/tools" ]]; then
    echo "安装包中未找到完整的 DevEco-Studio.app。" >&2
    exit 1
  fi
  if [[ "$archive" == *.dmg ]]; then
    ditto "$source" "$work/DevEco-Studio.app"
    source="$work/DevEco-Studio.app"
  fi
  mv -n "$source" "$DEVECO_APP"
)

if [[ ! -e "$DEVECO_APP" && ! -L "$DEVECO_APP" ]]; then
  if [[ -n "$archive" && -f "$archive" ]]; then
    install_studio
  elif [[ -z "$archive" && -d /Applications/DevEco-Studio.app ]]; then
    export DEVECO_APP=/Applications/DevEco-Studio.app
  else
    echo "请从 https://developer.huawei.com/consumer/cn/deveco-studio/ 下载 macOS 安装包。" >&2
    echo '用法  bash scripts/install-deveco-from-archive.sh "/path/to/DevEco-Studio.dmg"' >&2
    exit 1
  fi
fi
if [[ ! -d "$DEVECO_APP/Contents/tools" ]]; then
  echo "已有路径缺少 DevEco Studio 工具，请检查 $DEVECO_APP 或指定其他 DEVECO_APP。" >&2
  exit 1
fi
exec bash "$root/harmonyos/scripts/build-harmonyos.sh"
