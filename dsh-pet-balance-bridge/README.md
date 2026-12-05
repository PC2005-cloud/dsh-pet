# dsh-pet-balance-bridge

让 [dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 的余额气泡支持 `dsh-get-it-for-free` 的全部渠道。

## 背景

dsh-pet 内置 4 个余额 provider（opencode-go / commandcode / deepseek-official / deepseek-account），其他 provider 必须由对方插件通过 `ctx.get('petApi7340').balance.register(...)` 注册。get-it-for-free 管理的秒悟、千问办公、WorkBuddy、TRAE 等渠道此前没有注册，因此 dsh-pet 查询余额时返回 `unsupported`。

## 注册范围

本插件注册 19 个 provider id：

| 类别 | provider id |
| --- | --- |
| get-it-for-free 直连 | `meoo-web`、`qwenwork`、`doubao`、`mimo` |
| WorkBuddy | `workbuddy`、`workbuddy-global` |
| channel-pack RPC | `trae`、`codearts`、`buddy`、`lobsterai`、`qoder`、`qodercn`、`cline`、`loomy`、`raccoon`、`minimax`、`zcode`、`gemini`、`opencode` |

## 数据来源

- **直连渠道**：在宿主进程内 `import` get-it-for-free 的 provider factory（`createMeooWeb().credits()`、`createQwenWork().quota()` 等），不经 HTTP，也不需要 DSH API 凭据。路径由 `DSH_HOME`（默认 `~/.dsh`）与 `DSH_PROFILE`（默认 `desktop`）推导，可用 `DSH_PROFILE_DIR` / `DSH_SESSION_ROOT` 覆盖。
- **WorkBuddy**：读取插件提供的匿名 loopback 路由 `GET /plugins/dsh-connect-workbuddy/usage?region=cn|global`，取 `credits.total`（按资源包汇总的产品口径）；不可用时回退到 `account-credits`。Web origin 从 `ctx.webServer.getOrigin()` 获取，也可用 `DSH_WEB_ORIGIN` 覆盖。
- **channel-pack 渠道**：复用 get-it-for-free 已注册的 `/api/channel-pack` 精确 fetch route，在进程内通过 connection 的 owner peer 调用 `credits.balances` RPC；不经对外 HTTP 鉴权面。

## 跟随当前会话模型

dsh-pet 默认从 `agentDefaultModel` 取 provider，与右下角模型选择器可能不一致。本插件读取会话目录里最新的 `session-*.json` 的 `modelSelection.lastUsed.provider`，在每次余额查询时解析当前选中的渠道；每 2 秒检测一次变化并触发 `POST /dsh-pet-7340/balance` 刷新。`vision-toolkit-` 前缀会被剥离，避免视觉变体 id 误判。

## 安装

把本包放入目标 profile 的 `node_modules`，并在 profile 的 `package.json` 中：

1. `dependencies` 增加 `"dsh-pet-balance-bridge": "<安装路径>"`；
2. `dsh.profile.bundles` 增加 `"dsh-pet-balance-bridge"`。

也可在 DSH 插件管理中以本地目录方式安装。安装后完整重启 DSH 才会加载新的注册项。

## 兼容性与限制

- 需要 dsh-pet ≥ 0.4.9；0.4.12 起注册 provider 必须带 `name`，本插件已提供，两个版本都兼容。
- 未登录/无账号的渠道会由宿主记为 `fetch-error`，属预期行为；在 get-it-for-free 中登录对应渠道后即可显示余额。
- 渠道余额的金额与单位由各渠道自身的余额接口决定（积分 / credits / $ / tokens 等）。
