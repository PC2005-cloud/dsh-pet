# dsh-pet 手动看屏幕与对话流增强说明

在官方 [dsh-pet](https://github.com/PC2005-cloud/dsh-pet) `0.4.15` 基础上做的功能性改动说明：
**手动看屏幕（右键菜单 / 悬停 `S` 键）+ 截图归档与回看 + 气泡消息并入「桌宠对话」+ 看屏幕动作联动**。
原有碎碎念、对话、动画、余额等行为不变。只支持手动看屏幕，没有自动定时看屏幕。

## 怎么用

- **看屏幕**：右键桌宠 → 菜单里的 **「看屏幕」**（右侧显示 `S 键` 提示）；或鼠标停在宠物上按 `S` 键。
  点击后先出现「让我看看…」并播放「东张西望」动作，几秒后换成评论气泡。她睡着时不会看（要先叫醒）。
- **看屏幕回复带截图**：「桌宠对话」里每条看屏幕回复下方显示当时截图的缩略图（220×180），点开可看大图。
- **对话流合并**：「桌宠对话」里除了聊天问答，还按时间穿插碎碎念、看屏幕（手动）、投喂、待办提醒；每条带种类标签和时间，不新增单独的会话历史标签。

## 截图保存在哪

- 每次看屏幕把原始截图另存到 **`~/Desktop/桌宠截图/`**（Windows 即 `%USERPROFILE%\Desktop\桌宠截图\`），文件名 `<日期>_<时分秒>_manual.jpg`（重名自动加 `-2`）。换目录改 `screen-watch.json` 的 `save.dir`。
- 截图会一直保留在该目录，直到你自己手动删除；`save.enabled: false` 可关闭归档（此时看屏幕回复也没有缩略图）。
- 发给模型的临时附件在本次生成结束后删除，不在 `~/.dsh/attachments` 里累积。附件库按内容哈希去重，极少数情况下同一字节被别的会话引用也会一起失效。

## 配置：`~/.dsh/dsh-pet/screen-watch.json`

只使用 `save` 段；文件不存在时用默认目录，其余旧字段忽略（JSON 写坏时按不归档处理）。

```json
{
  "save": { "enabled": true, "dir": "C:\\Users\\<你的用户名>\\Desktop\\桌宠截图" }
}
```

## 消息历史（`messages.jsonl`）与接口

- 非聊天消息写在 `~/.dsh/dsh-pet/messages.jsonl`（一行一条 JSON：`ts/petId/kind/text/image?/shot?/action?`）；kind：`whisper` / `whisper-manual` / `glance-manual` / `broadcast` / `todo`。聊天回复仍只在 `memory.json`，不重复记。
- `GET /dsh-pet-7340/history?pet=&limit=&before=&q=`：合并 `memory.json` 聊天回复与 `messages.jsonl` 气泡消息（只读）。
- `GET /dsh-pet-7340/history?events=1&pet=&limit=`：只返回冒泡类消息（不含聊天回复），供「桌宠对话」时间线合并渲染；看屏幕记录带 `shot`（归档文件名）。
- `GET /dsh-pet-7340/glance-shot?name=<归档文件名>`：按归档文件名取回截图；只接受归档命名规则、拒绝路径穿越，目录取 `screen-watch.json` 的 `save.dir`；非法/不存在 404。
- `POST /dsh-pet-7340/glance?pet=&surface=`：手动看屏幕入口（图片经统一准入 `routes/image-admission.ts`）；睡着时拒绝（`sleeping`）；同宠物并发去重（`glance-busy`）；成功时先写 `pets.<id>.anim`（东张西望）再写 `say`（`anim:false`），并记一条 `glance-manual` 消息历史（带 `shot`）；不写对话记忆。

## 看屏幕时的动作与快捷键

- 每次看屏幕宿主在调用模型前先写 `pets.<id>.anim` 叶子，播放动作「东张西望」（常量 `GLANCE_ANIMATION`）。
- 看屏幕回话写 `say` 时显式带 `anim: false`，避免碎碎念随机动画顶掉刚播的动作。
- 如果自定义 `animations` 池里没有「东张西望」：只记一条 warn 日志、跳过动作，看屏幕照常。
- **悬停快捷键 `S`**：从原来的「截图到对话」改为「看屏幕」；桌面 helper 调 `glanceFromMenu()`（弹「让我看看…」→ 截宠物所在屏缩到 1280 → POST `/glance`），网页端抓帧提交 `/glance?surface=web`。
- 设置页「快捷键」卡：桌宠快捷键组的「截图 · S 键」改为「看屏幕 · S 键」（8 语言同步）；**全局 `Ctrl+Shift+S`「截图到对话」命令和对话弹窗里的截屏按钮保持原样**。

## 日志

`~/.dsh/dsh-pet/logs.txt`：

- `[dsh-pet] 看屏幕截图已存 <路径>`；
- `[dsh-pet] 看屏幕成功 pet=main，N 字`；
- `[warn] … 看屏幕失败 …`。

## 改了哪些文件（相对官方 0.4.15）

宿主：

- `src/host/glance.ts`（新）：手动看屏幕指令与 `GLANCE_ANIMATION` 常量；
- `src/host/glance-archive.ts`（新）：`archiveGlanceShot`（按 `save.*` 另存到工作区、重名加后缀）、`resolveGlanceArchivedFile`（回看取图）、`discardGlanceAttachment`（用完删除本次在 DSH 附件库的对象）；
- `src/host/message-history.ts`（新）：`messages.jsonl` 读写（`StoredPetMessage` 含 `shot`）；
- `src/host/screen-watch-config.ts`（新）：`screen-watch.json` 的 `save` 段解析（`enabled` / `dir`）；
- `src/host/routes/glance.ts`（新）：`POST /glance` 与 `GET /glance-shot`；`src/host/routes/image-admission.ts`（新）：从 `routes/chat.ts` 抽出的图片准入，`/chat` 与 `/glance` 共用；
- `src/host/routes/history.ts`（新）：`GET /history`（合并聊天 + 气泡，`events=1` 只取气泡）；
- `src/host/whisper.ts`：`WhisperRequest.image`，文本块后追加图片块；
- `src/host/plugin/chat-memory.ts`：`publishGlance`（看屏幕生成、写 `anim` + `say`、记消息历史）；碎碎念/看屏幕/投喂/待办接入 `message-history`；
- `src/host/routes/interaction.ts`、`src/host/plugin/todo-reminders.ts`、`src/host/index.ts`、`src/host/routes/{index,types,result,chat}.ts`：路由/依赖/消息记录接线；
- 测试：`glance.test.ts`、`glance-archive.test.ts`、`screen-watch-config.test.ts`、`routes/glance.test.ts`、`message-history.test.ts`、`routes/history.test.ts`、`chat-memory.test.ts`、`desktop-glance-hotkey.test.ts`、`chat-history-stamp.test.ts` 等。

桌面 helper：

- `runtime/electron-helper/sprite/menu.js`：菜单加「看屏幕」项（带 `S 键` 提示）与 `glanceFromMenu()`；
- `runtime/electron-helper/sprite/input.js`：悬停 `S` 改为 `glanceFromMenu()`（旧的截图快捷键方法移除）；
- `runtime/electron-helper/sprite/init.js` 注释同步；`runtime/electron-helper/shared-core.js` 由 `src/shared` 构建生成；
- `runtime/electron-helper/main.js` 保持上游原样（看屏幕仅由右键菜单 / `S` 键手动触发）。

共享层：

- `src/shared/menu/{catalog,types}.ts`：`glance` 项（仅桌面端）、标签「看屏幕」；
- `src/shared/chat/hotkey.ts`：`isGlanceHotkey` / `GLANCE_HOTKEY_HINT`；`src/shared/chat/capture.ts`、`encode.ts`：抓屏压缩参数选项；`src/shared/sleep-hotkey` 注释同步。

设置页 / 客户端：

- `src/client/settings/shortcuts-card.ts`：S 键行改为「看屏幕」；各语言同步 `shortcutRowGlance`；
- `src/client/pet/card/entry.ts`：悬停 S 触发看屏幕（网页端 `captureDisplayFrame` 抓帧 → `/glance?surface=web`）；
- `src/client/chat/{api,types,state,effects,view,view-message}.ts`、`panel-css.ts`：`fetchEvents` / `events` / `eventNode` / 合并渲染 / 看屏幕截图缩略图；
- 语言字典：`client/chat/locales/*`（`historyKind*`）、`client/settings/locales/*`（`shortcutRowGlance`）。

## 重新构建 / 安装 / 回滚

```powershell
cd "<本仓库目录>"
pnpm install --frozen-lockfile
pnpm run build
npm pack --ignore-scripts --pack-destination .
dsh plugin --profile web add "file:<本仓库目录>/dsh-pet-0.4.15-screenwatch.11.tgz"
# 完整重启 dsh web 生效（不是只刷新页面）
```

- 升级前建议备份 profile 里的 `node_modules\dsh-pet`、`package.json` 与 `pnpm-lock.yaml`。
- 回滚到官方 0.4.15：`dsh plugin --profile web add dsh-pet@0.4.15`，然后重启 `dsh web`。
- 以后 dsh-pet 升级：以新版本重新套本文件的改动（或把补丁合并到 fork），不要直接 `dsh plugin add dsh-pet@最新`，否则本地功能会被覆盖。

## 测试

全量 `pnpm test`：3463 项，3462 通过、1 跳过、0 失败；`pnpm run typecheck`、`pnpm run lint`、`pnpm run check:runtime`、`pnpm run build` 通过。
