# AI 提交助手 — 设计文档

> 阶段 1 交付物。上游需求见仓库根目录 `document.md`。
> 日期：2026-11-27 ｜ 状态：待确认
>
> **本版依据对 VS Code Copilot / CodeBuddy Smart Commit / TabAI 的实测调研重写**，设计向真实产品看齐：配置更少、交互更直、不做多余确认。

---

## 1. 意图与背景

三个痛点**共存**，不互斥：多仓库来回切、团队提交信息不统一、不想被单一 AI 供应商绑定。

设计原则：**三种能力全部一等公民，差异通过配置表达，不通过架构取舍。**

---

## 2. 目标 / 非目标 / 反目标

### 目标

- Source Control 提交输入框旁放一个 ✨ 按钮；点击 → 生成 commit message → **直接填入该仓库的输入框**；用户自己检查、修改、提交。
- 多仓库工作区中**每个仓库各有一个按钮**，点击只作用于该仓库。
- 读 **staged** 变更（`git diff --cached`）；暂存区为空时自动退回工作区改动。
- 调用**用户配置的任意 OpenAI 兼容接口**。
- 团队规范可随仓库走（`instructions` 支持指向仓库内文件）。
- 不写死 baseUrl / 模型名 / 密钥；密钥只进 SecretStorage。

### 非目标

- 自动提交 / 自动 stage；多候选列表；预览面板；多供应商 profile；流式输出；非 Git 的 SCM；纳入未跟踪文件；本地兜底生成；候选格式校验。

### 反目标（做了就算失败）

- **把结果写错仓库**（多仓库下最严重的失败模式）；
- **静默失败**（超时 / 非法 JSON 必须明确报错）；
- **泄露密钥**到 settings、日志、错误消息；
- **未脱敏就把 diff 发出去**。

---

## 3. 已核实的 API 事实

| 事实 | 来源 |
|---|---|
| `scm/inputBox` 是 **Proposed API**（proposal 名 `contribSourceControlInputBoxMenu`，issue #195474）。内置 git 扩展**没有**这个菜单贡献 —— 现在这颗 ✨ 是 Copilot 扩展贡献的（`github.copilot.git.generateCommitMessage`） | VS Code 源码 `src/vscode-dts/`、扩展 manifest |
| 官方明确：proposed API **"should not publish extensions using the proposed API on the Marketplace"**；私下分享可用 `vsce package` + `--enable-proposed-api=<ID>` | 官方文档 `api/advanced-topics/using-proposed-api` |
| `vscode.SourceControl.inputBox`（`SourceControlInputBox`）**自 VS Code 1.63 起稳定**，但只有 `value` / `placeholder` / `enabled` / `visible` —— **没有 focus、没有 selection API** | 各 release 分支的稳定版 `vscode.d.ts` |
| 扩展宿主里用全局 `fetch` 与 `AbortSignal.timeout` 需要 Node 18 → **VS Code ≥ 1.82**（1.81 是 Electron 22/Node 16.17，1.82 起是 Electron 25/Node 18.15） | 各 release 分支的 `devDependencies.electron` | `engines.vscode` 取 **^1.82.0**（比 inputBox 稳定化的 1.63 更严，取更严的那个） |
| `scm/inputBox` 菜单的命令参数是**该输入框所属仓库的 rootUri**；`scm/title` / `scm/repository` 传带 `rootUri` 的对象 | VS Code 源码 `scmInput.ts` | 仓库定位**以命令参数为准** —— 这是唯一能准确指出"用户点了哪个仓库"的信息 |
| 稳定 API 下无法把按钮做进输入框 → 必须有稳定形态的降级挂载点 | 同上 |
| `scm/repository` 是官方文档列出的稳定菜单点（"SCM repository menu"），git 扩展自身在用 | 官方 contribution-points 文档 |
| VS Code 只有 `workbench.scm.action.focusPreviousInput` / `focusNextInput`（在多仓库间循环，**无法指定仓库**） | VS Code SCM 命令注册 |
| git 扩展公开 API 的 `Repository.inputBox` 是它自定义的 `interface InputBox { value: string }`，由包装器实现，**不是** `SourceControl.inputBox` 对象 | 扩展 API 类型定义 `extensions/git/src/api/git.d.ts` |
| git 二进制为硬依赖 | — |

**结论**：`scm/inputBox` 形态无法上架 → **双形态打包**（stable / proposed）。

---

## 4. 竞品调研结论（本设计的依据）

