#!/bin/sh
# install.sh — 把插件与脚本装到默认位置，并打印需要追加的 patch 片段。
set -eu

DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SCRIPTS_DIR="${SCRIPTS_DIR:-$HOME/scripts}"
PLUGIN_DIR="$DSH_HOME/local-plugins/mistral-fandai"

mkdir -p "$SCRIPTS_DIR" "$PLUGIN_DIR"
cp "$HERE"/scripts/*.sh "$HERE"/scripts/*.mjs "$SCRIPTS_DIR"/
chmod +x "$SCRIPTS_DIR"/*.sh
cp "$HERE"/index.js "$HERE"/package.json "$PLUGIN_DIR"/

sh "$SCRIPTS_DIR/ensure-vibe-proxy.sh" || true

cat <<TIP

已安装：
  插件   $PLUGIN_DIR
  脚本   $SCRIPTS_DIR

下一步：把下面两段追加到
  $DSH_HOME/profiles/<profile>/cordis.patch.yml

$(sed -n '4,$p' "$HERE/examples/cordis.patch.example.yml")

TIP
