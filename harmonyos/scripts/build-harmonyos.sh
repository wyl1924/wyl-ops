#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HM="$ROOT/harmonyos"
mode="${1:-release}"
case "$mode" in
  debug) label=simulator-debug ;;
  release) label=release ;;
  *) echo "Usage: $0 [release|debug]" >&2; exit 2 ;;
esac
if [[ -z "${WYL_INSTALL_ROOT:-}" && -d "$ROOT/../dev-tools" ]]; then
  WYL_INSTALL_ROOT="$(cd "$ROOT/.." && pwd)"
fi
export WYL_INSTALL_ROOT="${WYL_INSTALL_ROOT:-$HOME/.wyl-ops}"
tools="$WYL_INSTALL_ROOT/dev-tools"
export TMPDIR="$tools/tmp" npm_config_cache="$tools/npm-cache"
mkdir -p "$TMPDIR" "$npm_config_cache"
# Allow a standalone Command Line Tools installation or an existing Studio bundle.
cli="${HARMONY_CLI:-$tools/command-line-tools}"
if [[ -x "$cli/bin/hvigorw" ]]; then
  export DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$cli/sdk}"
  export PATH="$cli/bin:$PATH"
else
  studio="${DEVECO_APP:-/Applications/DevEco-Studio.app}"
  export DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$studio/Contents/sdk}"
  export PATH="$studio/Contents/tools/ohpm/bin:$studio/Contents/tools/hvigor/bin:$studio/Contents/tools/node/bin:$PATH"
fi
if [[ ! -d "$DEVECO_SDK_HOME/default/openharmony/native" ]] || ! command -v hvigorw >/dev/null || ! command -v ohpm >/dev/null; then
  echo "Set HARMONY_CLI to the extracted command-line-tools directory, or configure DEVECO_APP and DEVECO_SDK_HOME." >&2
  exit 1
fi
export JAVA_HOME="${JAVA_17_HOME:-${JAVA_HOME:-}}"
if [[ -n "$JAVA_HOME" ]]; then export PATH="$JAVA_HOME/bin:$PATH"; fi
export WYL_LIBSSH2_ROOT="${WYL_LIBSSH2_ROOT:-$tools/ohos-native/out}"
for abi in arm64-v8a x86_64; do
  if [[ ! -s "$WYL_LIBSSH2_ROOT/$abi/lib/libssh2.a" || ! -s "$WYL_LIBSSH2_ROOT/$abi/lib/libcrypto.a" ]]; then
    OHOS_ABI="$abi" bash "$HM/scripts/build-native-deps.sh"
  fi
done

webroot="${WYL_WEB_ROOT:-$ROOT}"
(cd "$webroot" && npm run build)
raw="$HM/entry/src/main/resources/rawfile"
test -s "$webroot/dist/index.html"
mkdir -p "$raw/web" "$raw/licenses"
rsync -a --delete "$webroot/dist/" "$raw/web/"
cp "$WYL_LIBSSH2_ROOT/arm64-v8a/licenses/"{OpenSSL,libssh2}.txt "$raw/licenses/"

# Isolate the build user's package caches and SDK settings from the login account.
export HOME="$tools/harmony-home" HVIGOR_USER_HOME="$tools/hvigor-cache" OHPM_CACHE_DIR="$tools/ohpm-cache"
export XDG_CACHE_HOME="$HOME/.cache"
export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Duser.home=$HOME -Djava.io.tmpdir=$TMPDIR"
mkdir -p "$HOME" "$HVIGOR_USER_HOME" "$OHPM_CACHE_DIR"
cd "$HM"
ohpm install
hvigorw clean --no-daemon
hvigorw assembleHap --mode module -p product=default -p module=entry@default -p buildMode="$mode" --no-daemon
package=entry/build/default/outputs/default/entry-default-unsigned.hap
test -s "$package"
unzip -tq "$package"
for abi in arm64-v8a x86_64; do
  size=$(unzip -p "$package" "libs/$abi/libwyl_ssh.so" | wc -c)
  if ((size < 100000)); then echo "Missing SSH implementation for $abi" >&2; exit 1; fi
done
version="$(node -p 'require("../package.json").version')"
out="${WYL_OUTPUT_DIR:-$ROOT/release/mobile-$version}"
mkdir -p "$out"
dest="$out/WYL-Ops-$version-harmonyos-$label-unsigned.hap"
cp "$package" "$dest"
echo "$dest"
