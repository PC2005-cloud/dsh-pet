# dsh-cordis-probe

仓库级测试插件：模拟第三方消费者，把 `petApi7340` 宿侧四个分组的 mock 实现全部装上。

| 半侧 | 职责 |
|---|---|
| 客户端 | 页面右下角面板，列出 dsh-pet 的服务并调用（`ctx.get`，零请求） |
| 宿主 | 装上即注册：五个余额服务商、一个 mock 语音合成、一个 mock 识别、一个 mock 对话（召回 + 生成 + 接收 + 碎碎念生成） |

## 安装

DSH 设置 →「添加插件」→ 填本目录绝对路径，重启 `dsh web`。

## 没有开关

装上就注册，想停用就禁用插件。但**注册不等于生效**：

| 分组 | 怎么让它真正接管 |
|---|---|
| `balance` | 设置页选中任一 `mock-*` 服务商，再触发一次余额刷新 |
| `voice` | 设置页选中「Mock 提示音」（限定音色 `mock-tone/tone`） |
| `speech` | 设置页选中「Mock 识别」 |
| `memory` | 设置页「记忆实现」选中「Mock 对话」（或配置里写 `memory.provider: "mock-memory"`） |

`memory` 这一组同时挂了四个环节：`generate` 接管回复生成、`recall` 注入上一轮、`capture` 收下这一轮、`whisper` 接管碎碎念生成。

## 文件

| 文件 | 作用 |
|---|---|
| `lib/client.js` | 服务清单面板 |
| `lib/index.js` | 宿主半侧：模型目录与路由、四个分组的注册 |
| `lib/mock-balance.js` | 五个 mock 服务商的数据：3 种内置形态 + 2 个自定义多页（4 页 / 3 页） |
| `lib/mock-adapter.js` | 让 mock 服务商出现在模型选择器里 |
| `lib/mock-voice.js` | mock 合成：不论文本与音色，一律返回一段内置提示音（0.3 秒 660Hz） |
| `lib/mock-speech.js` | mock 识别：不看音频，一律回「mock 识别：收到 N 字节」 |
| `lib/mock-memory.js` | mock 对话：生成带 `[MOCK-GENERATE]`、召回带 `[MOCK-RECALL-OK]`、碎碎念带 `[MOCK-WHISPER]`、每只宠物存最近 5 轮 |

## 怎么验证各分组生效

### 语音合成

设置页选中「Mock 提示音」后，让桌宠说一句，会听到一声「嘀」。

### 语音识别

设置页选中「Mock 识别」后，发一段语音，回来「mock 识别：收到 N 字节」。字节数是为了验证音频真的穿过了 base64 与 HTTP：发一段 121 KB 的 WAV，回「收到 121388 字节」就说明整条链路通到了宿主。

### 对话

设置页选中「Mock 对话」后：

1. 随便聊一句，回复应以 `[MOCK-GENERATE]` 开头——**模型完全没参与**，这一轮由 mock 生成；
2. 再发一句带「记得 / 上次」的话，回复里能看到「上次你说过：…」和 `[MOCK-RECALL-OK]`——`recall` 改写了本轮输入，`capture` 也收下了上一轮。

这两个标记都是 mock 自己写的，原生生成产生不了它们，所以看到即证明接管成功。

### 碎碎念

设置页选中「Mock 对话」后，手动触发一次碎碎念（或等自动周期）：

1. 气泡文字应以 `[MOCK-WHISPER]` 开头，并带上 `pet=<宠物 id> kind=<manual 或 whisper>`；
2. 如果这一句有配图，文字末尾会带 `meme=<配图名>`，配图本身仍由核心显示；
3. 气泡没有经过模型生成。看到这个标记就说明 `whisper` 节点正在接管，没有回落到内置碎碎念生成。

其中 `kind=manual` 表示右键、命令或 HTTP 手动触发，`kind=whisper` 表示自动周期触发。梦话不经过这个节点，仍会使用内置生成。

## 余额 mock 一览

| provider id | 形态 | 气泡内容 |
|---|---|---|
| `mock-windows` | windows | 三窗口用量（5h / 周 / 月），最紧迫的是月窗口 |
| `mock-money` | money | 双币种余额 + 峰谷装饰 |
| `mock-points` | points | 积分 800 / 1000 |
| `mock-custom-kinds` | custom（4 页） | 用节点树复刻「窗口 / 金额 / 积分」三页 + 一页三者汇总 |
| `mock-custom-fancy` | custom（3 页） | 多模型余量、钱包构成（含 PRO 角标）、用量统计格 |

自定义服务商的气泡**点击循环切页**（末页回第一页），`percent` 字段驱动档位动画。
