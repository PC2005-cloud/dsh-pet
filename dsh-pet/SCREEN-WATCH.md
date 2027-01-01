# dsh-pet 看屏幕（自动偷看 + 手动）与对话流增强说明

在官方 [dsh-pet](https://github.com/PC2005-cloud/dsh-pet) `0.4.15` 基础上做的功能性改动说明（当前版本 `0.4.15-screenwatch.13`）：
**自动偷看（窥屏模式，设置页有开关）+ 手动看屏幕（右键菜单 / 悬停 `S` 键）+ 截图归档与回看 + 气泡消息并入「桌宠对话」+ 看屏幕动作联动**。
原有碎碎念、对话、动画、余额等行为不变。**自动偷看没有安静时段**，白天夜里都按间隔工作。

## 自动偷看（窥屏模式）

- **谁来触发**：桌面 helper 主进程 `runtime/electron-helper/main/screen-watch.js`，在 `main.js` ready 后由 `startScreenWatch(...)` 启动。
- **多久一次**：默认每 **10–20 分钟随机**一次（`auto.minIntervalMinutes` / `auto.maxIntervalMinutes`）；到点后截宠物所在那块屏幕，缩到长边约 1280 的 JPEG，POST 给宿主 `/glance?surface=desktop&trigger=auto`。
- **默认开启**：`~/.dsh/dsh-pet/screen-watch.json` 缺文件或缺 `auto` 字段时 `auto.enabled` 按 `true` 处理。每个周期都会重新读配置，改完下个周期生效，不用重启。
- **没有安静时段**：旧版的 `quietStart` / `quietEnd` 已删除，代码不再读取也不再判断小时段；旧配置里留着这两个字段会被忽略。凌晨也会按间隔偷看，但仍受下面的跳过条件约束。
- **以下情况跳过（不截屏、不调模型）**：
  - 没有可用的桌宠窗口，或查不到桌宠 `/state` 状态；
  - 桌宠正在睡觉（先查 `/state` 的 `pets.<id>.sleep`；宿主 `/glance` 还会再校验一次）；
  - 屏幕已锁定；
  - 主人离开超过 `auto.maxIdleSeconds`（默认 300 秒，`0` 表示不按空闲跳过）；
  - 画面和上一次看时一样（`auto.skipWhenUnchanged: true` 时按 JPEG 哈希比较）；
  - 没截到画面。
- **会不会开口**：模型收到画面后自己判断——有值得说的才说一句（≤20 字，气泡 + 记入历史）；画面空白/静态壁纸/没什么可说时整句回 `[SKIP]` 或 `[跳过]` 保持安静：不写气泡、不记历史，但「东张西望」动作照演。
- **和手动撞车**：同一只宠物同时只跑一次看屏幕（进程内去重）；正在看时另一路直接拒绝，不重复扣 token、不抢气泡。
- **隐私**：截图会发给当前对话模型；自动偷看默认开启，不想用可在设置页关闭「自动窥屏」。

## 设置页开关

- DSH 设置页里有「**窥屏模式**」卡片（`src/client/settings/screen-watch-card.ts`）：一个「**自动窥屏**」开关 + 状态提示。
- 切换即保存，不走页面底部「保存」：前端 → `GET /screen-watch` 读 `auto.enabled`，`POST /screen-watch { enabled: boolean }` 原子写入 `~/.dsh/dsh-pet/screen-watch.json`（只改 `auto.enabled`，其它字段原样保留）。
- helper 每个周期重读配置：关掉后不再自动看屏幕，重新打开最多约 1 分钟生效。
- **手动「看屏幕」不受这个开关影响**（只看睡觉/锁屏等状态）。
- 8 种语言的设置文案（标题/提示/开关/保存反馈/说明）都同步为「没有安静时段」的版本。

## 手动看屏幕

- **入口**：桌面右键桌宠 → 菜单里的 **「看屏幕」**（右侧显示 `S 键` 提示）；或鼠标停在宠物上按 `S` 键（网页端会弹浏览器屏幕共享选择器）。全局 `Ctrl+Shift+S`「截图到对话」和对话弹窗里的「截屏」按钮保持原样。
- 点击后先出现「让我看看…」并播放「东张西望」动作，几秒后换成评论气泡。
- 她睡着时不会看（要先叫醒）。
- 手动是主人明确要求，模型必须回一句（不会用 `[SKIP]` 静默）。

## 截图保存在哪

- 每次看屏幕把原始截图另存到 **`~/Desktop/桌宠截图/`**（Windows 即 `%USERPROFILE%\Desktop\桌宠截图\`），文件名 `<日期>_<时分秒>_auto.jpg`（自动）或 `<日期>_<时分秒>_manual.jpg`（手动），重名自动加 `-2`。换目录改 `screen-watch.json` 的 `save.dir`。
- 截图不会自动定时清理（没有 7 天清理，也没有 `maxDays` 配置）；它会在你**删除对应的看屏幕记录**或**清空历史**时一并删除，也可以自己手动删文件。`save.enabled: false` 可关闭归档（此时看屏幕回复也没有缩略图）。
- 发给模型的临时附件在本次生成结束后删除，不在 `~/.dsh/attachments` 里累积。附件库按内容哈希去重，极少数情况下同一份字节被别的会话引用也会一起失效。

## 删除记录与清理截图

- **单条删除**：每条看屏幕气泡（`glance-auto` / `glance-manual`）的种类与时间旁有一个小「删除」按钮。点击后弹出确认条：
  - 有归档截图：提示「删除这条看屏幕记录，并删除对应的截图？不可恢复」；
  - 没有截图（例如当时关了归档）：只提示删除这条记录。
  - 确认后删掉 `messages.jsonl` 里那条记录，并删除 `save.dir` 里它对应的那张截图。
- **清空历史**：「桌宠对话」工具栏的「清空历史」现在会一次清掉这只宠物的：
  - `memory.json` 里的聊天问答记忆；
  - `messages.jsonl` 里这只宠物的全部冒泡消息（碎碎念、看屏幕、投喂、待办提醒等）；
  - 被删看屏幕记录对应的归档截图。
  - 别的宠物的记录和截图不受影响；聊天里的附件/表情包素材目录不动。
- **共享引用保护**：删除前会检查剩余历史，只要还有任意一条记录（包括别的宠物）引用同一张 `shot`，就先保留文件，等最后一条引用它的记录被删时才真正删图。
- **只删该删的文件**：截图删除与回看走同一套校验——文件名必须符合 `<日期>_<时分秒>_auto|manual[-序号].<ext>`、必须位于 `save.dir` 里且是普通文件；路径穿越、其它文件名一律拒绝。文件本来就不存在不算失败。
- **并发安全**：`messages.jsonl` 的追加与删除重写共用一条串行队列，删除时先写临时文件再原子替换，不会覆盖同时新追加的消息；无法解析的坏行原样保留。

## 配置：`~/.dsh/dsh-pet/screen-watch.json`

```json
{
  "auto": {
    "enabled": true,
    "minIntervalMinutes": 10,
    "maxIntervalMinutes": 20,
    "maxIdleSeconds": 300,
    "skipWhenUnchanged": true
  },
  "capture": { "maxWidth": 1280, "jpegQuality": 65 },
  "save": { "enabled": true, "dir": "C:\\Users\\<你的用户名>\\Desktop\\桌宠截图" }
}
```

- `auto`：`enabled` 只有严格 `false` 才算关；间隔夹取在 1–1440 分钟且 max ≥ min；`maxIdleSeconds` 夹取在 0–86400；`skipWhenUnchanged` 只有严格 `false` 才关。
- `capture`：`maxWidth` 夹取 480–2560；`jpegQuality` 夹取 35–90（体积超过 4MB 会逐档降质量）。
- `save`：`enabled` 只有严格 `false` 才关；`dir` 缺省/空白回默认目录。
- 旧配置里已删除的 `quietStart` / `quietEnd`、旧的 `maxDays` 等字段会被忽略。`screen-watch.json` 不是合法 JSON 时：helper 按「不自动看屏幕」处理并记日志（宁可少看，也不因手误乱看）；`save` 段按不归档处理。

## 消息历史（`messages.jsonl`）与接口

- 非聊天消息写在 `~/.dsh/dsh-pet/messages.jsonl`（一行一条 JSON：`ts/petId/kind/text/image?/shot?/action?`）；kind：`whisper` / `whisper-manual` / `glance-auto` / `glance-manual` / `broadcast` / `todo`。聊天回复仍只在 `memory.json`，不重复记；梦话不记历史。
- `GET /dsh-pet-7340/history?pet=&limit=&before=&q=`：合并 `memory.json` 聊天回复与 `messages.jsonl` 气泡消息（只读）。
- `GET /dsh-pet-7340/history?events=1&pet=&limit=`：只返回冒泡类消息（不含聊天回复），供「桌宠对话」按时间穿插渲染；看屏幕的 `shot` 归档名随历史返回。
- `DELETE /dsh-pet-7340/history?pet=&ts=&ts=`：删除这只宠物 `messages.jsonl` 里的冒泡消息（`ts` 可重复；缺省 `ts` = 清空这只宠物的全部冒泡消息）。被删的看屏幕记录若带 `shot` 且不再被其它记录引用，一并删除归档截图；不碰 `memory.json`。返回 `{ ok: true, removed, removedShots }`。
- `GET /dsh-pet-7340/glance-shot?name=<归档文件名>`：取回归档在工作区的某张看屏幕截图（校验纯文件名与本功能命名规则，拒绝路径穿越）。
- `POST /dsh-pet-7340/glance?pet=&surface=&trigger=auto|manual`：接收一帧截图（base64），交给模型生成看屏回应；`trigger` 缺省按 `manual`，只认 `auto` / `manual`。
- `GET /dsh-pet-7340/screen-watch` / `POST /dsh-pet-7340/screen-watch { enabled }`：读写自动窥屏开关。
- 「桌宠对话」里每条看屏幕回复下方显示当时截图的缩略图（220×180），点开可看大图；碎碎念、看屏幕（自动/手动）、投喂、待办提醒按时间穿插，每条带种类标签和时间，不新增单独的会话历史标签。

## 相对上游改了哪些地方

- 宿主：`src/host/glance.ts`（`GLANCE_AUTO_INSTRUCTION` / `GLANCE_MANUAL_INSTRUCTION` / `isSkipSignal` / `GlanceTrigger`）、`src/host/glance-archive.ts`（归档/取回/删临时附件）、`src/host/screen-watch-config.ts`（默认值、开关读写、归档配置）、`src/host/routes/glance.ts`、`src/host/routes/screen-watch.ts`、`src/host/message-history.ts`、`src/host/routes/history.ts`、`src/host/plugin/chat-memory.ts`（`publishGlance`：先写 `anim` 东张西望，再写 `say`；auto 的 `[SKIP]` 只演不说）、`src/host/routes/types.ts`、`src/host/index.ts`、`src/host/routes/index.ts`、`src/host/routes/result.ts` 等接线。
- 客户端：`src/client/settings.ts`、`src/client/settings/screen-watch-card.ts`（窥屏模式卡）、`src/client/settings/locales/*`（8 语言自动窥屏文案，无安静时段）、`src/client/settings/shortcuts-card.ts`、`src/client/chat/*`（对话合并、截图缩略图、`glance-auto`/`glance-manual` 标签）、`src/client/pet/card/entry.ts`、`src/shared/chat/hotkey.ts`、`src/shared/menu/*`。
- 桌面 helper：`runtime/electron-helper/main/screen-watch.js`（自动偷看定时器）、`main.js`（ready 后启动）、`sprite/menu.js` / `input.js` / `init.js`（右键看屏幕、悬停 S）。
- 测试：`src/host/glance.test.ts`、`glance-archive.test.ts`、`screen-watch-config.test.ts`、`routes/glance.test.ts`、`routes/screen-watch.test.ts`、`client/settings/screen-watch-card.test.ts`、`chat-memory.test.ts`、`message-history.test.ts`、`routes/history.test.ts`、`client/chat/*test.ts` 等（含删除消息、连带删图、共享引用保护、路径安全与前端删除入口）。

## 验证与安装

- 全量 `pnpm test`：3489 项，3488 通过 / 1 跳过 / 0 失败；`pnpm run typecheck`、`pnpm run lint`、`pnpm run check:runtime`、`pnpm run build` 通过。
- 构建：`pnpm install --frozen-lockfile` → `pnpm run build` → `npm pack --ignore-scripts --pack-destination .`，得到 `dsh-pet-0.4.15-screenwatch.13.tgz`。
- 安装：`dsh plugin --profile web add "file:<路径>/dsh-pet-0.4.15-screenwatch.13.tgz"`，然后**完整重启 `dsh web`**（不是只刷新页面）。
- 回滚官方 0.4.15：`dsh plugin --profile web add dsh-pet@0.4.15`，再重启。
