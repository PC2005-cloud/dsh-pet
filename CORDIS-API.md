# dsh-pet 对外 Cordis 接口一览

dsh-pet 提供两个 Cordis 服务：页面内的 `petApi7340`（浏览器半侧）与宿主进程内的同名服务（宿主半侧）。
同名但分属不同容器，互不可见——在页面里 `ctx.get()` 只拿到客户端那组，在宿主插件里只拿到宿主那组。
本文只做**功能预览**（成员 + 一句话），完整契约——参数、返回字段、边界与示例——见 [`CORDIS.md`](CORDIS.md)。

- **怎么拿**：`ctx.get('petApi7340')`；拿不到对应分组 = 你在另一半，或 dsh-pet 未启用 / 版本过旧
- **只读**：两个服务都不提供控制通道；让它说话、做动作、改配置仍走 HTTP（见 [`API.md`](API.md)）
- **零网络**：服务调用就是进程内函数调用，不占连接、不经过端口

---

## 一、客户端半侧（DSH web 页面内，只在该页面实例内有效）

| 成员 | 功能 |
| --- | --- |
| `pose(petId)` | 读一只宠物此刻的位置与朝向（视口归一化 0–1）；这一页没有它就回 `null` |
| `progress(petId)` | 读一只宠物此刻的播放进度：动画名、当前时间、总时长、是否暂停 / 缓冲 |
| `getState()` | 读本页最近一拍的 `/state` 全量快照（与 `GET /state` 同形）；首拍之前回 `null` |
| `menuEvents(owner)` | 取本页第三方菜单的点击结果（与 `GET /menu/events` 同形，**读取即消费**） |

## 二、宿主半侧（宿主插件进程内）

| 成员 | 功能 |
| --- | --- |
| `balance.register(def)` | 注册一个自定义余额服务商（`{ id, fetch }`）：`shape` 支持 `windows` / `money` / `points` / `custom`，最后一种是自己画节点树；宿主统一排期、统一渲染气泡 |
| `balance.list()` | 列出内置与已注册的余额服务商 id，用来确认注册是否生效 |
| `voice.register(def)` | 注册一个语音合成实现（`{ id, name, voices, format?, timeoutMs?, synthesize }`）：注册后出现在 `GET /voice/voices`；多实现并存，`id` 唯一，重复注册抛错不覆盖；`synthesize` 收 `{ text, voice, rate, signal }` 回音频字节 |
| `voice.list()` | 列出全部实现与音色（`{ providers: [{ id, name, voices }] }`），与 `GET /voice/voices` 同源 |
| `speech.register(def)` | 注册一个语音识别实现（`{ id, name, timeoutMs?, transcribe }`）：注册后出现在 `GET /voice/hear-providers`；多实现并存，`id` 唯一，重复注册抛错不覆盖；`transcribe` 收 `{ audio, signal }` 回文字 |
| `speech.list()` | 列出全部识别实现（`{ providers: [{ id, name }] }`），与 `GET /voice/hear-providers` 同源 |
| `memory.register(def)` | 注册一个第三方对话实现（`{ id, name, timeoutMs?, recall?, capture?, generate? }`）：`recall` 在生成前返回整个请求体（`undefined` = 本轮不介入），`generate` 接管回复生成（失败不回落内置），`capture` 在落盘后收这一轮；多实现并存，配置里写哪个 `id` 就走哪个 |
| `memory.list()` | 列出全部实现（`{ providers: [{ id, name }] }`），内置的 `native` 恒在首位 |
| `memory.resolve(id)` | 按 id 取已注册的实现实例（未注册回落 `native`，要比对 `provider.id` 确认），用来在自己的实现里复用别人的能力，例如对话前先让内置 powercontext 召回一次 |

---

## 相关

- [`CORDIS.md`](CORDIS.md) —— 完整契约：参数、返回字段、边界与示例
- [`API.md`](API.md) / [`openapi.yaml`](openapi.yaml) —— 同一个插件的 HTTP 一侧
- [`tools/cordis-probe`](tools/cordis-probe/README.md) —— 同页第三方插件的示例：自动列出 dsh-pet 的服务与成员，可直接调用
