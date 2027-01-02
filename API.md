# dsh-pet 对外 HTTP 接口一览

dsh-pet 的宿主半侧向 DSH 自己的 Web 服务注册了**一条前缀路由** `/dsh-pet-7340`，浏览器端、
桌面端、设置页与第三方插件全都访问同一份实现。本文只做**功能预览**（接口名 + 一句话），
完整契约——参数、响应体、字段含义、错误码与示例——见根目录的 [`openapi.yaml`](openapi.yaml)。

- **基址**：`http://127.0.0.1:<port>/dsh-pet-7340`，`<port>` 是 DSH Web 服务实际监听的端口
- **只监听 127.0.0.1，且没有鉴权**：任何能访问本机该端口的进程都能调用，请勿转发到公网

---

## 一、状态与实况

| 接口 | 功能 |
| --- | --- |
| `GET /dsh-pet-7340/state` | **轮询唯一数据源**：所有状态位都在这里，支持长轮询 |
| `GET /dsh-pet-7340/pose?pet=` | 读**桌面端**宠物的实况（位置 + 朝向） |
| `POST /dsh-pet-7340/pose/report?pet=` | 桌面渲染端上报实况（**内部通道**） |
| `POST /dsh-pet-7340/page-visible` | 渲染端上报页面是否可见（**内部通道**） |