| | VS Code Copilot | CodeBuddy Smart Commit | TabAI（第三方插件） |
|---|---|---|---|
| 入口 | SCM 输入框右侧 ✨ | 提交信息框右侧「AI COMMIT」 | 输入框右侧 ✨ + 标题栏 ✨ |
| 点击后 | 直接生成并填入输入框 | Agent 分析后生成并填入 | 生成后填入输入框 |
| 预览 / 候选列表 | 无 | 无 | 无 |
| 读取范围 | staged | 要求先手动 stage | staged |
| 自动提交 / 自动 stage | 否 / 否 | 否 / 否 | 否 / 否 |
| 配置项 | 3 个 | 0 个 | 少 |

**从实战中直接抄的几条：**

1. **两个入口共用一条命令**，行为完全一致（TabAI 的 `scm/inputBox` 与 `scm/title` 都挂同一个命令）。
2. **命令必须声明 `icon`**（如 `$(sparkle)`），否则菜单里显示文字而不是图标。
3. **多仓库定位的实战做法**：`rootUri` 前缀匹配（用 `fsPath + '/'` 避免 `/repo` 误匹配 `/repo-other`）。**匹配不上时绝不退回 `repositories[0]`** —— TabAI 的原实现就是直接取 `repositories[0]`，其文档标题就是「多根工作区写错输入框」，那是本项目的头号反目标。改为：只有一个仓库时直接用；多个仓库时弹列表让用户选。
4. **"提交是破坏性操作，不该在一键可达的位置"**（TabAI 原话）→ 一键只生成，不提交。
5. **负向菜单声明可隐藏 Copilot 的按钮**（`"-github.copilot.git.generateCommitMessage"`），但该行为**不在公开文档里**，且没装 Copilot 时被静默忽略。
6. **按钮的 loading 态可能由 VS Code 免费提供** —— 菜单贡献的命令执行期间，VS Code 会给图标加 running 态（**Phase 4 实测确认**）。若成立则无需自己做进度提示。

---

## 5. 架构

### 5.1 目录结构与模块职责

```
src/
  extension.ts                    激活：装配依赖、注册命令、监听配置变更
  core/
    types.ts                      共享类型（CommitInput / CommitCandidate / DiffContext）
    errors.ts                     错误分类与用户文案
  config/
    ConfigurationService.ts       4 个配置项的读取、SecretStorage、变更监听、设置向导
  git/
    GitService.ts                 仓库枚举（vscode.git API）+ staged diff（git CLI）
    DiffProcessor.ts              过滤 / 脱敏 / 截断 / 统计
  ai/
    LlmProvider.ts                Provider 接口
    OpenAICompatibleProvider.ts   HTTP 调用、超时、重试
    PromptBuilder.ts              提示词组装
    ResponseParser.ts             提取文本、去代码围栏
  commit/
    CommitMessageService.ts       编排：采集 → 处理 → 生成 → 写入
  scm/
    SourceControlRegistrar.ts     菜单贡献（inputBox / repository / title）+ 命令注册
    RepositoryResolver.ts         仓库定位
    SourceControlService.ts       写入输入框
  ui/
    UserInteraction.ts            错误提示、首次隐私告知
  util/
    logger.ts                     输出面板日志（模型 + 耗时）
test/
  unit/                           mock vscode 模块
  integration/                    临时 git 仓库 + mock VS Code API
scripts/
  build-package.mjs               生成 stable / proposed 两种 manifest 变体
```

**相对初版的删除**：`commit/LocalCommitGenerator.ts`（本地兜底）、`commit/MessageValidator.ts`（格式校验）、`ai.requestOptions` / `ai.promptTemplate` / `ai.fallbackToWorkingTree` / `ignoreGlobs` / `conventionalCommits` 配置项。

### 5.2 数据流

