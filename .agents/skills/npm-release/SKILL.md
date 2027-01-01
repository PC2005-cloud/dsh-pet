---
name: npm-release
description: dsh-pet 的发版流程：抬版本号、跑全套校验、用脚本发 npm、提交推送、按固定格式建 GitHub Release。用户要求发版时使用。
whenToUse: 用户说「发布」「发版」「准备发布」「发布 npm」「发 Release」「出个版本」「升版本并发布」，且对象是本仓库的 dsh-pet 插件。
metadata:
  language: zh
  category: ops
disable-model-invocation: true
user-invocable: true
---

# 发布 dsh-pet 到 npm 与 GitHub Release

## 目标

一次发版从头走到尾：改版本声明 → 跑全套发布前校验 → 提交 → 用脚本发 npm → 推送 → 建 GitHub Release。

默认只发布完整版；用户没有明确要求时，不发布无动画版（轻包 / no-anim）。

每一步有副作用，改文件和提交推送之前都要先在文字里说清「改什么、达成什么、怎么验」，再用 `ask_user_question` 等用户确认。

## 前提

- 插件在仓库的 `dsh-pet/` 子目录；所有 `npm run` 门禁都在 `dsh-pet/` 下执行。
- npm 发布只经 `dsh-pet/scripts/publish.mjs`，不要直接 `npm publish`。
- `git add` 一律在仓库根执行，路径带 `dsh-pet/` 前缀；在 `dsh-pet/` 里写 `git add INSTALL.md` 会报 pathspec 不存在。

## 第一步：改版本声明

先只读盘点当前值，把「要改哪些、改成什么」列成表给用户看，然后再改。

### 必须改的两处插件版本

| 位置 | 字段 | 要求 |
| --- | --- | --- |
| `dsh-pet/package.json` | `version` | 发版号本体 |
| `openapi.yaml` | `info.version` | 与 package.json 完全一致 |

### 一处开发环境版本

`INSTALL.md` 里那一行兼容性说明（「本插件当前在 dsh **`x.y.z-rc.n`** 下开发并测试」）。写的是当前开发测试用的 DSH 版本，必须与 `dsh-pet/package.json` 的 `peerDependencies` / `devDependencies` 里 `@deepseek-ai/*` 的版本对齐；两边不一致时以依赖声明为准。

### 其他相关项（按需，不要无脑改）

- `dsh-pet/package.json` 的 `dsh.compatibility.dshReleases`：只保留最新三个 DSH 版本，新增一版就删最旧一版；没有新 DSH 版本就不动。
- `peerDependencies` / `devDependencies` 里的 `@deepseek-ai/*`：DSH 升级时才同步，且两处一起改。
- `dsh-pet/pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude`：随 DSH 版本同步。
- `dsh-pet/pnpm-lock.yaml`：只有依赖真的变了才重新生成，版本号改动不需要动 lockfile。
- Electron 版本：`dsh-pet/scripts/ensure-electron.mjs` 的 `VERSION` 与 `dsh-pet/electron-builder.yml` 的 `electronVersion` **必须一起改**（配置文件里写了这条约定）。只在用户明确要求升级桌面运行时的时候动。

版本号和上面每一项改动都要在弹窗里让用户确认，确认后才落笔。

## 第二步：发布前校验

在 `dsh-pet/` 下依次真跑，记录每条 exit code：

```bash
npm run build
npm run typecheck
npm run lint
npm run format:check
npm run check:cycles
npm run check:runtime
npm run check:openapi
npm test
npm run test:scripts
```

- 有红就修完再发，不带着红灯发布。
- `npm run test:scripts` 不在 `prepack` 链上，但发版流水线会跑；漏了这一步，CI 会在构建阶段失败，zip 挂不上。
- `format:check` 失败时只对本次改过的文件执行 `npx prettier --write <文件>`，不要全仓库重排。

## 第三步：提交

`publish.mjs` 会拒绝脏工作区，所以提交必须早于发 npm。

- 提交信息用 `chore(release): 版本号升至 x.y.z`，正文列改动的每一处、验证结论和涉及文件。
- 只提交版本相关文件；更新日志草稿如果只是给用户过目，不要顺手提交。
- 提交前用 `ask_user_question` 确认。

## 第四步：发布 npm

所有发布都在仓库根执行，都只通过 `publish.mjs`，不要直接 `npm publish` 或手工改 dist-tag。

**默认只发完整版。** 用户没有明确说「发无动画版」「发轻包」或「发布 no-anim」时，不运行无动画版发布命令，也不主动询问是否顺带发布轻包。

### 完整版（latest）

```bash
node dsh-pet/scripts/publish.mjs
```

脚本会自己核对 npmjs 登录、检查该版本是否已被占用、跑一遍 `prepack`（build + typecheck/lint/cycles/runtime/format + prepack-check + openapi），最后上传。输出 `+ dsh-pet@x.y.z` 就是发布成功。

### 无动画版（no-anim，仅在用户明确要求时发布）

```bash
node dsh-pet/scripts/publish.mjs --no-anim
```

- 只有用户明确要求时才发无动画版；新版本发无动画版时先发完整版、再发无动画版；无动画版只剔除 `assets/webm`，下载动画时依赖同版本的完整包已在 npm。
- 不改 `package.json.version`：脚本自动派生 `<版本>-no-anim`；同一主版本已发布过时顺延 `<版本>-no-anim.1`、`.2`，发布到 `no-anim` 标签，`latest` 始终是完整版。
- 输出 `+ dsh-pet@x.y.z-no-anim` 就是发布成功；带序号时以实际输出的版本号为准。
- 只补发无动画版时，确认对应完整版本已在 npm；这只补无动画包，不会更新完整版。
- npm 有处理延时：刚发完 `npm view` 可能 404，`latest` 或 `no-anim` 标签和版本可能要等几分钟才出现；这属于正常，**不要重发，也不要反复轮询纠结**。显示成功就可以往下走。