`GET /state` 的结构、长轮询和版本号规则见下方 [state 详解](#state-详解)。

## 二、对话、气泡与记忆

| 接口 | 功能 |
| --- | --- |
| `POST /dsh-pet-7340/whisper?pet=` | 让桌宠**生成**一句碎碎念并写进气泡；周期触发可带 `kind=whisper` 标记来源 |
| `POST /dsh-pet-7340/broadcast?pet=` | **第三方投喂**（需锁）：把给定文本写进气泡 |
| `POST /dsh-pet-7340/bubble/clear?pet=` | **清空气泡**（需锁） |
| `GET /dsh-pet-7340/chat?pet=` | 读某只桌宠最近的对话记忆窗口 |
| `POST /dsh-pet-7340/chat?pet=` | 对桌宠说一句话并生成回复，同时写入对话记忆 |
| `DELETE /dsh-pet-7340/chat?pet=` | **删除对话记忆** |
| `GET /dsh-pet-7340/chat/memory` | 列出**已删宠物**残留的对话历史 |
| `DELETE /dsh-pet-7340/chat/memory` | 清空这些残留历史 |
| `GET /dsh-pet-7340/memory/providers` | 记忆实现目录（配置项 `main.memoryProvider` 的取值来源） |
| `GET /dsh-pet-7340/attachment?id=` | **取图**：把对话记忆里的附件换回图片 |

`POST /whisper` 的用图路线按配图开关与本次素材决定：带 `?image=` 时固定用指定那张并忽略截图；否则若有可用截图，
以截图为主要语境，同时开启 `whisperImageEnabled` 时把按 `chatImageLimit`
截断后的候选清单交给模型，由模型用 `[图:名称]` 选图，没有合适的不配图；没有可用截图时，只开配图就随机抽
一张，否则纯文本。可选 JSON 请求体 `{ "attachment": { "mediaType", "data" } }` 携带当前屏幕截图，图片准入与
`/chat` 相同；截图失败只记警告继续、不展示在气泡也不写进对话记忆。响应里的 `image` 是固定配图或模型选中的
表情包。

## 三、动画、动作与睡眠

| 接口 | 功能 |
| --- | --- |
| `POST /dsh-pet-7340/anim?pet=` | **点播动画**（需锁） |
| `GET /dsh-pet-7340/playback/{id}` | **播放回执**：查那次点播的真实状态 |
| `POST /dsh-pet-7340/playback/{id}/report` | 渲染端上报播放状态（**内部通道**） |
| `POST /dsh-pet-7340/position?pet=` | **位置控制**（需锁；可选 `anim` 播放移动动画，不传则不改动画） |
| `POST /dsh-pet-7340/throw?pet=` | **原生抛掷**（需锁） |
| `POST /dsh-pet-7340/sleep?pet=` | **让它睡下**（睡着期间拒绝打扰） |
| `POST /dsh-pet-7340/wake?pet=` | **叫醒**（幂等） |

## 四、占用锁

| 接口 | 功能 |
| --- | --- |
| `POST /dsh-pet-7340/lock?pet=` | **占用锁**：联动演出期间独占这只宠物 |
| `POST /dsh-pet-7340/lock/release?pet=` | **释放占用**（用户接管时由渲染端调） |

**锁占用期间，桌宠完全静止**：它自己不动、也不弹气泡——余额、碎碎念、工作状态这些全都让路。

标了「（需锁）」的接口，第三方调用时**必须带上 `?lock=<lockId>`**。锁就是给第三方用的：带上它，
才能保证这段时间归你控制，不被别的插件、也不被桌宠自己的事件打断。没带 → `lock-required`；
编号不对 → `lock-lost`（附 `cause`：过期 / 已释放 / 被用户抢走）。

两条边界：

- **没有锁时**：不传 `?lock=` 一切照旧；传了 `?lock=` 说明你以为自己还持有 → 回 `lock-lost`，
  `cause` 告诉你锁是怎么没的（过期 / 已释放 / 被用户抢走）；
- **用户优先**：用户拖一下宠物、或把它隐藏 / 关闭，锁会立刻被撤掉。`/whisper`、`/balance`、`/chat`
  是用户自己点的入口（右键菜单 / 斜杠命令），占用期间照常可用。

## 五、余额与环境

| 接口 | 功能 |
| --- | --- |
| `GET /dsh-pet-7340/balance/providers` | 余额服务商目录（配置项 `main.balanceProvider` 的取值来源） |
| `POST /dsh-pet-7340/balance` | 立即刷新一次余额并弹气泡（可带 `?provider=` 临时改用某一家服务商） |
| `POST /dsh-pet-7340/environment` | **查环境**：城市 + 天气 |

## 六、配置与运行控制

| 接口 | 功能 |
| --- | --- |
| `GET /dsh-pet-7340/config` | 读合并后的成品配置（内置默认 + 用户层） |
| `GET /dsh-pet-7340/config/defaults` | 读**内置默认**配置（不合并用户层） |
| `GET /dsh-pet-7340/config/meta` | 配置、日志与各类数据的落盘位置 |
| `GET /dsh-pet-7340/models` | 可用服务商与模型清单（与 DSH 模型选择器同源） |
| `PUT /dsh-pet-7340/config` | 保存用户层配置（白名单重建，手写的精调字段保留） |
| `POST /dsh-pet-7340/config` | 用内置默认整份覆盖，即「恢复默认」 |
| `POST /dsh-pet-7340/pet-display` | **改单只宠物的显示位置** |
| `POST /dsh-pet-7340/pet-config` | **按种类写回全部实例**（白名单重建） |
| `POST /dsh-pet-7340/reload` | 重载桌面端（按最新配置重建窗口） |
| `GET /dsh-pet-7340/quit` | 探测宿主是否允许退出（独立模式为 `true`，DSH 内桌面模式为 `false`） |
| `POST /dsh-pet-7340/quit` | 请求宿主退出；不支持时回 `unsupported` |

## 七、工作状态与第三方目标

| 接口 | 功能 |
| --- | --- |
| `POST /dsh-pet-7340/work-status` | **外部写入工作状态**（最后写入者生效） |
| `DELETE /dsh-pet-7340/work-status` | **清空外部槽**回空闲（幂等） |
| `GET /dsh-pet-7340/work-platforms` | **任务平台目录**：返回已注册的协议，按注册顺序（设置页选平台用） |
| `POST /dsh-pet-7340/open-work-target` | **打开第三方工作目标**：按 `protocol` 交给已注册处理器（参数 `{ protocol, id }`） |

`POST /work-status` 的 `id` 与 `protocol` 是第三方目标的成对字段：两个都省略时保留原目标，两个都传 `null` 或空串时清空；只传一个或一个为空另一个非空会返回 `bad-request`。DSH 原生状态的 `sessionId` 不变，`protocol` 为空。

`POST /open-work-target` 只调用 `protocol` 对应的第三方协议处理器；DSH 原生的会话切换与窗口唤起仍走下面的 `/focus-session`、`/focus-browser`、`/reveal`。

`GET /work-platforms` 返回 `{ ok: true, platforms: [...] }`，即当前已注册的 `protocol` 列表；不读配置，也不按宠物过滤。

## 八、窗口与会话跳转

| 接口 | 功能 |
| --- | --- |
| `POST /dsh-pet-7340/focus-session` | **跳会话**：让页面切到指定会话 |
| `POST /dsh-pet-7340/focus-browser` | **把浏览器窗口叫回前台**（Web 模式；平台能力受限） |
| `POST /dsh-pet-7340/reveal` | **把 DSH 窗口叫回前台**（**内部通道**） |

## 九、第三方菜单项

| 接口 | 功能 |
| --- | --- |
| `POST /dsh-pet-7340/menu/item` | **注册菜单项**（该 `owner` 的项整体覆盖） |
| `DELETE /dsh-pet-7340/menu/item?owner=` | **清除菜单项**（幂等） |
| `GET /dsh-pet-7340/menu/events?owner=&wait=` | **查询触发**（读取即清空，可长轮询） |
| `POST /dsh-pet-7340/menu/click` | 渲染端上报点击（**内部通道**） |

第三方菜单项统一收在右键菜单的**「更多」**下。`label` 在全部第三方项里唯一时直接平铺
（`更多 / 弹弓`）；`label` 重名时，每个 `owner` 在「更多」下各占一个子菜单（`更多 / owner / label`），
靠它区分同名项。宿主自己的菜单项固定，不参与重名判定。

## 十、语音

| 接口 | 功能 |
| --- | --- |
| `POST /dsh-pet-7340/voice/speak` | 合成并返回音频（命中缓存不再合成） |
| `POST /dsh-pet-7340/voice/hear` | 识别音频回文字 |
| `GET /dsh-pet-7340/voice/voices` | 音色目录（按 provider 分组） |
| `GET /dsh-pet-7340/voice/hear-providers` | 识别实现目录 |

## 十一、待办事项

| 接口 | 功能 |
| --- | --- |
| `GET /dsh-pet-7340/todos` | 读取待办清单（未完成在前） |
| `POST /dsh-pet-7340/todos` | 新建一条 |
| `PATCH /dsh-pet-7340/todos/{id}` | 修改一条（至少给一个字段） |
| `DELETE /dsh-pet-7340/todos/{id}` | 删除一条（幂等） |

- `GET /todos` 的每条待办会带一个 `noteCount`（关联的笔记篇数）。它由宿主与笔记清单 join 得出，不落盘；`POST` / `PATCH` 的响应里没有它。删除待办时会自动把关联的笔记解绑（笔记本身保留）。
- 数据落在 `$DSH_HOME/dsh-pet/todos.json`，一份用户级清单、不分宠物。

## 十二、笔记

| 接口 | 功能 |
| --- | --- |
| `GET /dsh-pet-7340/notes` | 读取笔记清单（含正文；置顶在前，其余按最近修改倒序） |
| `POST /dsh-pet-7340/notes` | 新建一篇（所有字段可选） |
| `PATCH /dsh-pet-7340/notes/{id}` | 修改一篇（至少给一个字段） |
| `DELETE /dsh-pet-7340/notes/{id}` | 删除一篇（幂等，物理删除无回收站） |

- 字段：`title`（trim 后 1–160 个码点，空输入回落「未命名笔记」）、`body`（Markdown 源码，不 trim，≤ 100 000 个码点）、`category`（单层自由文本，≤ 40 个码点，`null` = 未分类）、`isPinned`、`isArchived`、`todoId`（关联的待办，`null` = 未关联）。
- `PATCH` 里 `category` / `todoId` 显式传 `null`（或空串）表示清空，与「没传」区分开。
- `todoId` 必须指向存在的待办，否则回 `bad-request`；指向不存在时**不会**静默改成 `null`。
- 一次待办可以挂多篇笔记，一篇笔记最多挂一条待办。没有 `GET /notes/{id}`：正文随清单一次性返回。
- 请求体上限 1 MiB（待办是 16 KiB），因为正文可以很长。
- 数据落在 `$DSH_HOME/dsh-pet/notes.json`，与待办并列但各自一个文件。

## 十三、素材与头像

| 接口 | 功能 |
| --- | --- |
| `GET /dsh-pet-7340/thumb/{petId}/{file}` | 动画素材（按宠物归属） |
| `GET /dsh-pet-7340/font/{file}` | 字体文件 |
| `GET /dsh-pet-7340/pic/{file}` | 通知图标与表情包 |
| `GET /dsh-pet-7340/sound/list` | 可选点击音效文件名（内置在前，用户新增在后，同名只列一次） |
| `GET /dsh-pet-7340/sound/{file}` | 点击音效文件（用户目录优先，其次包内素材） |
| `GET /dsh-pet-7340/logo?root=` | 宠物头像（缺省回插件 logo） |
| `GET /dsh-pet-7340/character?root=` | **角色参考图**：按素材根回一张官方设定图 |
| `POST /dsh-pet-7340/pet-avatar?root=` | **上传头像**（内置 `main` 被拒） |
| `POST /dsh-pet-7340/anim-download` | **补齐缺失动画**：已齐全不下载，只补缺失且不覆盖已有同名文件 |

## 十四、独立模式（不打开 DSH）

不启动 DSH 时，同一份 `/dsh-pet-7340` 契约由本机服务提供，另外多出三个**挂在服务根上**的端点
（**不在 `/dsh-pet-7340` 前缀下**）：

| 接口 | 功能 |
| --- | --- |
| `GET /`、`GET /health` | 服务与插件信息 |
| `POST /shutdown` | 优雅停机 |

`/dsh-pet-7340` 下的端点形状不变，依赖 DSH 会话与账号的接口**明确降级**（结构化失败，不假装成功）：
`POST /whisper`、`POST /chat` 回 `reason: 'provider-missing'`；`POST /balance` 按配置
`main.balanceProvider` 查（空则跟随对话服务商），不可用时说明原因。

---

## state 详解

`GET /state` 是所有状态位的唯一出口，结构固定：

```jsonc
{
  "counter": 1755000000007,   // 整份 S 的版本号 = 最后一次写入的编号（顶层，不是叶子）
  "sections": {               // 全局段：所有端共享一份
    "balance": {…}, "workStatus": {…}, "notify": {…}, "config": {…}, "menu": {…}, "focusSession": {…}, "env": {…}
  },
  "pets": {                   // 每只宠物各自一份；键是宠物 id（可含点号，勿切分）
    "main": { "say": {…}, "anim": {…}, "position": {…}, "throw": {…}, "lock": {…}, "sleep": {…}, "whisper": {…} }
  }
}
```

每个 `{…}` 是一个叶子 `{ counter, data }`：**`counter` 变了就表示它更新了**（唯一判据）。

`pets.<id>.whisper` 是周期碎碎念的触发指令，`data` 为 `{ surface: "web" | "desktop" }`；
只有目标显示端收到后调用 `/whisper`（带 `kind=whisper`）。它是事件，首拉只记基线，不重放。

**长轮询**：`?since=<上次的顶层 counter>&timeout=<ms>`（成对必填，上限 10s）。有字段改变就
**立刻返回**，否则一直挂到 `timeout` 到点；返回体与不带参数时一样。

**前端在每个需要的地方各存一份 `counter`**：首拉只记基线不渲染，之后一样就不渲染、不一样就
渲染并更新——据此判断变了没有、要不要触发。

## 相关

- [`CORDIS.md`](CORDIS.md) —— 对外 Cordis 服务（客户端半侧，页面内 `ctx.get()`，不走网络）
- [`openapi.yaml`](openapi.yaml) —— 完整契约（OpenAPI 3.1，可直接导入 Swagger UI / Postman）
- [`tools/api-tester.html`](tools/api-tester.html) —— 桌宠控制台：扮演第三方消费方的示例页面，
  可直观试用上述接口（用 `node tools/api-tester.cjs` 启动，它会带上本地代理解决跨域）
