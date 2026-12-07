#!/bin/sh
# ensure-vibe-proxy.sh — 幂等：保证看护进程（vibe-proxy-supervisor.sh）在跑。
# 看护进程自身负责在代理崩溃时重启它。
# 调用方：dsh 启动器 shim（引擎启动时）+ mistral-vibe-proxy 插件（每 30s 巡检）。
# 任何失败都不阻塞调用方。

PIDFILE="/root/scripts/vibe-proxy-supervisor.pid"
SUPERVISOR="/root/scripts/vibe-proxy-supervisor.sh"
LOG="/root/scripts/vibe-proxy.log"

if [ -f "$PIDFILE" ]; then
  pid=$(cat "$PIDFILE" 2>/dev/null)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null \
     && grep -q "vibe-proxy-supervisor" "/proc/$pid/cmdline" 2>/dev/null; then
    exit 0
  fi
fi

nohup /bin/sh "$SUPERVISOR" >>"$LOG" 2>&1 &
echo $! >"$PIDFILE"
exit 0
