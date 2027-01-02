# dsh-pet 对外 Cordis 服务

同名服务 `petApi7340` 在两半各有一份，分属不同容器（宿主进程 / DSH web 页面），互不可见。

本文是**完整契约**（参数、返回字段、边界与示例）；只要成员的一句话预览，见 [`CORDIS-API.md`](CORDIS-API.md)。

```js
ctx.get('petApi7340')
```

拿不到对应分组 = 你在另一半，或 dsh-pet 未启用 / 版本过旧。

## 客户端半侧（DSH web 页面内，只在该页面内有效）

入口返回 `{ getState, menuEvents, pose, progress }`。

### pose

**参数**

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `petId` | string | 宠物 id |

**返回**：`{ x, y, facing } \| null`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `x` | number | 中心点横坐标，视口归一化 0–1 |
| `y` | number | 中心点纵坐标，视口归一化 0–1 |
| `facing` | `left` \| `right` | 朝向 |

`null`：这一页没有这只宠物。

```js
ctx.get('petApi7340').pose('main');
// { x: 0.8467, y: 0.2438, facing: 'left' }
```

### progress

**参数**

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `petId` | string | 宠物 id |

**返回**：`{ playbackId, anim, currentTime, duration, paused, buffering } \| null`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `playbackId` | `string \| null` | 本次播放编号；自播动画（随机走位 / 点击 / 碎碎念…）为 `null` |
| `anim` | string | 当前动画：池内动作给名字（`walk`），`url` 点播给该地址 |
| `currentTime` | number | 当前播放位置，秒 |
| `duration` | number | 视频总长，秒；元数据未就绪时为 `0` |
| `paused` | boolean | 是否暂停；播完也是 `true` |
| `buffering` | boolean | 是否在缓冲（`readyState < 3` 或正在 seek） |

`null`：这一页没有这只宠物。

```js
ctx.get('petApi7340').progress('main');
// { playbackId: 'pb_1755...', anim: 'walk', currentTime: 3.42, duration: 10.09, paused: false, buffering: false }
```

### getState

**参数**：无。

**返回**：`PollState | null` —— 本页最近一拍的轮询状态，与 `GET /state` 的响应体同形；`/state` 首拍还没回来时为 `null`。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `counter` | number | 整份状态的版本号；任意叶子被写入都递增 |
| `sections` | `Record<SectionName, StateLeaf>` | 全局段：`balance` / `workStatus` / `notify` / `config` / `menu` |
| `pets` | `Record<petId, Record<PetLeafName, StateLeaf>>` | 每只宠物的叶子：`say` / `anim` / `position` / `throw` / `lock` / `sleep` / `whisper` |

每个叶子都是 `{ counter, data }`：`counter` 变了就说明这一项变过，`data` 是它当前的值（`null` = 还没写过）。

使用要点：

- 返回的是**快照引用**，只读；改它会影响宠物页自己的渲染。
- 每拍整包替换，所以拿在手里的旧对象不会被后续写入改掉。
- 首拍之前是 `null`；页面级数据，别的标签页读不到。
- 零请求：读的是内存，可以在渲染或 `requestAnimationFrame` 里按需读。

```js
const s = ctx.get('petApi7340').getState();
if (s) {
  console.log('版本', s.counter, '这只宠物最近说：', s.pets.main?.say?.data);
}
```

### menuEvents

**参数**

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `owner` | string | 注册菜单项时用的 owner |

**返回**：与 `GET /menu/events` 的响应体同形。

| 形态 | 内容 |
| --- | --- |
| 成功 | `{ ok: true, events: Record<label, petId \| null> }` |
| 未知 owner | `{ ok: false, reason: 'unknown-owner' }` |

`events` 覆盖本页可见的全部菜单项：值是 `petId` 表示这一项被点过（点在哪只宠物上），`null` 表示没被点过。

**读取即消费**：读走后所有标记清回 `null`，下一次读到的是之后的新点击；连续点同一条只留最后一次。这个 owner 在本页没有可见项（没注册、已清除，或只注册给 `desktop`）时回 `unknown-owner`。

```js
const res = ctx.get('petApi7340').menuEvents('my-plugin');
if (res.ok) {
  for (const [label, petId] of Object.entries(res.events)) {
    if (petId !== null) console.log(label, '被点了，点在', petId);
  }
}
```