## 第五步：推送

`git push origin main`。推送前用 `ask_user_question` 确认，用户没点头就不推。

## 第六步：发布 GitHub Release

正文先写成仓库根的 `RELEASE-v{版本}.md`，把全文贴给用户过目；确认之后再发，不要在命令行里现编。清单之外的补充与调整一律放在对话里说，正文按清单写。

在仓库根执行，`--target` 必须用**完整 40 位 SHA**（短 SHA 会返回 422 `target_commitish is invalid`）：

```bash
git rev-parse HEAD
gh release create v{版本} \
  --repo PC2005-cloud/dsh-pet \
  --title 'dsh-pet v{版本}' \
  --notes-file RELEASE-v{版本}.md \
  --target {完整 SHA}
```

- tag 名必须正好是 `v{package.json 的 version}`，否则流水线的一致性校验会失败。
- 无动画版不单独建 Git tag 或 GitHub Release：GitHub 上仍只有完整版的 `v{版本}`，无动画版只对应 npm 的 `no-anim` 标签。
- **发完就删掉 `RELEASE-v{版本}.md`**：它只是投递载体，不提交、不留档。正文已经存在 Release 上，仓库里再留一份就是第二份真相，还会让 `git status` 一直是脏的。
- **流水线不用管**：推 tag 会自动触发，它自己构建各平台的独立包并挂到已存在的 Release 上，不创建 Release 也不改正文。不要手动重跑、不要盯着进度、不要纠结附件什么时候出现。

## 守则

- 默认只发完整版，不主动发无动画版（轻包）；只有用户明确要求才发。
- 改版本、提交、推送这三件事各自都要用户确认，一次都不能省。
- 更新日志只按用户给的清单写，一条对一条；想补充、想调区、想改写，都放在对话里说，不往正文里塞。
- 校验必须真跑，没跑过的步骤不许写成「已验证」。
- 发布后只确认「发布成功」这一件事，剩下的延时交给时间。
- 发现与本 skill 描述不符的仓库现状（新增的版本声明位置、变化的脚本入口），先报告再改，不要默认套用旧流程。

---

## 附录：Release 格式与要求

### 模板

````markdown
# dsh-pet v{版本}

## 📦 安装 / 更新

```bash
dsh plugin --profile web add dsh-pet@{版本}
```

> 显式指定版本安装，避免本地缓存命中旧版。桌面端把 `--profile web` 换成 `--profile desktop`。
> 不想装 DSH 也能用：Release 附件里是按平台打的独立包，解压后直接运行即可。

## ✨ 新功能

- **短语标题**：一到三句话说清用户能得到什么。

## 🐛 修复

- **现象**：原因与现在变成什么样。（#123）

**Full Changelog**: https://github.com/PC2005-cloud/dsh-pet/compare/v{上一版}...v{版本}
````

### 硬性要求

- **内容只来自用户给的清单**：一条对一条，不合并、不拆分、不新增、不删除。提交历史里即使发现清单没写的用户可感知变化，也不要往正文里加。
- **分区照清单的归类**。认为某条放错了区（例如修复写进了新功能）、或者读不懂，只在对话里说明，等用户决定，不擅自挪、不擅自改写。
- 明显的错别字与术语笔误（例如 `luinx` → Linux、「记/对话重写忆」→ 记忆与对话）可以直接改正；改含义不算改错别字，只提建议。
- **写完把想补充或调整的点列在对话里**，正文保持原样；用户点头才动正文。已发布的 Release 发现措辞问题，同样只反馈，不偷偷改。
- 两级结构：`## 📦 安装 / 更新` → `## ✨ 新功能` → `## 🐛 修复` → `**Full Changelog**`。`##` 下面直接平铺 bullet，**不要 `###` 子分组**，**不要兼容性小节**。
- 标题固定 `# dsh-pet v{版本}`，Full Changelog 用「上一版...本版」的对比链接。
- 每个 bullet 是「**粗体短语**：正文」，一句话只说一件事；别把四个改动塞进一句。
- 功能条目不带 issue 号；修复条目在句末带 `（#123）`。
- 提到附件时只说「按平台打的独立包」，不要把包名或系统名写进正文——多支持一个平台不该让旧文案过期。
- 中文，语气参照最近几个已发布版本：平实、少形容词、不加自作聪明的收尾句。写之前 `gh release view <上一版> --json body -q .body` 看一眼排版，但不要抄它的条目。
- 清单与实现冲突时（例如清单写「桌面端最小化也暂停」，代码其实只拦网页端），先在对话里报告冲突、由用户决定怎么写；不要为了「准确」自行删改清单条目。

### 写完后的反馈格式

正文写出来、用户看完之后，在对话里单列一小段，按这三种类型逐条写：

- `补：<一句话> —— 依据 <提交/PR>`：清单没写、但提交历史里有且用户能感知的变化。只是建议，不写进正文。
- `调：<第几条、原标题> → <建议放哪/怎么改> —— 原因`：分区或措辞建议。
- `疑：<第几条原文> 与实现不符（实际行为是 …）—— 要怎么写？`：等用户拍板。

用户没有明确说「加进去」「挪过去」之前，不动正文。