```
用户点击 ✨（scm/inputBox 或 scm/title，共用一条命令）
  ▼
[RepositoryResolver]  命令参数/cwd → 对 rootUri 做前缀匹配（fsPath + '/'）
                       匹配不上且有多个仓库 → 弹列表让用户选；无仓库 → 报错
  ▼  { repository, rootUri }
[CommitMessageService.generate(repository)]
  ├─ GitService.getStagedDiff(rootUri)        git diff --cached
  │     └─ 为空 → GitService.getWorkingTreeDiff(rootUri)
  │              （未暂存的修改 + 未跟踪文件合成成的 diff 块）
  │              仍为空 → 提示"没有检测到变更"，结束（不调 API）
  ├─ DiffProcessor.process(diff)
  │     ├─ 过滤：二进制 / lock / 生成物（node_modules、dist、*.min.js 等）
  │     ├─ 脱敏：token / password / private key / AK-SK / Bearer → ***
  │     └─ 截断：固定 12000 字符（截断标记会带到提示词里，让模型知道它没看全）
  ├─ PromptBuilder.build(ctx)                  内置模板 + language + instructions
  │     └─ diff 被截断 → 追加一条要求：只描述看到的部分，不要编造
  ├─ Provider.generateCommitMessage(input)     POST {baseUrl}/chat/completions
  │     └─ user 消息 = 改动的文件列表 + diff（文件列表帮模型判断 scope）
  │     └─ 失败（超时 / 网络 / 非法 JSON）→ 明确报错，不生成任何内容
  └─ ResponseParser.parse → 文本
  ▼
[SourceControlService.fill(repository.inputBox, message)]
     直接覆盖写入（与 Copilot / CodeBuddy / TabAI 一致，不弹确认）
```

### 5.3 仓库定位

| 依据 | 处理 |
|---|---|
| **菜单命令的参数**（`rootUri`） | 对各仓库 `rootUri.fsPath` 做前缀匹配：`cwd === root || cwd.startsWith(root + '/')`（用 `+ '/'` 避免 `/repo` 误匹配 `/repo-other`） |
| 匹配不上，且只有一个仓库 | 直接用这个仓库 |
| 匹配不上，且有多个仓库 | **弹仓库列表让用户选**（用户取消则什么都不做） |
| 一个仓库都没有 | 报错「未检测到 Git 仓库」 |

**绝不"随便取一个仓库"** —— 退回 `repositories[0]` 正是 TabAI 踩过的坑（多根工作区把消息写进了错误的仓库），那是本项目的头号反目标。

写入用 `repository.inputBox.value = message`（git 扩展公开 API，最终落到该仓库 `SourceControl.inputBox.value`）。

> `scm/inputBox` 菜单的命令参数就是该输入框所属仓库的 rootUri（VS Code 的 `scmInput.ts` 里 `action.run(...[provider.rootUri, ...])`），所以点哪个仓库的按钮就写哪个仓库。参数缺失且有多个仓库时弹列表让用户选。

### 5.4 配置（4 项）

| 配置项 | 类型 | scope | 默认 | 说明 |
|---|---|---|---|---|
| `gitCommitHelper.ai.baseUrl` | string | resource | `""`（必填） | OpenAI 兼容接口地址 |
| `gitCommitHelper.ai.model` | string | resource | `""`（必填） | 模型名 |
| `gitCommitHelper.language` | enum `zh-CN` \| `en` | resource | `zh-CN` | 生成语言 |
| `gitCommitHelper.instructions` | array | resource | `[]` | 规范规则数组，条目 `{text}` 或 `{file}` |

**API Key 不占配置项** —— 命令 `AI 提交助手: 设置接口与密钥` 写入 SecretStorage（键名 `gitCommitHelper.apiKey`），该命令流程里同时完成首次隐私告知。

**写死不配置**（对齐实战产品的极简面）：Conventional Commits 格式恒开；diff 截断 12000 字符；超时 30s、重试 1 次；内置过滤与脱敏规则表；`instructions` 的 `{file}` 路径相对**仓库根**解析，文件缺失**报错**。

**配置作用域**：`resource` scope，经 `workspace.getConfiguration('gitCommitHelper', repo.rootUri)` 解析，形成 用户设置 → 工作区设置 → 仓库 `.vscode/settings.json` 的覆盖链。团队规范写在仓库里随 git 分发。

**相对初版删除的配置项**：`ai.provider`、`ai.apiKeySecretKey`、`ai.timeoutMs`、`ai.maxRetries`、`ai.extraHeaders`、`ai.requestTemplate`、`ai.responsePath`、`ai.promptTemplate`、`ai.requestOptions`、`conventionalCommits`、`fallbackToWorkingTree`、`ignoreGlobs`。

### 5.5 提示词

```
内置提示词（要求 Conventional Commits 格式 + 指定 language）
  + instructions 逐条追加
    ├─ {text: "..."}      直接拼进提示词
    └─ {file: "..."}      相对仓库根读取文件内容后拼进提示词（文件缺失 → 报错）
```

### 5.6 打包期开关

单一源 manifest 含各形态的 `contributes.menus`；`scripts/build-package.mjs` 产出两个变体：

