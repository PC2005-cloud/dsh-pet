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
| `pose(petId)` | 读一只宠物此刻的位置与朝向 |
| `progress(petId)` | 读一只宠物此刻的播放进度（动画名、进度、是否暂停） |
| `getState()` | 读本页最近一拍的 `/state` 全量快照 |
| `menuEvents(owner)` | 取本页第三方菜单的点击结果（读取即消费） |

## 二、宿主半侧（宿主插件进程内）

| 成员 | 功能 |
| --- | --- |
| `balance.register(def)` | 注册一个余额服务商 |
| `balance.list()` | 列出全部余额服务商 |
| `voice.register(def)` | 注册一个语音合成实现 |
| `voice.list()` | 列出全部合成实现与音色 |
| `speech.register(def)` | 注册一个语音识别实现 |
| `speech.list()` | 列出全部识别实现 |
| `memory.register(def)` | 注册一个对话与碎碎念实现 |
| `memory.list()` | 列出全部记忆实现 |
| `memory.resolve(id)` | 按 id 取已注册的实现实例（未注册回落内置） |
| `openWorkTarget.register(def)` | 注册一个第三方工作目标协议处理器 |
| `openWorkTarget.list()` | 列出已注册的第三方协议标识 |

---

## 相关

- [`CORDIS.md`](CORDIS.md) —— 完整契约：参数、返回字段、边界与示例
- [`API.md`](API.md) / [`openapi.yaml`](openapi.yaml) —— 同一个插件的 HTTP 一侧
- [`tools/cordis-probe`](tools/cordis-probe/README.md) —— 同页第三方插件的示例：自动列出 dsh-pet 的服务与成员，可直接调用