## 宿主半侧（宿主插件进程内）

入口返回 `{ balance, voice }`。

### balance.register

第三方插件注册自己的余额查询。宿主不再为每家服务商改代码。

**参数**

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 服务商 id，小写 kebab-case，必须与 DSH 报告的 provider 一致 |
| `name` | string | 展示名，设置页下拉里的文字 |
| `credential` | `{ mode: 'ref', ref }` \| `{ mode: 'none' }` | 可选。声明 `ref`：宿主按这个名字解析出一把 API Key 交给 `fetch`；声明 `none`：宿主交给 `fetch` 一个 `resolveAccount()`，由它去问 DSH 账号服务。不声明则 `fetch` 只拿到 `provider` |
| `timeoutMs` | number | 可选，单次查询超时（ms），缺省 20000 |
| `fetch` | function | 取数；入参 `{ provider, key, resolveAccount? }`，后两者取决于上面声明的 `credential` |

**返回**：`() => void`，注销函数。配合 `ctx.effect` 使用，插件卸载时自动注销。

**抛错**：`TypeError` —— `id` 非法或已被注册、`name` 为空、`fetch` 不是函数、`credential` 形态非法、
`timeoutMs` 不是正数。四个内置服务商在插件启动时先登记，各自的 id 已被占用。

**`fetch` 返回**：`ok` 恒为 `true`，失败一律 `throw`（宿主统一落成 `fetch-error`）。

| shape | data |
| --- | --- |
| `windows` | `{ monthly, rolling?, weekly?, *CapUsd?, *ResetsAt?, rollingLabel? }` |
| `money` | `{ wallets: [{ currency, total, granted, toppedUp, fullBalance? }], tier? }` |
| `points` | `{ unit, total, full? }` |
| `custom` | 节点树：`{ views: CustomNode[], percent? }` 或 `{ rows: CustomNode, detailRows?: CustomNode, percent? }`，见下 |

```js
export const inject = ['petApi7340'];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.get('petApi7340').balance.register({
      id: 'my-gateway',
      name: '我的网关',
      async fetch({ provider }) {
        const res = await fetch('http://127.0.0.1:8080/v1/credits', { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const j = await res.json();
        return { ok: true, provider, shape: 'points', data: { unit: '积分', total: String(j.remaining), full: String(j.limit) } };
      },
    }),
  );
}
```

宿主按 `timeoutMs`（缺省 20 秒）给每次查询套一层超时。到点只结束宿主的等待，**不会**取消你的请求；
要不要自己重试、请求超时多长，仍由你决定（内置那四家的预算来自它们各自的重试策略）。

#### `custom` 形态：自己画气泡

`data` 给一棵节点树，宿主与两端共用同一份渲染器——气泡长什么样完全由你决定，不用为每家服务商改插件代码。

两种写法（`views` 优先；两种都给时忽略 `rows`）：

| 写法 | 形状 | 页数 |
| --- | --- | --- |
| 多页 | `{ views: CustomNode[], percent? }` | 最多 4 页；点击循环切页，末页回第一页 |
| 老两页 | `{ rows: CustomNode, detailRows?: CustomNode, percent? }` | 合成 1–2 页；只有一页时气泡不可点 |

`percent` 是已用百分比，驱动余额档位动画：越界夹到 0–100；缺省或非有限数则不播动画。

节点字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `tag` | `div` \| `span` \| `i` \| `b` \| `strong` \| `em` \| `img` | 白名单之外的标签会让整页作废 |
| `text` | string | 文本片段，先于子节点渲染 |
| `src` | string | 仅 `img` 有效，只收 `http` / `https` |
| `style` | `Record<string, string>` | 内联样式，键为 camelCase，解析层按白名单过滤 |
| `children` | `CustomNode[]` | 子节点 |

限额（超过即整页作废）：深度 6、全树 200 节点、单节点 24 个子节点、页数 4。单段文本超过 120 字符**截断**；单个样式值超过 64 字符只丢该属性；`src` 超过 512 字符无效。