- **stable**：移除 `scm/inputBox` 条目与 `enabledApiProposals` → 可 `vsce publish`；
- **proposed**：保留两者 → 供本地 / Insiders（`vsce package` + `--enable-proposed-api=<ID>`）。

**运行时不得有按菜单形态分支的逻辑。** `engines.vscode`: `^1.82.0`。

### 5.7 菜单贡献（package.json 形态）

```jsonc
"commands": [{
  "command": "gitCommitHelper.generateCommitMessage",
  "title": "AI 提交助手: 生成 Commit Message",
  "icon": "$(sparkle)"          // 必须声明 icon，否则显示文字
}],
"menus": {
  "scm/inputBox": [
    { "command": "gitCommitHelper.generateCommitMessage", "when": "scmProvider == git" }
  ],
  "scm/title": [
    { "command": "gitCommitHelper.generateCommitMessage", "when": "scmProvider == git", "group": "navigation@10" }
  ]
}
```

`scm/repository` 的用法与 `scm/title` 一致，stable 变体优先用 `scm/repository`（预期按仓库渲染），Phase 4 实测确认。

**是否隐藏 Copilot 的按钮**：采用负向声明 `"-github.copilot.git.generateCommitMessage"` 可避免出现两个 ✨，但该行为不在公开文档里、有失效风险，且没装 Copilot 时被静默忽略。**默认不做**，在 README 里提示用户可自行加（附录给出片段）。

---

## 6. 关键细节

### 6.1 Diff 处理

- 采集：**先读暂存区** `git diff --cached`；**为空时退回工作区** —— `git diff`（未暂存的修改）+ 未跟踪文件（`git ls-files --others --exclude-standard`，逐个合成 diff 块，二进制与 >512KB 的跳过）。
- 两者都为空 → 提示「没有检测到变更（暂存区和工作区都是空的）」。
- **未跟踪文件**：只在走「工作区兜底」时纳入（内容会被合成 diff 块送进提示词）；走暂存区时不涉及。
- 过滤：二进制、lock 文件、生成物（`node_modules`、`dist`、`build`、`*.min.js`、`*.map`）。
- 截断：固定 12000 字符。**截断这件事会告诉模型** —— 提示词里追加一条「diff 过长已被截断，只描述你确实看到的」，否则模型会以为变更就这么多。
- 送给模型的内容 = **改动的文件列表 + diff**（文件列表帮模型判断 `scope` 该写什么）。
- 脱敏：token / password / secret / private key（`-----BEGIN ... PRIVATE KEY-----`）/ AK-SK（`AKIA[0-9A-Z]{16}`）/ `Bearer <token>` → `***`。**发送前完成**。
  - 键名**整体匹配**：`ACCESS_TOKEN=`、`CLIENT_SECRET=`、`DB_PASSWORD=`、`SECRET_KEY=`、`npm_token=` 这类环境变量写法都要盖住；值需 ≥8 字符才算密钥（避免把 `token: string` 也抹掉）。
  - 带凭据的连接串（`postgres://user:pass@host/db`）也要脱敏。
- 不修改工作区，不自动 `git add`。

### 6.2 错误处理（无兜底，明确报错）

| 场景 | 行为 |
|---|---|
| 未检测到 Git 仓库 | 报错「未检测到 Git 仓库」 |
| 没有已暂存的变更 | 改用工作区的改动（未暂存修改 + 未跟踪文件） |
| 暂存区与工作区都为空 | 提示「没有检测到变更（暂存区和工作区都是空的）」，**不调用 API** |
| 未配置 baseUrl / model / API Key | 提示并引导执行设置命令 |
| API 超时 / 网络失败 | 报错（含状态码或超时说明），**不生成任何内容** |
| 返回非法 JSON / 无法提取内容 | 报错「AI 返回内容无法解析」 |
| `instructions` 的 `{file}` 不存在 | 报错并指出缺哪个文件 |

错误一律用 `showErrorMessage` 呈现，**不静默**。

### 6.3 聚焦

`SourceControlInputBox` **没有 focus / selection API**；VS Code 只有在多仓库间循环的 `focusPreviousInput` / `focusNextInput`。

- **`scm/inputBox` 形态**：按钮长在输入框内部，点击后焦点天然仍在输入框 → 写值即到位。
- **标题栏形态**：焦点在按钮上，**无法精确聚焦** → 写入后弹一条提示告知已写入哪个仓库，用户自行点回输入框。
- **不做全选**（无公开 API）。

### 6.4 隐私与安全

