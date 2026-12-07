# mistral反代

让 DeepSeek Harness（DSH）走 `mistral` 路由的调用，在 Mistral 服务端记到 **`vibe_budget`** 而不是 `api_budget`。

Mistral 把订阅额度拆成两本账，按**请求体**里的 `metadata.call_source` 决定记哪本；第三方客户端默认不带该字段。
本仓库在 `127.0.0.1:8788` 起一个反代，补上该字段后原样转发，并用一个 DSH 插件保证它常驻。

```
DSH ──Bearer──▶ 127.0.0.1:8788 (注入 call_source) ──Bearer──▶ api.mistral.ai
```

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Cordis 插件 `mistral反代`：每 30s 巡检，保证看护进程活着 |
| `scripts/mistral_vibe_proxy.mjs` | 反代本体：注入 `metadata.call_source`，透传认证头与 `GET /v1/models` |
| `scripts/vibe-proxy-supervisor.sh` | 看护循环：反代退出后 0.3s 内重启 |
| `scripts/ensure-vibe-proxy.sh` | 幂等入口：pidfile 判活，必要时拉起看护 |
| `install.sh` / `push.sh` | 一键安装 / 推送到 GitHub |

依赖 Node 18+，零第三方包。

## 安装（推荐直接装插件）

插件、反代、看护都在本仓库，一条命令装完：

```sh
git clone https://github.com/xingxue-ux/mistral-fandai.git
cd mistral-fandai && sh install.sh
```

`install.sh` 会把脚本放到 `/root/scripts`、插件放到 `$DSH_HOME/local-plugins/mistral-fandai`，顺手起一次反代（幂等，已跑着就跳过）。

装完只剩一步：往 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 末尾追加：

```yaml
- insert:
    - id: mistral反代
      name: /root/.dsh/local-plugins/mistral-fandai/index.js
```

保存后 HMR 直接生效，不用重启引擎。

## 配置

`llm-pi-ai` 的 `mistral` 路由加一行 `baseURL`：

```yaml
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      mistral:
        apiKeyEnv: MISTRAL_API_KEY
        baseURL: http://127.0.0.1:8788   # 指向本机反代
        maxRequestImages: 20             # Mistral 单请求最多 20 张图
        imageOffloadCountQuantum: 5
        models:
          - id: deepseek-v4-1-flash-1017
            name: DeepSeek V4.1 Flash
            contextWindow: 1048576
            maxTokens: 131072
            input: [ text, image ]
            reasoningEfforts: { off: none, low: low, high: high, xhigh: xhigh, max: max }
```

`baseURL` 同时作用于模型列举，所以反代必须透传 `GET /v1/models`——反代没起来时模型列表会是空的。

## 验证

```sh
# 1) 端口活着
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8788/v1/models -H "Authorization: Bearer $MISTRAL_API_KEY"

# 2) 两本账：发一条请求前后各看一次，只有 vibe_budget 应增长
curl -s https://api.mistral.ai/v1/billing/budget -H "Authorization: Bearer $MISTRAL_API_KEY"

# 3) 日志：一行一条请求
tail -f /root/scripts/vibe-proxy.log
```

## 自愈

| 故障 | 兜底 |
|---|---|
| 反代崩溃 | 看护进程 0.3s 内重启 |
| 看护进程死亡 | 插件每 30s 巡检拉起 |
| 引擎 / App 重启 | 插件随 profile 重新加载 |

## 排查

| 现象 | 处理 |
|---|---|
| 模型列表为空 / `DISCOVERY_FAILED` | 反代没起：`sh /root/scripts/ensure-vibe-proxy.sh` |
| `502 proxy upstream failure` | 上游不通（本机代理/VPN 抖动），反代自带一次重试 |
| 402 `billing_api_budget_exhausted` | `call_source` 没注入，检查请求是否走 `/v1/chat/completions` 等前缀 |
| 401 / 403 | Key 无效或无该模型权限，与反代无关 |

## 注意

- `metadata.call_source` 是**未公开**的计费路由字段，服务端改判据即失效，402 会原样回来。
- 反代只绑 `127.0.0.1`，不要改成 `0.0.0.0`；不落盘任何密钥，认证头全部透传。
- 注入后消耗的是订阅的 `vibe_budget`，与网页/桌面端共用同一本账。

MIT License