失败口径：`fetch` 抛错 → 气泡显示 `fetch-error`；`shape: 'custom'` 但任一页非法 → 这一拍整份跳过，不出现「前几页正常、翻到后面崩」的半坏状态。

```js
ctx.effect(() =>
  ctx.get('petApi7340').balance.register({
    id: 'my-gateway',
    name: '我的网关',
    async fetch({ provider }) {
      return {
        ok: true,
        provider,
        shape: 'custom',
        data: {
          percent: 42,
          views: [
            {
              tag: 'div',
              style: { display: 'flex', gap: '6px' },
              children: [
                { tag: 'span', text: '积分' },
                { tag: 'b', text: '420 / 1000' },
              ],
            },
            { tag: 'div', children: [{ tag: 'span', text: '下次刷新 5 分钟后' }] },
          ],
        },
      };
    },
  }),
);
```

4 页与 3 页的完整样例见 [`tools/cordis-probe`](tools/cordis-probe/README.md) 的 `lib/mock-balance.js`（`mock-custom-kinds` / `mock-custom-fancy`）。

### balance.list

**参数**：无。

**返回**：`{ providers: [{ id, name }] }`，与 `GET /balance/providers` 是同一份数据。

内置四个在插件启动时先登记，因此排在前面；第三方按注册顺序追加。列表**不区分**内置与第三方——
它只回答"现在有谁能查余额"，`id` 之外只带一个给人看的 `name`。

```js
ctx.get('petApi7340').balance.list();
// { providers: [
//   { id: 'opencode-go', name: 'opencode Go' },
//   { id: 'commandcode', name: 'commandcode' },
//   { id: 'deepseek-official', name: 'DeepSeek 官方' },
//   { id: 'deepseek-account', name: 'DSH 账号' },
//   { id: 'my-gateway', name: '我的网关' },
// ] }
```

### voice.register

第三方插件注册自己的语音合成实现。可以注册多个，各自出现在 `GET /voice/voices` 的目录里；用户选中的音色决定走哪一个。

**参数**

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 唯一标识，kebab-case；参与缓存键，重复注册抛错、不覆盖 |
| `name` | string | 展示名，设置页用作分组标题 |
| `voices` | array | 本实现支持的音色，至少一个：`{ id, name, tag? }`；`id` 只在实现内唯一 |
| `format` | string? | 输出格式 `mp3` / `wav`，缺省 `mp3`；决定缓存扩展名与应答 `Content-Type` |
| `timeoutMs` | number? | 单次合成超时（ms），缺省 15000 |
| `synthesize` | function | 入参 `{ text, voice, rate, signal }`，返回音频字节（`Uint8Array`） |

`synthesize` 收到的 `voice` 是**去掉 provider 前缀**的音色 id，保证在本实现的 `voices` 里；`rate` 是数字百分比（`0` 原速、`-10` 慢 10%，范围 -50..100）。

**返回**：`() => void`，注销函数。配合 `ctx.effect` 使用，插件卸载时自动注销。

**抛错**：定义不是对象、`id` 不是 kebab-case、`name` 为空、`voices` 为空或组内 id 重复、`format` 不是 mp3/wav、`timeoutMs` 不是正数、`synthesize` 不是函数、`id` 已被注册。

**行为**

- **多实现并存**：每个 `id` 一份，互不覆盖；注销只清「仍是自己那份」，迟到的注销不会顶掉后来者。
- 配置里存的是 `providerId/音色` 限定 id；解析不到按 `bad-request` 拒绝，不会换一个音色。
- 缓存键是「限定音色 + 语速 + 文本」，换实现或换音色都不会命中旧音频。
- 失败必须 `throw`：宿主归一成 `generate-error` 并记日志；返回空字节同样按失败处理。
- 超过 `timeoutMs` 按失败处理，同时 abort `signal`。

```js
export const inject = ['petApi7340'];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.get('petApi7340').voice.register({
      id: 'my-tts',
      name: '我的语音',
      voices: [
        { id: 'female', name: '女声', tag: '柔和' },
        { id: 'male', name: '男声' },
      ],
      timeoutMs: 20_000,
      async synthesize({ text, voice, rate, signal }) {
        const res = await fetch('http://127.0.0.1:9000/speak', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text, voice, rate }),
          signal,
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return new Uint8Array(await res.arrayBuffer());
      },
    }),
  );
}
```

