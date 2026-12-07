# mistral反代 (mistral-fandai)

给 **DeepSeek Harness（DSH）** 用的本机小插件 + 反向代理：让 DSH 通过 `mistral` 路由发出的调用，
在 Mistral 服务端被记到 **`vibe_budget`** 而不是 `api_budget`。

> 原理：Mistral 把订阅账号的额度拆成两本账，服务端按**请求体**里有没有
> `metadata.call_source` 决定这次调用记哪本。第三方客户端（DSH、各种 harness）默认不带该字段，
> 于是记到 `api_budget`；本插件在 `127.0.0.1:8788` 起一个本地反代，补上该字段后原样转发。

---

## 目录

- [组成](#组成)
- [安装](#安装)
- [配置](#配置)
- [验证](#验证)
- [自愈与自启](#自愈与自启)
- [排查](#排查)
- [注意事项](#注意事项)

---

## 组成

| 文件 | 作用 |
|---|---|
| `index.js` | DSH/Cordis 插件 `mistral反代`：每 30 秒调用一次 `ensure-vibe-proxy.sh`，保证看护进程活着 |
| `scripts/mistral_vibe_proxy.mjs` | 反代本体，监听 `127.0.0.1:8788`，注入 `metadata.call_source`，透传 `Authorization` 与 `GET /v1/models` |
| `scripts/vibe-proxy-supervisor.sh` | 看护循环：反代进程退出后 0.3 秒内重启 |
| `scripts/ensure-vibe-proxy.sh` | 幂等入口：用 pidfile 判活，必要时拉起看护进程 |

依赖：Node 18+（用内置 `fetch`），零第三方包。Python 不需要。
`scripts/` 里的 shell 脚本面向 Linux（Android 上的 proot 环境同样可用）。

## 安装

把文件放到固定位置（默认路径与插件里写死的一致）：

```sh
sudo mkdir -p /root/scripts /root/.dsh/local-plugins/mistral-fandai
sudo cp scripts/*.sh scripts/*.mjs /root/scripts/
sudo chmod +x /root/scripts/*.sh
sudo cp index.js package.json /root/.dsh/local-plugins/mistral-fandai/
```

然后用 `examples/cordis.patch.example.yml` 里的片段把插件挂进 profile
（`$DSH_HOME/profiles/<profile>/cordis.patch.yml` 末尾追加）：

```yaml
- insert:
    - id: mistral反代
      name: /root/.dsh/local-plugins/mistral-fandai/index.js
```

保存后 DSH 的 HMR 会直接重组并加载，不需要重启引擎。

## 配置

profile patch 里 `llm-pi-ai` 的 `mistral` 路由加一行 `baseURL`：

```yaml
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      mistral:
        apiKeyEnv: MISTRAL_API_KEY
        baseURL: http://127.0.0.1:8788   # ← 指向本机反代
        models:
          - id: deepseek-v4-1-flash-1017
```

`baseURL` 同时作用于模型列举（`{baseURL}/models`），所以反代会把 `GET /v1/models` 一起透传；
如果反代没起来，模型列表会是空的。

## 验证

```sh
# 1) 端口活着
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8788/v1/models \
  -H "Authorization: Bearer $MISTRAL_API_KEY"

# 2) 计费归属：请求前后各看一次两本账
curl -s https://api.mistral.ai/v1/billing/budget \
  -H "Authorization: Bearer $MISTRAL_API_KEY" | python3 -m json.tool
```

发一条经反代的对话请求后再次查看，应当只有 `vibe_budget` 的 `usage_percentage` 增长，
`api_budget` 不动。日志在 `/root/scripts/vibe-proxy.log`，每行一条请求和状态码。

## 自愈与自启

三层，逐层兜底：

1. **反代崩了** → 看护进程 0.3 秒内重启；
2. **看护进程死了** → 插件每 30 秒巡检拉起；
3. **引擎重启 / App 重启 / 手机重启** → 插件随 profile 重新加载，接着拉起。

插件放在 `$DSH_HOME/local-plugins/`，App 升级运行时不覆盖它。
（额外可选：在 `dsh` 启动器 shim 的 `web` 分支里也调一次 `ensure-vibe-proxy.sh`，
用于插件加载失败时兜底。）

## 排查

| 现象 | 原因 | 处理 |
|---|---|---|
| 模型列表为空 / `DISCOVERY_FAILED` | 反代没起，`baseURL` 指过去没人应答 | `sh /root/scripts/ensure-vibe-proxy.sh`，看 `vibe-proxy.log` |
| 会话报连接失败 | 反代进程死了且没被拉起 | 同上；确认 8788 未被别的进程占用 |
| `502 proxy upstream failure` | 上游不通（本机代理/VPN 抖动） | 反代已自带一次重试；持续失败先查网络 |
| 请求 401/403 | Key 无效或无该模型权限 | 与反代无关，检查凭据与 scope |
| 请求 402 `billing_api_budget_exhausted` | 说明 `call_source` 没被注入（路径不在注入列表里） | 检查请求是否走 `/v1/chat/completions` 等前缀 |
| 图片请求 400/503 | Mistral 单请求最多 20 张图 | 用 `maxRequestImages: 20` + `imageOffloadCountQuantum: 5` |

## 注意事项

- `metadata.call_source` 是**未公开**的计费路由字段，不是文档化 API。服务端一改判据（改名、
  换层级、加签名），注入当天失效，402 会原样回来。
- 注入后消耗的是订阅的 `vibe_budget`，与你在 Mistral 网页/桌面端用的是同一本账。
- 反代只绑 `127.0.0.1`；不要改成 `0.0.0.0`，否则等于把带 Key 的转发服务开放出去。
- 反代不落盘任何密钥，`Authorization` / `x-api-key` 等头全部原样透传。

## License

MIT