- API Key 只在 SecretStorage；日志 / 错误消息里只出现**键名**。
- 日志不打印完整 diff、完整 prompt、响应体；只记模型名与耗时（输出面板）。
- **首次隐私告知并入设置流程**：执行 `设置接口与密钥` 时提示"提交变更内容将发送到 <baseUrl>"，**同一个 baseUrl 只提示一次**（状态记在 `context.globalState`，跨工作区持久化）；baseUrl 变更会重新提示 —— 换了地址等于换了接收方。
- 脱敏在发送前完成。

### 6.5 消息组装

- 模型返回按纯文本处理：`ResponseParser` 负责提取内容并**去掉可能的 markdown 代码围栏**与多余引号。
- 不做 Conventional 格式校验（模型不听话也不拦，由用户判断）。
- 提示词要求模型只输出 commit message 本身，不带解释。

---

## 7. 测试策略

| 层次 | 内容 |
|---|---|
| 单元 | `DiffProcessor`（过滤 / 脱敏 / 截断）、`PromptBuilder`、`ResponseParser`、`ConfigurationService`、`RepositoryResolver` |
| 端到端 | diff → 脱敏 → **HTTP 请求体**：断言密钥不出现在请求体里 |
| 集成 | 临时 git 仓库：staged diff、为空的处理、多仓库前缀匹配（含 `/repo` vs `/repo-other`）、写入输入框 |
| 边界 | 空仓库、无 staged 变更、仅二进制、超长 diff、API 超时、非法 JSON、密钥不出现在日志、`{file}` 缺失 |
| 契约 | manifest 断言（命令已声明、`icon` 存在、`when` 正确、菜单引用的命令都已声明）—— 直接抄 TabAI 的做法 |

**覆盖率目标**：核心模块 ≥ 80%。

**关于 `@vscode/test-electron`**：WSL2 无 GUI，跑 Electron 集成测试不稳定 → **主链路不依赖 Electron**（mock 为主 + 真实 git CLI），Electron 测试降级为可选冒烟（CI `continue-on-error`）。

---

## 8. 风险清单

| # | 风险 | 对策 |
|---|---|---|
| 1 | `scm/inputBox` 是 proposed，无法上架 | 双形态打包；stable 变体走 `scm/repository` / `scm/title` |
| 2 | 菜单命令参数是否含路径信息未知 → 多仓库可能定位错 | **已实测确认**：`scm/inputBox` 的参数就是仓库 rootUri；参数缺失时多仓库弹列表让用户选 |
| 3 | `scm/repository` 渲染位置未实测 | Phase 4 实测，不成立则退到 `scm/title` |
| 4 | `vscode.git` API 类型来源未定位 | Phase 2 定位；定位不到则自建最小类型声明 |
| 5 | `vsce` 对 `enabledApiProposals` 的确切行为未实测 | Phase 2 实跑 `vsce package` 确认 |
| 6 | WSL2 无 GUI 跑不了 Electron 测试 | mock 为主 |
| 7 | 第三方 API 响应结构差异 | 失败明确报错；差异后续再通过配置放开 |
| 8 | 装了 Copilot 的用户看到两个 ✨ | 默认不做负向声明，README 给出可选片段 |
| 9 | Marketplace 插件名与 publisher 未定 | Phase 7 前确认 |

---

## 9. 待补充信息（2 条）

1. ~~**Marketplace publisher ID 与最终插件名**~~ —— 已定：publisher `ai-commit-assistant`，name `git-commit-assistant-ai`，显示名 `AI 提交助手`（三者都要全局唯一，见 D21/D22）。
2. **WSL2 下 `@vscode/test-electron` 是否可跑** —— 决定 CI 里集成测试是主力还是冒烟。

---

## 10. 留给实现者的部分

**由实现者决定**：具体 TS 类型定义与错误枚举；错误提示措辞；`PromptBuilder` 的提示词措辞；内置过滤表与脱敏正则的具体条目；`scripts/build-package.mjs` 的实现方式；CI workflow 编排。

**不可自行改变（已决策）**：

- 不自动 commit、不自动 `git add`；
- 密钥只进 SecretStorage，绝不进 settings / 日志 / 错误消息；
- 发送前必须脱敏；
- 多仓库下不得写错仓库；
- 优先读 staged，staged 为空退回工作区，两者都空才不调 API；
- 失败就报错，**不做本地兜底**；
- 直接覆盖输入框，**不弹确认**；
- `scm/inputBox` 形态不得随 stable 变体一起打包；
- diff 一律走 git CLI，不用 `repository.diff()`。