### voice.list

**参数**：无。

**返回**：`{ providers: [{ id, name, voices }] }`，与 `GET /voice/voices` 是同一份数据；`voices[].id` 是限定形态（`providerId/音色`）。

```js
ctx.get('petApi7340').voice.list();
// { providers: [{ id: 'edge', name: 'Edge', voices: [{ id: 'edge/zh-CN-XiaoyiNeural', name: '晓伊', tag: '女 · 活泼' }] }] }
```

### speech.register

第三方插件注册自己的语音识别实现。可以注册多个，各自出现在 `GET /voice/hear-providers` 里；用户选中哪个就走哪个。内置的 `dsh` 也只是一个普通实现，没有特权。

**参数**

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 唯一标识，kebab-case；重复注册抛错、不覆盖 |
| `name` | string | 展示名，设置页下拉里的文字 |
| `timeoutMs` | number? | 单次识别超时（ms），缺省 30000 |
| `transcribe` | function | 入参 `{ audio, signal }`，返回识别出的文字 |

**返回**：`() => void`，注销函数。配合 `ctx.effect` 使用，插件卸载时自动注销。

**抛错**：定义不是对象、`id` 不是 kebab-case、`name` 为空、`transcribe` 不是函数、`timeoutMs` 不是正数、`id` 已被注册。

**行为**

- **多实现并存**：每个 `id` 一份，互不覆盖；注销只清「仍是自己那份」，迟到的注销不会顶掉后来者。
- 配置里存的是 provider id（如 `dsh`）；解析不到按 `bad-request` 拒绝，不会回落到别的实现。
- `audio` 是**原始 WAV 字节**（16kHz / 单声道 / PCM16）；宿主只挡明显不合法的输入与 7 MiB 上限，格式由实现自己校验。
- 返回**空串表示这段没人说话**，属于成功，不是失败——与合成的「空字节即失败」相反。
- 失败必须 `throw`：宿主归一成 `generate-error`，原始 message 回给调用方。`unsupported` 只由宿主自己的能力缺失产生（如内置 `dsh` 没装识别插件），第三方实现无法主动返回它。
- 超过 `timeoutMs` 按失败处理，同时 abort `signal`。
- 语言由实现自己检测，请求不带语言参数。
- **宿主不排队、不缓存**：并发由实现自己决定，同一段音频每次都会重新走实现。

```js
export const inject = ['petApi7340'];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.get('petApi7340').speech.register({
      id: 'my-asr',
      name: '我的识别',
      async transcribe({ audio, signal }) {
        const res = await fetch('http://127.0.0.1:9001/asr', {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body: audio,
          signal,
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return (await res.json()).text;
      },
    }),
  );
}
```

### speech.list

**参数**：无。

**返回**：`{ providers: [{ id, name }] }`，与 `GET /voice/hear-providers` 是同一份数据。

```js
ctx.get('petApi7340').speech.list();
// { providers: [{ id: 'dsh', name: 'DSH 语音插件' }] }
```

### memory.register

第三方插件注册自己的对话实现：召回、生成、接收、碎碎念生成四个环节各自可选。可以注册多个，配置里写哪个 `id` 就走哪个。内置的 `native` 也只是一个普通实现，没有特权。

**参数**

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 唯一标识，kebab-case；重复注册抛错、不覆盖；不能占用 `native` |
| `name` | string | 展示名，设置页下拉里的文字 |
| `timeoutMs` | number? | 单次召回超时（ms），缺省 15000 |
| `recall` | function? | 入参 `{ petId, userText, prepared, raw }` 与 `signal`；返回整个请求体，或 `undefined` 表示不介入 |
| `capture` | function? | 入参 `{ petId, userText, replyText, action?, image?, ts }`；返回值被忽略 |
| `generate` | function? | 入参 `{ ctx, system, history, userText, pool, actions, preferred, image }` 与 `signal`；返回 `{ ok: true, text, image?, action? }` 或 `{ ok: false, reason, message? }` |
| `whisper` | function? | 入参 `{ ctx, petId, kind, system, instruction, meme?, memeChoices?, screenshot?, preferred? }` 与 `signal`；返回 `{ ok: true, text }` 或 `{ ok: false, reason, message? }`；候选配图的 `[图:名称]` 也写在 `text` 末尾，由核心解析 |

