#!/usr/bin/env node
// mistral_vibe_proxy.mjs — 给 Mistral API 调用注入 metadata.call_source。
//
// Mistral 把订阅额度拆成 api_budget / vibe_budget，服务端按请求体里
// metadata.call_source 是否存在决定记哪本账。DSH（第三方客户端）默认不带该字段，
// 于是记到 api_budget。本代理监听 127.0.0.1:8788，收到请求后补上该字段，
// 再用客户端带来的 Authorization 原样转发到 api.mistral.ai。
//
// 不落盘任何密钥：认证头、User-Agent 等全部透传。
// 用 Node 而不是 Python：本机上游走代理/VPN，Python 的 ssl 会间歇性
// SSLEOFError，node fetch（undici）在这条链路上稳定。
//
// 环境变量：UPSTREAM / CALL_SOURCE / CLIENT_NAME / HOST / PORT

import http from "node:http";

const UPSTREAM = (process.env.UPSTREAM ?? "https://api.mistral.ai").replace(/\/+$/, "");
const CALL_SOURCE = process.env.CALL_SOURCE ?? "vibe_code";
const CLIENT_NAME = process.env.CLIENT_NAME ?? "vibe_programmatic";
const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = Number(process.env.PORT ?? 8788);

const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailers", "transfer-encoding", "upgrade", "host", "content-length",
  "accept-encoding",
]);

const INJECT_PREFIXES = [
  "/v1/chat/completions",
  "/v1/fim/completions",
  "/v1/agents/completions",
  "/v1/conversations",
];

function injectMetadata(payload) {
  const meta = payload.metadata && typeof payload.metadata === "object" && !Array.isArray(payload.metadata)
    ? { ...payload.metadata }
    : {};
  meta.call_source ??= CALL_SOURCE;
  meta.client_name ??= CLIENT_NAME;
  meta.agent_entrypoint ??= "programmatic";
  payload.metadata = meta;
  return payload;
}

function log(line) {
  process.stderr.write(`[proxy] ${line}\n`);
}

// 上游偶发 TLS/连接抖动（本机走代理网络），拿到响应头之前失败就重试一次。
async function fetchWithRetry(url, init) {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    log(`upstream retry after: ${String(error)}`);
    return await fetch(url, init);
  }
}

process.on("uncaughtException", (error) => log(`uncaught: ${String(error)}`));
process.on("unhandledRejection", (error) => log(`unhandled: ${String(error)}`));

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = chunks.length ? Buffer.concat(chunks) : undefined;

    if (body && req.method === "POST" && INJECT_PREFIXES.some((p) => req.url.startsWith(p))) {
      try {
        const payload = JSON.parse(body.toString("utf8"));
        if (payload && typeof payload === "object") {
          body = Buffer.from(JSON.stringify(injectMetadata(payload)));
        }
      } catch {
        /* 非 JSON 原样转发 */
      }
    }

    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (HOP_BY_HOP.has(k.toLowerCase())) continue;
      if (typeof v === "string") headers[k] = v;
      else if (Array.isArray(v)) headers[k] = v.join(", ");
    }
    headers["accept-encoding"] = "identity";

    const upstream = await fetchWithRetry(UPSTREAM + req.url, {
      method: req.method,
      headers,
      body,
      signal: AbortSignal.timeout(600_000),
    });

    res.statusCode = upstream.status;
    res.setHeader("content-type", upstream.headers.get("content-type") ?? "application/octet-stream");
    for (const name of ["cache-control", "x-request-id", "x-ratelimit-remaining"]) {
      const val = upstream.headers.get(name);
      if (val) res.setHeader(name, val);
    }
    log(`${req.method} ${req.url} -> ${upstream.status} (${Date.now() - started}ms)`);

    if (upstream.body) {
      for await (const chunk of upstream.body) {
        res.write(chunk);
      }
    }
    res.end();
  } catch (error) {
    log(`${req.method} ${req.url} !! ${String(error)}`);
    if (!res.headersSent) {
      res.statusCode = 502;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: `proxy upstream failure: ${String(error)}` }));
    } else {
      res.end();
    }
  }
});

server.keepAliveTimeout = 65_000;
server.requestTimeout = 0;
server.listen(PORT, HOST, () => {
  log(`listening on http://${HOST}:${PORT}`);
  log(`upstream=${UPSTREAM} call_source=${CALL_SOURCE} client_name=${CLIENT_NAME}`);
});
