#!/usr/bin/env bash
# Build the SSH dependencies for one HarmonyOS ABI outside the source tree.
set -euo pipefail

root="${WYL_INSTALL_ROOT:-}"
if [[ -z "$root" && -d "$(dirname "$0")/../../../dev-tools" ]]; then
  root="$(cd "$(dirname "$0")/../../.." && pwd)"
fi
root="${root:-$HOME/.wyl-ops}"
cache="${WYL_NATIVE_CACHE:-$root/dev-tools/ohos-native}"
sdk="${DEVECO_SDK_HOME:-${HARMONY_CLI:-$root/dev-tools/command-line-tools}/sdk}"
native="${OHOS_NDK_HOME:-$sdk/default/openharmony/native}"
abi="${OHOS_ABI:-arm64-v8a}"
jobs="${JOBS:-6}"
case "$abi" in
  arm64-v8a) arch=aarch64 ;;
  x86_64) arch=x86_64 ;;
  *) echo "Unsupported OHOS_ABI $abi" >&2; exit 1 ;;
esac
if [[ ! -x "$native/llvm/bin/clang" ]]; then
  echo "Set OHOS_NDK_HOME to the HarmonyOS SDK's openharmony/native directory." >&2
  exit 1
fi

export PATH="$native/llvm/bin:$native/build-tools/cmake/bin:$PATH"
export TMPDIR="$cache/tmp"
mkdir -p "$TMPDIR" "$cache/downloads"
work=$(mktemp -d "$TMPDIR/$abi.XXXXXXXX")
trap 'rm -r -- "$work"' EXIT
stage="$work/install/usr/local"
out="${WYL_LIBSSH2_ROOT:-$cache/out}/$abi"

# Keep the immutable source archives and verify them again before extracting.
fetch_source() {
  local url=$1 hash=$2 file="$cache/downloads/${1##*/}"
  if [[ ! -f "$file" ]]; then
    curl -q --fail --location --proto '=https' --retry 3 --connect-timeout 30 \
      --output "$work/archive.tmp" "$url"
    printf '%s  %s\n' "$hash" "$work/archive.tmp" | shasum -a 256 -c -
    mv "$work/archive.tmp" "$file"
  fi
  printf '%s  %s\n' "$hash" "$file" | shasum -a 256 -c -
  tar -xzf "$file" -C "$work"
}

openssl=openssl-3.5.10
ssh=libssh2-1.11.1
fetch_source "https://github.com/openssl/openssl/releases/download/$openssl/$openssl.tar.gz" \
  809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03
fetch_source "https://libssh2.org/download/$ssh.tar.gz" \
  d9ec76cbe34db98eec3539fe2c899d26b0c837cb3eb466a56b0f109cabf658f7

# Keep build-machine paths out of the libraries. DESTDIR stages the installation.
target="$arch-linux-ohos"
(
  cd "$work/$openssl"
  export CC="clang --target=$target --sysroot=$native/sysroot" AR=llvm-ar RANLIB=llvm-ranlib
  perl ./Configure "linux-$arch" --prefix=/usr/local --libdir=lib --openssldir=/etc/ssl \
    no-shared no-tests no-apps no-docs no-module no-dso no-async \
    -fPIC -ffunction-sections -fdata-sections -fvisibility=hidden -Os
  make -s -j"$jobs" build_libs
  make -s DESTDIR="$work/install" install_dev >/dev/null
)

cmake -S "$work/$ssh" -B "$work/ssh-build" -G Ninja \
  -DCMAKE_TOOLCHAIN_FILE="$native/build/cmake/ohos.toolchain.cmake" -DOHOS_ARCH="$abi" \
  -DCMAKE_BUILD_TYPE=MinSizeRel -DCMAKE_POSITION_INDEPENDENT_CODE=ON \
  -DCMAKE_C_FLAGS="-ffile-prefix-map=$work=." \
  -DCMAKE_C_VISIBILITY_PRESET=hidden -DCMAKE_INSTALL_PREFIX="$stage" -DCMAKE_INSTALL_LIBDIR=lib \
  -DBUILD_SHARED_LIBS=OFF -DBUILD_STATIC_LIBS=ON -DBUILD_EXAMPLES=OFF -DBUILD_TESTING=OFF \
  -DCRYPTO_BACKEND=OpenSSL -DOPENSSL_USE_STATIC_LIBS=ON \
  -DOPENSSL_INCLUDE_DIR="$stage/include" -DOPENSSL_CRYPTO_LIBRARY="$stage/lib/libcrypto.a" \
  -DOPENSSL_SSL_LIBRARY="$stage/lib/libssl.a"
cmake --build "$work/ssh-build" -j "$jobs"
cmake --install "$work/ssh-build" --config MinSizeRel >/dev/null

# Verify that all three archives can actually link for the requested ABI.
clang --target="$target" --sysroot="$native/sysroot" -fPIC -shared -Wl,--no-undefined \
  -I"$stage/include" -x c - -x none "$stage/lib/libssh2.a" "$stage/lib/libssl.a" \
  "$stage/lib/libcrypto.a" -o "$work/check.so" <<'EOF'
#include <libssh2.h>
#include <libssh2_sftp.h>
#include <openssl/ssl.h>
int check(LIBSSH2_SESSION *session) {
    return TLS_client_method() != NULL && libssh2_sftp_init(session) != NULL;
}
EOF
mkdir -p "$out/include" "$out/lib" "$out/licenses"
cp -R "$stage/include/." "$out/include/"
cp "$stage/lib/"{libssl.a,libcrypto.a,libssh2.a} "$out/lib/"
cp "$work/$openssl/LICENSE.txt" "$out/licenses/OpenSSL.txt"
cp "$work/$ssh/COPYING" "$out/licenses/libssh2.txt"
echo "Built $openssl and $ssh for $abi in $out"