`recall` / `capture` / `generate` / `whisper` 至少要有一个。

**返回**：`() => void`，注销函数。配合 `ctx.effect` 使用，插件卸载时自动注销。

**抛错**：定义不是对象、`id` 不是 kebab-case、`id` 占用 `native`、`name` 为空、四个方法都缺失、`timeoutMs` 不是正数、`id` 已被注册。

**行为**

- **多实现并存**：每个 `id` 一份，互不覆盖；注销只清「仍是自己那份」，迟到的注销不会顶掉后来者。
- 配置项是 `memory.provider`，存 provider id；解析不到时回落 `native` 并记一条日志——聊天不会因为配置写错而中断（生成也一并回到内置）。
- `recall` 返回**整个请求体** `{ system, history, userText }`，核心直接用它生成，不再拼装；返回 `undefined` 表示本轮不介入，用核心拼好的那份。
- 返回值要过形状校验：三个字段缺一个就整份丢弃、记日志、按不介入处理。
- `prepared` 是核心拼好的那份（人设 + 时间环境 + 最近 N 轮）；`raw` 是原始事实（人设正文、当前时刻、城市天气、节日、配图池、动作名、宠物身份），想自己拼就用后者。
- 超过 `timeoutMs` 按不介入处理并 abort `signal`；实现忽略 `signal` 也不会拖住回复。
- `capture` 在本地记忆落盘之后调用，核心不等待，抛错只记日志。
- 给了 `generate` 就由它生成回复，没给就用内置生成；`pool` / `actions` / `image` 原样传过去，返回的 `image` / `action` 原样落盘与播放。
- `generate` 抛错、超时或返回值形状非法都按生成失败处理，**不回落到内置**——选了哪个实现就只用哪个。
- **写入始终由核心完成**：选哪个实现都不影响 `memory.json` 的读写，聊天记录不会因为切到第三方而丢。
- `whisper` 与对话共用同一个 `memory.provider` 选择，不另设配置。未实现它就用内置碎碎念生成（`native` 与 `powercontext` 都没有实现）；实现了就用它，抛错、超时或返回非法形状都按生成失败处理，**不回落到内置**。
- `whisper` 的 `kind` 是 `manual`（右键 / 命令 / HTTP）或 `whisper`（自动周期）；`instruction` 是已经解析好的最终生成指令，`preferred` 是用户指定的碎碎念模型。核心按本次路线传入配图信息：固定配图路线给 `meme`；截图 + 配图开关给 `screenshot` 和按 `chatImageLimit` 截断的 `memeChoices`；只截图不给清单；本次没有截图时由配图开关回退到固定配图随机抽图。固定配图路线不提供截图与候选清单。
- 成功只返回文字；固定配图的图由核心按 `meme` 附带，候选清单路线由核心解析并剥离正文末尾的 `[图:名称]` 再附带对应图。气泡、语音、动画、日志与状态写入都由核心负责；不调用 `capture`，不写聊天记忆。梦话不经过 `whisper`，仍走内置生成。
- `whisper` 的固定超时为 30 秒（与内置碎碎念相同），不受上面的 `timeoutMs` 控制；超时会 abort `signal`，实现忽略信号也不会拖住核心。

只提供碎碎念的实现同样注册在 `memory.register`，不需要实现对话三件套：

```js
export const inject = ['petApi7340'];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.get('petApi7340').memory.register({
      id: 'my-whisper',
      name: '我的碎碎念',
      async whisper({ petId, instruction }, signal) {
        const res = await fetch('http://127.0.0.1:9002/whisper?pet=' + encodeURIComponent(petId), { signal });
        if (!res.ok) return { ok: false, reason: 'generate-error', message: 'HTTP ' + res.status };
        const body = await res.json();
        return { ok: true, text: body.text };
      },
    }),
  );
}
```

