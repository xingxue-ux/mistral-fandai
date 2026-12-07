#!/bin/sh
# vibe-proxy-supervisor.sh — 常驻看护：node 代理退出就立刻拉起。
# 引擎重启时本进程会随 proot 进程树一起被杀，下一次引擎启动由
# ensure-vibe-proxy.sh 重新拉起（pidfile 判活）。
# 端口被旧实例短暂占用时，node 会 EADDRINUSE 退出，本循环 0.3s 后重试，
# 直到旧实例释放端口 —— 这就是引擎重启交接期的自愈。

NODE="/opt/node/bin/node"
SCRIPT="/root/scripts/mistral_vibe_proxy.mjs"
LOG="/root/scripts/vibe-proxy.log"

while :; do
  "$NODE" "$SCRIPT" >>"$LOG" 2>&1
  code=$?
  echo "[supervisor] proxy exited (code=$code) at $(date '+%Y-%m-%d %H:%M:%S'), restarting in 0.3s" >>"$LOG"
  sleep 0.3
done
