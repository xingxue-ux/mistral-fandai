// mistral反代 — 让本机 Mistral 注入代理（127.0.0.1:8788）随引擎常驻。
//
// 背景：profile 的 llm-pi-ai 路由把 mistral 指向 127.0.0.1:8788，代理往请求体里
// 补 metadata.call_source，让调用记到 vibe_budget。代理是独立进程，引擎升级/重启
// 都会把它带走；这个插件只做一件事：每 30s 调一次幂等的
// /root/scripts/ensure-vibe-proxy.sh，保证看护进程（崩溃即重启）始终在跑。
//
// 设计约束：
//   * apply 绝不抛错——插件起不来也不能影响引擎启动；
//   * 依赖零第三方包，只用 node 内置模块；
//   * 巡检与启动都是同步派发，不 await，不阻塞加载。

import { spawn } from "node:child_process";

export const name = "mistral反代";

const ENSURE = "/root/scripts/ensure-vibe-proxy.sh";
const INTERVAL_MS = 30_000;

function ensureOnce() {
  try {
    const child = spawn("/bin/sh", [ENSURE], {
      stdio: "ignore",
      detached: false,
    });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* 永不向上抛 */
  }
}

export function apply(ctx) {
  ensureOnce();
  const timer = setInterval(ensureOnce, INTERVAL_MS);
  if (typeof timer.unref === "function") timer.unref();

  ctx.effect(() => () => {
    clearInterval(timer);
  }, "mistral-vibe-proxy.ensure()");
}