```js
export const inject = ['petApi7340'];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.get('petApi7340').memory.register({
      id: 'my-memory',
      name: '我的记忆',
      timeoutMs: 8000,
      async recall({ userText, prepared }, signal) {
        const res = await fetch('http://127.0.0.1:9002/search?q=' + encodeURIComponent(userText), { signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const hits = await res.json();
        if (hits.length === 0) return undefined;
        return { ...prepared, userText: '【记忆】' + hits.join('；') + '\n\n' + prepared.userText };
      },
      async capture({ userText, replyText }) {
        await fetch('http://127.0.0.1:9002/remember', {
          method: 'POST',
          body: JSON.stringify({ userText, replyText }),
        });
      },
    }),
  );
}
```

### memory.list

**参数**：无。

**返回**：`{ providers: [{ id, name }] }`；内置的 `native` 恒在首位，第三方按注册顺序追加。

```js
ctx.get('petApi7340').memory.list();
// { providers: [{ id: 'native', name: '内置记忆' }, { id: 'my-memory', name: '我的记忆' }] }
```

### memory.resolve

按 id 取出**已注册的实现实例**，用来在自己的实现里复用别人的能力——典型场景是对话前先让内置 `powercontext` 召回一次，再叠自己的内容。

**参数**

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 要取的实现 id；空串等价于 `native` |

**返回**：`ChatMemoryProvider`，即注册时传进去的**同一个实例**（不是副本）。可以直接调它的 `recall` / `generate` / `capture` / `whisper`，这四个方法都可选。

**行为**

- 未注册的 id 回落 `native`，**不会返回 `undefined`**——用完必须比对 `provider.id` 才能确认拿没拿到，否则会把 `native` 的「原样交回」当成增强生效。
- 取到的是活实例：调它等于自己走一遍那条实现，超时、HTTP 与错误都由它自己处理。
- 两次超时会叠加：你收到的 `signal` 绑定你的 `timeoutMs`（缺省 15000），而 powercontext 自己的召回超时是 6000，缺省配置下包得住；把自己调到 6000 以下就会先掐断它。

```js
export const inject = ['petApi7340'];

export function apply(ctx) {
  const api = ctx.get('petApi7340');
  ctx.effect(() =>
    api.memory.register({
      id: 'my-chat',
      name: '我的对话',
      async recall(req, signal) {
        const builtin = api.memory.resolve('powercontext');
        // 未注册时拿到的是 native：不比对 id 就会以为增强生效了
        if (builtin.id !== 'powercontext') return undefined;
        const base = await builtin.recall?.(req, signal);
        const body = base ?? req.prepared;
        return { ...body, userText: '【我的补充】\n' + body.userText };
      },
    }),
  );
}
```

### openWorkTarget.register

第三方插件注册一个工作目标协议处理器：`POST /open-work-target` 按 `protocol` 找到它，并把请求里的 `id` 交给 `open`。DSH 原生的会话切换与窗口唤起仍走 `/focus-session` 和 `/reveal`，不注册到这里。

**参数**

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `protocol` | string | 协议标识，小写 kebab-case；必须全局唯一，重复注册抛错、不覆盖 |
| `open` | function | 入参 `{ id }`；返回 `void` 或 Promise，失败通过抛错或 reject 表达 |

**返回**：`() => void`，注销函数。配合 `ctx.effect` 使用，插件卸载时自动注销。

**抛错**：定义不是对象、`protocol` 不是小写 kebab-case、`open` 不是函数、`protocol` 已被注册。

**行为**

- 每个 `protocol` 一份处理器，互不覆盖；注销只清「仍是自己那份」，迟到的注销不会顶掉后来者。
- `open` 收到的是入口去掉首尾空白后的 `id`；协议解析、URL 拼接和具体失败都由处理器自己负责。
- `open` 抛错或返回 rejected Promise 时，`POST /open-work-target` 返回 `generate-error`；未注册协议返回 `unsupported`。
- 注册表不提供 unregister，注销走 `register` 的返回值。

```js
export const inject = ['petApi7340'];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.get('petApi7340').openWorkTarget.register({
      protocol: 'my-target',
      async open({ id }) {
        await openMyTarget(id);
      },
    }),
  );
}
```

### openWorkTarget.list

**参数**：无。

**返回**：`{ protocols: string[] }`，按注册顺序排列；没有注册时为空数组。

```js
ctx.get('petApi7340').openWorkTarget.list();
// { protocols: ['my-target'] }
```
