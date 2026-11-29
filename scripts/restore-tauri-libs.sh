#!/usr/bin/env bash
# restore-tauri-libs.sh — 重建 Tauri 链接所需的开发库符号链接。
#
# 背景：本机每次重启都会丢 /usr/lib 下的 Tauri 开发库（-dev 包从未
# 以 dpkg 形式装过，之前靠手工符号链接 + apt 装运行时库顶着，apt
# 镜像只有 ~113 kB/s，重装一次要 10 分钟以上）。而
# target/release/bundle/appimage/agent-cut.AppDir/usr/lib 里有一份
# 打包时收进来的完整运行时库（200 个 .so），版本与应用一致，可复用。
#
# 用法：
#   ./scripts/restore-tauri-libs.sh
#   LIBRARY_PATH="$HOME/.tauri-libs" LD_LIBRARY_PATH="$HOME/.tauri-libs" cargo test --workspace
# 或 source 它，直接导出两个变量：
#   source ./scripts/restore-tauri-libs.sh
set -euo pipefail

WORKDIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPDIR_LIB="$WORKDIR/target/release/bundle/appimage/agent-cut.AppDir/usr/lib"
OUT="$HOME/.tauri-libs"

mkdir -p "$OUT"

# 需要 -l<name> 链接名的开发库：逐个找可用的 .so.0 副本
# （优先用 AppDir 打包的版本，其次用系统里的）。
link_one() {
    local dev="$1" runtime="$2"
    local target=""
    for cand in "$APPDIR_LIB/$runtime" "/usr/lib/x86_64-linux-gnu/$runtime" "/usr/lib/$runtime"; do
        if [ -e "$cand" ]; then target="$cand"; break; fi
    done
    if [ -z "$target" ]; then
        echo "WARN: 找不到 $runtime，跳过 $dev" >&2
        return 0
    fi
    ln -sfn "$target" "$OUT/$dev"
    ln -sfn "$target" "$OUT/$runtime"
}

link_one libwebkit2gtk-4.1.so libwebkit2gtk-4.1.so.0
link_one libjavascriptcoregtk-4.1.so libjavascriptcoregtk-4.1.so.0
link_one libsoup-3.0.so libsoup-3.0.so.0
link_one libgtk-3.so libgtk-3.so.0
link_one libgdk-3.so libgdk-3.so.0
link_one libdbus-1.so libdbus-1.so.3
link_one libatk-1.0.so libatk-1.0.so.0
link_one libatk-bridge-2.0.so libatk-bridge-2.0.so.0
link_one libpango-1.0.so libpango-1.0.so.0
link_one libcairo.so libcairo.so.2
link_one libgdk_pixbuf-2.0.so libgdk_pixbuf-2.0.so.0

echo "Tauri 链接库已恢复到 $OUT："
ls "$OUT" | sed 's/^/  /'
echo
echo "使用：LIBRARY_PATH=\"\$HOME/.tauri-libs\" LD_LIBRARY_PATH=\"\$HOME/.tauri-libs\" cargo test --workspace"
export LIBRARY_PATH="$OUT${LIBRARY_PATH:+:$LIBRARY_PATH}"
export LD_LIBRARY_PATH="$OUT${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
