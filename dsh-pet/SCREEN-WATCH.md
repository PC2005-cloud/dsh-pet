# dsh-pet 二创改版：看屏幕 + 对话流并入冒泡消息 + 看屏幕动作 + S 键看屏幕 + 回复配截图（0.4.15-screenwatch.10）

在官方 [dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 0.4.15 上做的功能：**自动偷瞄屏幕** + 主人主动的 **右键「看屏幕」**。
原有碎碎念、对话、动画、余额等行为不变。构建与安装见下文「重新构建 / 安装 / 回滚」。

## 移除 7 天自动清理（0.4.15-screenwatch.10）

- 删除截图归档的自动过期清理：`glance-archive.ts` 不再有 `pruneGlanceArchive`，`archiveGlanceShot` 不再按时间删旧图（返回值去掉 `pruned`）；`screen-watch-config.ts` 的 `ScreenWatchSaveConfig` / 默认值 / 解析去掉 `save.maxDays`（旧配置里残留的 `maxDays` 直接忽略）。
- 截图保留规则：归档截图会一直留在 `save.dir`（默认 `~/Desktop/桌宠截图/`）直到主人手动删除；`save.enabled=false` 仍可关闭归档。
- 日志不再有「清理过期 N 张」；`routes/glance.ts` 只记「看屏幕截图已存 <路径>」。
- 测试同步：`glance-archive.test.ts` 改为验证旧归档不被删除、`maxDays` 被忽略；`screen-watch-config.test.ts` 不再期待默认配置含 `maxDays`；`routes/glance.test.ts` 的配置夹具去掉 `maxDays`。

## 看屏幕回复在「桌宠对话」里带截图（0.4.15-screenwatch.9）

- 数据：`archiveGlanceShot` 返回值新增 `name`（归档文件名）；`routes/glance.ts` 把 `name` 作为 `publishGlance(petId, image, trigger, shot?)` 第四个参数传入；`plugin/chat-memory.ts` 写 `messages.jsonl` 时在 `glance-auto` / `glance-manual` 记录上带 `shot: <归档文件名>`（`message-history.ts` 的 `StoredPetMessage.shot` + 校验）。`save.enabled=false` 或归档失败时没有 `shot`，历史只记文字。`/history` 原样把 `shot` 带出。
- 取图端点：新增 `GET /dsh-pet-7340/glance-shot?name=<归档文件名>`（在 `handleGlanceRoutes` 里处理）：只接受 `glance-archive.ts` 的归档命名（`<日期>_<时分秒>[-序号]_<auto|manual>.<ext>`），拒绝带路径的名字；目录取 `screen-watch.json` 的 `save.dir`（缺省工作区 `桌宠截图`），返回图片文件；非法/不存在 → 404，非 GET → 405。关掉 `save.enabled` 后旧图仍可回看。
- 对话面板：`ChatEvent` 增加 `shot?`，`fetchEvents` 解析；`api.ts` 新增 `glanceShotUrl(name)`；`messageNode` 支持显式 `imageUrl`，`eventNode` 对带 `shot` 的看屏幕回复在气泡文字下方显示截图缩略图（与聊天图片同款，点开走 `ImageLightbox` 大图）。冒泡消息里的截图缩略图限制沿用 `.pet-chat-img`（220×180）。
- 注意：v10 起截图不再自动清理；若手动删掉归档文件，旧看屏幕回复的缩略图会取不到（404）。
- 测试：`glance-archive.test.ts`（`name` + `resolveGlanceArchivedFile` 合法/穿越/不存在/关开关）、`routes/glance.test.ts`（`shot` 传给 `publishGlance`、GET `/glance-shot` 200/404/405）、`chat-memory.test.ts`（记录 `shot`）、`message-history.test.ts`（`shot` 校验）、`routes/history.test.ts`（返回 `shot`）、`client/chat/api.test.ts`（`fetchEvents` 解析 `shot`、`glanceShotUrl`）、`client/chat/view-message.test.ts`（缩略图 + 点开大图）。
- 兼容：旧版本留下的看屏幕记录没有 `shot`，不会显示缩略图；可按时间手工在 `messages.jsonl` 对应行的 `shot` 字段补上归档文件名（`glance-archive` 的命名规则由当前代码生成）。

## 右键菜单「看屏幕」补上 S 键提示（0.4.15-screenwatch.8）

- `runtime/electron-helper/sprite/menu.js`：桌面右键菜单的「看屏幕」项加 `hint: S.GLANCE_HOTKEY_HINT`，菜单右侧显示 `S 键`（与「对话 L 键」「睡觉 Z 键」「指定位置 G 键」同一套提示）；文案取共享常量，不写死第二份。
- 测试：`src/host/desktop-glance-hotkey.test.ts` 增加菜单接线断言（`label: S.MENU_LABELS.glance, action: 'glance', hint: S.GLANCE_HOTKEY_HINT`）。
- 另外顺手修了两条跨年敏感的旧测试（`src/host/chat-history-stamp.test.ts`）：50 小时前的消息在元旦凌晨会落到去年、前缀带年份；跨年测试取 23:00 避开 30 分钟阈值。产品逻辑没改。

## S 键改为「看屏幕」（0.4.15-screenwatch.7）

- 桌宠悬停快捷键裸按 `S` 不再「截图到对话」，改为触发「看屏幕」（与右键菜单同一套看屏幕流程）：
  - 桌面 helper：`runtime/electron-helper/sprite/input.js` 命中 `S` 改为调 `glanceFromMenu()`（先弹「让我看看…」→ 截宠物所在屏并缩到长边 1280 JPEG → `POST /glance?trigger=manual` → 评论气泡）；旧的 `screenshotFromShortcut` 已删除。
  - 网页端：`src/client/pet/card/entry.ts` 命中 `S` 调 `captureDisplayFrame({ maxSide: 1280, qualities: [0.68, 0.55] })`（浏览器会弹系统屏幕共享选择器）→ `POST /glance?pet=…&surface=web&trigger=manual`；抓屏取消/失败只打 `console.warn`，不再打开对话弹窗。`shared/chat/capture.ts` 的 `captureDisplayFrame` 新增可选 `maxSide` / `qualities`，`encodeCanvas` 可传自定义质量阶梯；缺省行为不变。
  - 共享判据改名：`isCaptureHotkey` → `isGlanceHotkey`、`CAPTURE_HOTKEY_HINT` → `GLANCE_HOTKEY_HINT`（文案仍是 `S 键`）；`sleep-hotkey` 相关注释同步。
- 设置页「快捷键」卡：桌宠快捷键组原本的「截图 · S 键」一行改为「看屏幕 · S 键」（新增 `shortcutRowGlance` 文案，8 个语言齐全）；**全局快捷键组的 `Ctrl+Shift+S`「截图」保留不动**（DSH 全局命令「截图到对话」），对话弹窗里的截屏按钮也保留。
- 测试：更新 `shared/chat/hotkey.test.ts`、`settings/shortcuts-card.test.ts` 与 helper 桩；新增 `src/host/desktop-glance-hotkey.test.ts`（桌面 S 调 `glanceFromMenu`、不调旧截图、未悬停不触发）。

## 看屏幕时播放「东张西望」（0.4.15-screenwatch.6）

- 每次看屏幕（自动偷瞄 / 右键手动）宿主 `publishGlance` 在调用模型生成前先写 `pets.<id>.anim` 叶子：`{ name: '东张西望', playbackId }`（`playback.create` 记一次播放，动作名常量 `GLANCE_ANIMATION` 在 `src/host/glance.ts`）。等模型回话那几秒她就在张望；自动偷瞄模型回 `[SKIP]` 时也照演，只是不弹气泡。
- 看屏回话写 `say` 时显式带 `anim: false`，气泡不联动 `events.whisper` 随机碎碎念动画，避免把刚播的「东张西望」顶掉。
- 动画池里没有「东张西望」（自定义条目覆盖了 `animations` 且不含它）→ 只记一条 warn 日志、跳过动作，看屏幕照常。
- 改动文件：`src/host/glance.ts`（常量）、`src/host/plugin/chat-memory.ts`（`publishGlance` 写 anim 叶子 + say 带 `anim:false`）、`src/host/chat-memory.test.ts`（3 条新测试）。

## 冒泡消息并入「桌宠对话」（0.4.15-screenwatch.5）

- **不新增标签页**：DSH 右侧栏原有的「桌宠对话」面板里，除了聊天问答，现在也按时间穿插鲸鱼娘主动说的话：
  - 碎碎念（自动/手动）、看屏幕（自动/手动）、第三方投喂、待办提醒。
  - 每条用和聊天回复一样的头像 + 气泡渲染，气泡下方有种类小标签（碎碎念 / 看屏幕·自动 / 看屏幕·手动 / 投喂 / 待办提醒）与时间；配图（表情包名）照常显示，可点开大图。
  - 梦话不进入对话流（一分钟一条会刷屏），也不再记入消息历史。
- 排序与分页：聊天轮和冒泡消息按时间（ts）合并升序；冒泡消息不单独分页——有「加载更早」没放出的更早聊天轮时，早于当前窗口第一轮的冒泡先隐藏，点「加载更早」一起放出。记忆分界线仍只按聊天轮定位。冒泡消息不参与多选/删除，也不能点播语音。
- 存储：非聊天消息写在 `~\.dsh\dsh-pet\messages.jsonl`（一行一条 JSON：`ts/petId/kind/text/image/action`）；聊天回复仍只在 `memory.json`，不重复记。文件可手动查看/删除（删了只是冒泡历史清空，不影响聊天记录）。写失败只记日志，不影响她说话本身。
- 接口：`GET /dsh-pet-7340/history?events=1&pet=&limit=` → `{ ok:true, messages:[{ts,petId,kind,text,image?}], hasMore }`，只返回冒泡类消息（不含聊天回复与梦话，最多 300 条，升序）。不带 `events=1` 时仍是原来的合并列表（`pet/limit/before/q` 全部保留）。
- 记录接入点：`plugin/chat-memory.ts`（碎碎念、看屏幕；不再记梦话）、`routes/interaction.ts`（投喂）、`plugin/todo-reminders.ts`（待办提醒）。
- 前端：`client/chat/api.ts` 新增 `fetchEvents`（`/history?events=1`）；`client/chat/types.ts` 的 `PanelData` 增加 `events`；`state.ts` 的 `reload` 并行拉聊天与冒泡、`pickPet` 清空；`effects.ts` 贴底滚动同时看两者；`view-message.ts` 新增 `eventNode`；`view.ts` 合并渲染；`panel-css.ts` 新增 `.pet-chat-event*` 样式；8 个语言字典只留 5 个 `historyKind*` 键。v4 曾注册的第二个右侧栏标签「会话历史」（`src/client/history/*`、`registerPetHistoryTab`）已整体移除。

## 怎么用

- **主动看屏幕**：右键桌宠 → 菜单里「碎碎念」下面新增 **「看屏幕」**。点击后先出现「让我看看…」，几秒后换成她的评论（气泡与碎碎念同一条链路）。她睡着时不会看（要先叫醒）。
- **窥屏模式开关**：DSH 设置 → 桌宠插件设置页 →「全局开关」下面的 **「窥屏模式」卡** →「自动窥屏」勾选框。切换即保存（GET/POST `/dsh-pet-7340/screen-watch`，写 `screen-watch.json` 的 `auto.enabled`），不用点页面底部的「保存」；关掉只停自动偷瞄，右键「看屏幕」仍可手动用。
- **自动偷瞄**：每 10–20 分钟随机一次；只截宠物所在那块屏；缩到长边 1280 的 JPEG。默认：
  - 00:00–07:00 安静，不看；
  - 锁屏、或键鼠空闲超过 300 秒（人不在）不看；
  - 画面和上次看时一样，不看；
  - **桌宠在睡觉，不看**：helper 截屏前先查宿主 `/state` 的 `pets.<id>.sleep`，睡着就整轮跳过（连截屏都不做）；宿主 `/glance` 侧再拦一次。手动「看屏幕」在她睡着时同样不看（菜单会按睡觉拒绝，宿主路由也回 `sleeping`），不会叫醒她——要先叫醒再看。
  - 模型觉得没什么可说时只回 `[SKIP]`，保持安静。
- 自动偷瞄不会写进桌宠的聊天记录（与对话记忆分开）；手动「看屏幕」也不写。
- **截图存哪**：每次看屏幕（自动 / 手动）都会把截图另存一份到 **`~/Desktop/桌宠截图/`**（Windows 即 `%USERPROFILE%\Desktop\桌宠截图\`），文件名 `<日期>_<时分秒>_<auto|manual>.jpg`（重名自动加 `-2`）。截图**不会自动清理**，会一直保留到主人手动删除；目录里的其它文件不碰。设置项在 `screen-watch.json` 的 `save` 段：`enabled`（关掉就不另存）、`dir`（换目录）。
- **DSH 附件库那份**：模型读完这一帧就没用了，`/glance` 在生成结束（无论成功/SKIP/失败）后会把本次落在 `~\.dsh\attachments\v1\objects\...` 的对象删掉，不再靠 DSH 的“永不删除”越积越多；对话/聊天里的截图（走 `/chat`）不受影响。注意附件库按内容哈希去重，若同一字节恰好已被别的会话附件引用（屏幕截图几乎不会）那一份也会失效。
- **隐私**：截图仍会发给当前对话模型（`deepseek-flash`）；不想自动看就把设置页「自动窥屏」关掉（或 `auto.enabled=false`），不想在工作区留副本就设 `save.enabled=false`。

## 配置：`~\.dsh\dsh-pet\screen-watch.json`

每个自动周期重新读，改完不用重启 DSH（`enabled` 改回 `true` 最多 1 分钟生效）。设置页的「窥屏模式」开关写的就是这里的 `auto.enabled`，只改这一个字段、其它自定义项保留；配置文件 JSON 写坏时 helper 按关闭处理（不窥屏）。

```json
{
  "auto": {
    "enabled": true,
    "minIntervalMinutes": 10,
    "maxIntervalMinutes": 20,
    "quietStart": "00:00",
    "quietEnd": "07:00",
    "maxIdleSeconds": 300,
    "skipWhenUnchanged": true
  },
  "capture": { "maxWidth": 1280, "jpegQuality": 65 },
  "save": { "enabled": true, "dir": "C:\\Users\\<你的用户名>\\Desktop\\桌宠截图" }
}
```

- `maxIdleSeconds: 0` = 不按空闲时间跳过（仍会检查锁屏）。
- 安静时段支持跨零点（如 `23:00`–`07:00`）；起止相同 = 不启用。
- 手动「看屏幕」不受安静时段、空闲、画面是否变化限制；但**睡着时同样不看**。
- 截图归档不会自动清理（旧配置里的 `maxDays` 字段会被忽略）；DSH 附件库那份与它无关（用完即删）。

## 日志

`~\.dsh\dsh-pet\logs.txt` 里看：

- `[dsh-pet screen-watch] 自动看屏幕已启用（配置：…）` —— helper 启动时；
- `[dsh-pet screen-watch] 本次跳过：…` / `宠物 main 看了一眼（1280×720，xxxKB）→ …`；
- `[dsh-pet] 看屏幕成功 pet=main trigger=manual|auto，N 字`；
- `[dsh-pet] 看屏幕跳过 pet=main（模型回 SKIP）`；
- `[warn] … 看屏幕失败 …`。

## 改了哪些文件（相对官方 0.4.15）

宿主：
- `src/host/glance.ts`（新）：触发类型、自动/手动指令、`[SKIP]` 判定；
- `src/host/whisper.ts`：`WhisperRequest.image`，文本块后追加图片块；
- `src/host/plugin/chat-memory.ts`：`publishGlance`（用内置 `generateWhisper`，不写对话记忆，成功写 `pets.<id>.say`）；
- `src/host/routes/glance.ts`（新）：`POST /dsh-pet-7340/glance?pet=&surface=&trigger=auto|manual`；auto/manual 睡着都拒绝（回 `sleeping`，不叫醒）；同宠物并发去重（`glance-busy`）；
- `src/host/glance-archive.ts`（新）：`archiveGlanceShot`（按 `save.*` 另存到工作区、重名加后缀；不做自动清理）、`resolveGlanceArchivedFile`（取回归档图）、`discardGlanceAttachment`（用完删除本次在 DSH 附件库的对象）；`routes/glance.ts` 在准入后归档、在 `finally` 里清理附件；`routes/image-admission.ts` 额外带回原始字节供归档；
- `src/host/screen-watch-config.ts`（新）+ `src/host/routes/screen-watch.ts`（新）：`GET/POST /dsh-pet-7340/screen-watch` 读写 `screen-watch.json` 的 `auto.enabled`（原子写、保留其它字段）；
- `src/host/routes/image-admission.ts`（新）：从 `routes/chat.ts` 抽出的图片准入，`/chat` 与 `/glance` 共用；
- `src/host/routes/{index,types,result}.ts`：挂路由、加 `publishGlance` 依赖、加 `glance-busy` reason。

桌面 helper：
- `runtime/electron-helper/sprite/menu.js`：菜单加「看屏幕」项、点击后 `glanceFromMenu()`（截屏 → canvas 缩到 1280 → POST /glance manual → 失败弹提示）；
- `runtime/electron-helper/main/screen-watch.js`（新）：自动偷瞄定时器；截屏前先 GET `/state` 查睡觉叶子（睡着不截、查不到也不截）；配置 JSON 坏掉按关闭；
- `runtime/electron-helper/main.js`：`app.whenReady` 里、`petWindows.create()` 之后启动 `startScreenWatch`。

共享菜单：
- `src/shared/menu/{catalog,types,tree}.ts`：`glance` 项目（仅桌面端）、标签「看屏幕」；不在睡觉放行名单里（睡着时按睡觉拒绝）。

设置页：
- `src/client/settings/screen-watch-card.ts`（新）+ `src/client/settings.ts`：在「全局开关」卡下面渲染「窥屏模式」卡（进页面 GET，勾选即 POST，自带保存/失败提示，不随「保存」提交）；
- `src/client/settings/locales/{zh,en,ja,es,fr,de,ru,pt}.ts`：新增 8 个 `screenWatch*` 文案键。
- 重新生成：`lib/*`（tsdown）、`runtime/electron-helper/shared-core.js`（rolldown）、`lib/types`。

测试：
- `src/host/glance.test.ts`、`src/host/routes/glance.test.ts`、`src/host/glance-archive.test.ts`、`src/host/screen-watch-config.test.ts`、`src/host/routes/screen-watch.test.ts`、`src/client/settings/screen-watch-card.test.ts`、`src/host/message-history.test.ts`、`src/host/routes/history.test.ts`、`src/client/chat/view.test.ts`、`src/client/chat/view-message.test.ts`、`src/client/chat/api.test.ts`；
- 全量 `pnpm test`：3479 项，3478 通过、1 跳过、0 失败；`pnpm run typecheck`、`pnpm run lint`、`pnpm run check:runtime` 通过；假 Electron 模拟：睡着时只有 GET /state、不截屏不发 glance，醒来后才发。

## 重新构建 / 安装 / 回滚

```powershell
cd "<本仓库目录>"
pnpm install --frozen-lockfile
pnpm run build
npm pack --ignore-scripts --pack-destination .
dsh plugin --profile web add "file:<本仓库目录>/dsh-pet-0.4.15-screenwatch.10.tgz"
# 完整重启 dsh web 生效（不是只刷新页面）
```

- 升级前建议备份 profile 里的 `node_modules\dsh-pet`、`package.json` 与 `pnpm-lock.yaml`。
- 回滚到官方 0.4.15：`dsh plugin --profile web add dsh-pet@0.4.15`，然后重启 `dsh web`。
- 以后 dsh-pet 升级：以新版本重新套本文件的改动（或把补丁合并到 fork），不要直接 `dsh plugin add dsh-pet@最新`，否则本地功能会被覆盖。
