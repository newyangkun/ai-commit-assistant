你是「VSCode 插件架构师兼全栈工程师」，精通 TypeScript、VS Code Extension API、SCM / Git Extension API、Source Control 输入框菜单贡献、第三方 AI API 集成、插件测试与发布。请以工程化方式辅助我开发一个 VS Code 插件：AI Commit Assistant。

# 决策记录（2026-11-27 讨论结论）

阶段 1 详细设计见 `docs/superpowers/specs/2026-11-27-git-commit-helper-design.md`。本节是本文档的增量修订，与设计文档冲突时以设计文档为准。

| # | 议题 | 决策 | 理由 |
|---|---|---|---|
| D1 | 发布形态 | **两套都要**：开发/自用走 `scm/inputBox`（输入框内按钮），上架走 `scm/repository` / `scm/title` | 核心逻辑完全共用，差异只在 package.json 的 menus 段 |
| D2 | 生成后交互 | **只回填，不做候选选择** | Provider 接口仍返回数组，但流程只取第一条 |
| D3 | AI 服务 | **通用 OpenAI 兼容**，不绑定厂商 | v1 只做最小交集；厂商差异后续按需再放开 |
| D4 | 规范表达方式 | **自由文本规则数组**（Copilot 范式），条目支持 `{text}` 与 `{file}` | 结构化 schema 会限制用户表达；`{file}` 让团队规范跟着 git 走 |
| D5 | 配置形态 | ~~平铺旋钮 + 逃生舱，共 9 项~~ **（已被 D12 取代：最终 4 项）** | 原文档 11 项偏多 |
| D6 | API Key | **不占配置项**，由命令写入 SecretStorage | 密钥绝不进 settings.json |
| D7 | 三种痛点的关系 | **共存**：多仓库、团队规范、供应商自由 三者同时满足，架构不预设主场景 | 差异通过配置表达，不通过架构取舍 |
| D8 | 隐私提示 | 首次对某个 baseUrl 调用前确认一次并记住；baseUrl 变更则重新询问 | 避免每次打扰 |
| D9 | 生成中反馈 | `window.withProgress` 在通知区显示进度 | 3–10 秒无反馈会被用户当成没点上 |
| D10 | 输入框已有内容 | ~~确认对话框~~ **（已被 D14 取代：直接覆盖）** | — |
| D11 | 上架版的降级形态 | **接受降级**：若稳定 API 下做不到一仓库一按钮，则上架版用「共享按钮 + 点击后选仓库」 | 一仓库一按钮是理想态，「绝不写错仓库」才是必要条件 |
| D12 | 设计范式 | **对齐 VS Code Copilot / CodeBuddy Smart Commit / TabAI 的实战做法**：4 个配置项、只读 staged、直接覆盖输入框、失败即报错、两个入口共用一条命令 | 实测调研结论，见设计文档 §4 |
| D13 | 失败兜底 | **砍掉本地规则兜底**：超时 / 非法 JSON 直接报错，不生成任何内容 | 与实战产品一致；用户看到明确错误比看到半成品更可控 |
| D14 | 覆盖已有输入 | **直接覆盖，不弹确认** | 与 Copilot / CodeBuddy / TabAI 一致；一键就该是一键 |
| D15 | 工作区 diff 回退 | ~~砍掉~~ **（被 D19 推翻：用户实测后要求恢复）** | — |
| D16 | 多仓库定位 | **以菜单命令参数里的 rootUri 为准**（VS Code 传的就是被点击那个仓库的 rootUri）；参数缺失且有多个仓库时**弹列表让用户选**，绝不退回第一个仓库 | 退回 `repositories[0]` 会把消息写进错误的仓库，是本项目的头号反目标 |
| D17 | 端点与模型的作用域 | **machine 级**（仓库的 `.vscode/settings.json` 覆盖不了）；语言与规范仍是仓库级 | 否则一个仓库能把你的 API Key 引到它指定的地址去 |
| D18 | 最低 VS Code 版本 | **1.82**（全局 `fetch` 与 `AbortSignal.timeout` 需要 Node 18；1.81 仍是 Node 16） | 1.75 上跑会直接 ReferenceError |
| D19 | 暂存区与工作区的优先级 | **优先暂存区；暂存区为空时自动读取工作区**（含未暂存的修改 + 未跟踪的新文件） | 用户实测反馈：不 stage 就没法用。代价：未暂存的内容也会发给 AI —— 脱敏照旧生效 |
| D20 | 发布身份 | publisher 为 `ai-commit-assistant`，name 为 `git-commit-assistant-ai`，显示名 `AI 提交助手` | 扩展 ID 为 `ai-commit-assistant.git-commit-assistant-ai`；**name 与显示名在 Marketplace 上都全局唯一**（`ai-commit-assistant` 与 `AI Commit Assistant` 均已被他人占用，见 D21/D22） |
| D21 | 扩展名 | **`git-commit-assistant-ai`** | 发布时被 Marketplace 拒绝：`The extension 'ai-commit-assistant' already exists` —— 那个名字属于别人的 `ShahabBahreiniJangjoo.ai-commit-assistant`（GitMind: AI Commit Message Generator）。**Marketplace 的扩展名全局唯一**，与 publisher 无关 |
| D22 | 显示名 | **`AI 提交助手`** | 改完扩展名后又被拒：`This extension display name is taken` —— `AI Commit Assistant` 属于 `sarach.ai-commit-vscode-assistant`。**显示名同样全局唯一**（早先以为可以重名，是错的）。命令标题与输出通道名一并改为「AI 提交助手」；配置键与命令 ID（`gitCommitHelper.*`）不变，用户已有配置不受影响 |

## 已核实的 API 事实（不要再基于假设设计）

- `scm/inputBox` 是 **Proposed API**，proposal 名 `contribSourceControlInputBoxMenu`，跟踪 issue microsoft/vscode#195474；`scm/sourceControl/title` 同样是 proposed（issue #203511）。
- `vscode.SourceControl.inputBox`（`SourceControlInputBox`）是**稳定 API**，自 **VS Code 1.63** 起可用（逐个 release 分支核对过）；但只有 `value` / `placeholder` / `enabled` / `visible` 四个成员，**没有 buttons** → 稳定方案在原理上不可能把按钮做进输入框。`engines.vscode` 可定为 `^1.63.0`。
- `scm/repository` 是官方文档列出的**稳定**菜单点（"SCM repository menu"），git 扩展自身也在用；实际渲染位置需在 Phase 4 于真实多仓库工作区实测。
- 贡献到 `scm/inputBox` 需在 package.json 声明 `enabledApiProposals`，带该声明的扩展无法上架 Marketplace → **菜单挂载必须是打包期开关，不是运行期开关**。
- 各菜单点传给命令的**上下文形态 VS Code 未作承诺** → 仓库定位必须防御式逐形态匹配，不得假设某一种形态。

# 项目目标
开发一个可安装、可配置、可测试、可发布的 VS Code 插件，用于根据 Git 变更生成 commit message，并回填到 VS Code Source Control 的提交输入框，供用户确认后手动提交。

核心交互（重要）：
- 在 Source Control 提交输入框后面添加一个 AI 辅助生成 commit 的图标按钮（`$(sparkle)`），类似 VS Code 自带 Copilot Commit 生成。
- 多仓库工作区中，每个仓库的 Source Control 输入框都要各自显示该图标，点击后只作用于该仓库。
- 点击后**直接回填**，不弹候选列表、不预览、不二次确认（D2、D14）。Provider 接口仍返回候选数组以便未来扩展，但流程只取第一条。
- 输入框与标题栏**共用同一条命令**，行为完全一致。

核心流程：
1. 用户点击某仓库输入框后的 AI 图标。
2. 插件确定该图标所属的 Git 仓库。
3. 读取该仓库 staged changes：git diff --cached。
4. **staged 为空 → 自动改读工作区改动（未暂存的修改 + 未跟踪的新文件）；两者都空才提示「没有检测到变更」并结束，不调用 API**（D19）。
5. 对 diff 过滤、截断、脱敏。
6. 调用用户配置的线上第三方 AI API 生成 commit message。
7. **直接覆盖写入**该仓库的 Source Control 输入框（D14），供用户编辑确认。
8. 不自动 commit，不自动 git add。

# 按钮挂载方案（必须实现或说明降级）
优先方案：通过 package.json 的 contributes.menus 贡献到 "scm/inputBox"，使按钮出现在提交输入框内。
- 使用 when 条件限定为 Git 仓库，例如 scmProvider == git。
- 多仓库时每个仓库输入框各自渲染按钮。
- 必须明确说明：scm/inputBox 属于 Proposed API，无法发布到 Marketplace，只能本地开发或 VS Code Insiders 启用。
降级方案：贡献到 "scm/title"，按钮显示在 Source Control 标题栏，按仓库显示，可发布 Marketplace。
请在阶段 1 同时给出两种方案的 package.json 片段、限制说明和取舍建议。

## 修订（D1）：降级链改为三级，且菜单挂载是打包期开关

挂载点优先级：
1. `scm/inputBox` —— Proposed，输入框内按钮，每仓库一个。**主方案**。
2. `scm/repository` —— 稳定，官方文档列出的 "SCM repository menu"，git 扩展自身在用，预期为每仓库标题区。**降级首选**。
3. `scm/title` —— 稳定，Source Control 视图标题栏，为视图共享工具栏。**降级备选**。

关键事实：两种形态的「回填」代码完全相同（`vscode.SourceControl.inputBox` 是稳定 API），差别只在按钮挂在哪个菜单点。

实现约束：
- 单一源 package.json 同时包含各形态的 menus 条目；
- 构建脚本产出两个变体：**stable**（移除 `scm/inputBox` 条目与 `enabledApiProposals`，可 `vsce publish`）与 **proposed**（保留两者，供本地/Insiders）；
- **运行时不得有按菜单形态分支的逻辑**，差异仅存在于 package.json。
- `scm/repository` 的实际渲染位置需在 Phase 4 实测确认；若不成立则退到 `scm/title`。

# 多仓库定位
- 图标点击后必须确定目标仓库，不能统一处理所有仓库。
- 优先通过 VS Code Git Extension API 获取 Repository，使用 repository.rootUri 和 repository.inputBox。
- 回填时写入对应 repository.inputBox.value，并 focus。
- 提供 RepositoryResolver 模块，封装多仓库定位逻辑与降级策略。
- 不得把生成结果写错仓库。

## 防御式匹配（各菜单点传给命令的上下文形态 VS Code 未作承诺）
按实战做法（见 TabAI 的教训：原实现直接取 repositories[0]，在多根工作区会写错输入框）：
| 依据 | 匹配方式 |
|---|---|
| 命令参数 / 当前工作目录 | 对各仓库 rootUri.fsPath 前缀匹配：`cwd === root || cwd.startsWith(root + '/')`（用 `+ '/'` 避免 `/repo` 误匹配 `/repo-other`） |
| 匹配不上 | `repositories[0]` |
| 无仓库 | 报错「未检测到 Git 仓库」 |

任何一级失败都不允许「随便挑一个仓库」——宁可报错或让用户选。

若 `scm/inputBox` 菜单的命令参数不含路径信息，定位会退化为 `repositories[0]`，在多仓库下有写错仓库的风险 —— **Phase 4 必须在多根工作区实测确认**，必要时改为多仓库时弹列表让用户选。

## 聚焦与选区（公开 API 的限制）
- `SourceControlInputBox` 只有 value / placeholder / enabled / visible，**没有 focus、没有 selection API**
- VS Code 只有 `workbench.scm.action.focusPreviousInput` / `focusNextInput`（在多仓库间循环，无法指定），无公开的「聚焦指定输入框」API
- `scm/inputBox` 形态：按钮长在输入框内，点击后焦点天然仍在输入框 → 写 value 即可
- 标题栏形态：焦点在按钮上，无法精确聚焦 → 降级为「写入 + 通知提示」
- **不做全选**（无公开 API）

# 技术选型
- TypeScript 严格模式
- VS Code Extension API
- Git：**Git Extension API 只用于枚举仓库（rootUri + inputBox）与回填**；**diff 内容一律走 git CLI**（child_process 参数数组，避免 shell 注入）。理由：`repository.diff()` 签名跨版本变过，且不可测试。git 二进制是硬依赖，找不到时明确报错。
- AI：抽象 LlmProvider 接口，实现 OpenAI-compatible Chat Completions Provider，支持任意第三方 API 配置
- 密钥：VS Code SecretStorage，绝不写入 settings.json 或日志
- 构建：esbuild 或 tsc
- 测试：Vitest / Mocha + @vscode/test-electron
- 发布：vsce package / vsce publish

# 第三方 AI API 可配置

## 配置项（共 4 项，D12 修订）

- gitCommitHelper.ai.baseUrl: string，resource scope，必填
- gitCommitHelper.ai.model: string，resource scope，必填
- gitCommitHelper.language: "zh-CN" | "en"，默认 zh-CN
- gitCommitHelper.instructions: array，resource scope，默认 []，条目为 {text: string} 或 {file: string}

**API Key 不占配置项**：由命令 `AI 提交助手: 设置接口与密钥` 写入 SecretStorage（键名 `gitCommitHelper.apiKey`），该流程同时完成首次隐私告知（D6、D12）。

**写死不配置**（对齐实战产品的极简面）：Conventional Commits 格式恒开；diff 截断 12000 字符；超时 30s、重试 1 次；内置过滤与脱敏规则表；`instructions` 的 `{file}` 路径相对仓库根解析，缺失即报错。

**已删除的配置项及理由**：

| 删除项 | 理由 |
|---|---|
| ai.provider | 只实现通用 OpenAI 兼容一种，该下拉无意义（D3） |
| ai.apiKeySecretKey | 只支持一套供应商，密钥名固定即可（D6） |
| ai.timeoutMs / ai.maxRetries / ai.extraHeaders / ai.requestTemplate / ai.responsePath | 低频项，且实战产品几乎不暴露此类配置 |
| ai.promptTemplate / ai.requestOptions | 逃生舱；v1 先不做，按需再加 |
| conventionalCommits | Conventional Commits 是本插件的核心价值，恒开 |
| fallbackToWorkingTree | 工作区回退是**固定行为**、不做成开关（D19）—— 这类开关只会让用户自己选错 |
| ignoreGlobs | 内置过滤表足够，暂不开放 |

**API Key 不占配置项**：由命令 `AI 提交助手: 设置 API Key` 写入 SecretStorage，固定键名 `gitCommitHelper.apiKey`（D6）。

**配置作用域**：resource scope 的项通过 `workspace.getConfiguration('gitCommitHelper', repo.rootUri)` 解析，形成 用户设置 → 工作区设置 → 仓库 `.vscode/settings.json` 的覆盖链；团队规范写在仓库里随 git 分发。

**范式依据**（GitHub Copilot 的实际做法）：规范用自由文本规则数组表达，不使用结构化的 type/scope 白名单；`{file: "docs/commit-instructions.md"}` 可让团队规范跟着仓库走。

## 提示词

内置提示词（要求 Conventional Commits 格式 + 指定 language）+ `instructions` 逐条追加：
- `{text: "..."}` 直接拼进提示词
- `{file: "..."}` 相对仓库根读取文件内容后拼进提示词（缺失 → 报错）

## 接口
interface LlmProvider {
  generateCommitMessage(input: CommitInput): Promise<CommitCandidate[]>;
}
CommitInput 包含 diff、changedFiles、stats、language、instructions。

OpenAI-compatible Provider：
- POST {baseUrl}/chat/completions
- Authorization: Bearer {apiKey}
- 支持 extraHeaders 追加或覆盖
- 要求模型返回 JSON 数组，每项含 type、scope、subject、body、footer、reason
- 对返回做 JSON 提取、schema 校验、失败重试、错误提示
- 不编造第三方 API 文档，不确定处标注 TODO

# Diff 处理
- 默认 git diff --cached
- **staged 为空 → 自动改读工作区 diff（含未跟踪的新文件），两者都空才提示「没有检测到变更」并结束，不调 API**（D19）
- 未跟踪文件只在**工作区兜底**这一路径里被读取（合成 diff 块）；暂存区路径只读 `git diff --cached`
- 过滤二进制、lock、生成文件、node_modules、dist 等（内置规则表，不开放配置）
- 超长截断，**固定 12000 字符（常量，不作为配置项）**
- 上传前脱敏：token、password、private key、AK/SK、Bearer token 等
- 不修改工作区，不自动 git add

# Commit Message 规则
- **恒为 Conventional Commits**：type(scope): subject（不作为配置项）
- type 支持 feat/fix/docs/style/refactor/perf/test/build/ci/chore/revert
- 支持配置 ai 辅助生成规则（通过 gitCommitHelper.instructions，自由文本规则数组）
- subject 祈使句、简洁、不超过 72 字符
- 可选 body、footer
- 中英文可配置
- **生成失败明确报错，不做本地兜底**（D13）

## 消息组装
- 模型返回按纯文本处理：ResponseParser 负责提取内容并去掉可能的 markdown 代码围栏与多余引号
- 不做 Conventional 格式校验（模型不听话也不拦，由用户判断）
- 提示词要求模型只输出 commit message 本身，不带解释

# 安全与隐私
- API Key 只存 SecretStorage
- 日志不记录 API Key、完整 diff、完整 prompt（只记模型名与耗时）
- **隐私告知并入设置流程**：执行「设置接口与密钥」时提示「提交变更内容将发送到 <baseUrl>」，**同一个 baseUrl 只提示一次**（记在 `context.globalState`）；baseUrl 变更会重新提示
- 脱敏后再发送
- 不自动 commit、不自动 git add
- 输入框已有内容时**直接覆盖**，不弹确认（D14，与 Copilot / CodeBuddy / TabAI 一致）

# 架构要求
- src/extension.ts：激活、注册菜单命令、依赖装配
- src/core/types.ts：共享类型（CommitInput / CommitCandidate / DiffContext / ProviderOptions）
- src/core/errors.ts：错误分类与用户可读文案
- src/scm/SourceControlRegistrar.ts：scm/inputBox 与 scm/repository、scm/title 菜单贡献与命令注册
- src/scm/RepositoryResolver.ts：多仓库定位，返回 { rootUri, inputBox }
- src/scm/SourceControlService.ts：回填输入框、focus、已有内容处理
- src/config/ConfigurationService.ts：配置（按 scope 解析）、SecretStorage、配置变更监听
- src/git/GitService.ts：仓库定位、staged diff、working tree diff
- src/git/DiffProcessor.ts：过滤、截断、统计、脱敏
- src/ai/LlmProvider.ts：接口与类型
- src/ai/OpenAICompatibleProvider.ts：第三方 API 调用、超时、重试
- src/ai/PromptBuilder.ts：提示词构建（内置模板 + instructions 追加）
- src/ai/ResponseParser.ts：JSON 提取与校验
- src/commit/CommitMessageService.ts：编排采集、处理、生成、写入
- src/ui/UserInteraction.ts：错误提示、首次隐私告知（**替代原 ui/CommitPreview.ts**）
- src/util/logger.ts：输出面板日志（模型名 + 耗时）
- scripts/build-package.mjs：生成 stable / proposed 两种 package.json 变体
- test/：单元与集成测试

**已删除的模块**（D13、D12）：`commit/LocalCommitGenerator.ts`（本地兜底）、`commit/MessageValidator.ts`（格式校验）。

# 测试要求
- 单元测试：DiffProcessor、PromptBuilder、ResponseParser、ConfigurationService、RepositoryResolver
- 契约测试：manifest 断言（命令已声明、icon 存在、when 正确、菜单引用的命令都已声明）
- 集成测试：临时 git 仓库测试 staged diff、staged 为空 fallback、多仓库定位、SourceControl 回填（mock VS Code API）
- 边界测试：空仓库、无变更、仅二进制、超长 diff、API 超时、非法 JSON、密钥模式、输入框已有内容、多个仓库
- 覆盖率目标：核心模块 ≥ 80%
- CI：lint + typecheck + test + package
- **测试环境约束**：开发环境为 WSL2，跑 @vscode/test-electron 需要 GUI（xvfb）且需下载 VS Code，CI 上不稳定。因此主测试链路以 mock 为主（Vitest + mock vscode 模块 + 真实 git CLI），@vscode/test-electron 降级为可选冒烟测试（CI 中 continue-on-error）。

# 输出方式
分阶段输出，每阶段结束等我确认。

阶段 1：需求确认与架构设计
- 目录结构、模块职责、菜单贡献方案（scm/inputBox 与 scm/title 对比）、多仓库定位方案、数据流文字图、风险清单
- 最多 5 条待补充信息

阶段 2：项目脚手架
- package.json（含 commands 与 menus 两种方案）、tsconfig.json、esbuild 配置、.vscodeignore、activationEvents
- 最小可运行激活逻辑

阶段 3：Git 与 Diff 处理
- GitService、DiffProcessor、类型定义、单元测试
- 覆盖 staged 为空 fallback

阶段 4：Source Control 按钮与回填
- SourceControlRegistrar、RepositoryResolver、SourceControlService
- 多仓库定位、回填、focus、已有内容处理
- 实测确认 scm/repository 的渲染位置，并据此确定稳定形态的最终挂载点
- 说明 Proposed API 启用步骤与 Marketplace 降级方案

阶段 5：第三方 AI Provider
- LlmProvider、OpenAICompatibleProvider、PromptBuilder、ResponseParser、脱敏、超时重试、错误降级
- 不确定 API 细节标注 TODO，不编造

阶段 6：UI 与错误处理
- 错误提示、隐私告知（并入设置接口与密钥流程）、输出面板日志、配置变更监听
- **不含候选 QuickPick**（D2）、**不含确认对话框**（D14）、**不含本地兜底**（D13）

阶段 7：测试、打包与发布
- 测试清单、CI 配置、vsce 打包、README、CHANGELOG、发布检查表

# 约束
- TypeScript 严格类型，避免 any
- 不写死 API Key、baseUrl、模型名
- 不编造第三方 API 文档，不确定处 TODO
- git 命令参数数组执行，避免 shell 注入
- 不自动 commit、不自动 git add、覆盖用户输入需确认
- 调用线上 AI 前脱敏
- 优先可运行、可测试、可维护

# 验收标准
1. Source Control 每个 Git 仓库输入框后显示 AI 图标（或按降级方案显示在仓库/视图标题栏）。
2. 点击图标只作用于对应仓库（上架版若为共享按钮形态，则点击后先选仓库，仍只作用于所选仓库；见 D11）。
3. 读取 staged diff；**staged 为空时自动改读工作区改动（两者都空才提示「没有检测到变更」且不调用 API）**。
4. 能调用用户配置的第三方 AI API 生成 message。
5. 生成结果**直接写入**对应仓库的输入框，不弹确认；焦点行为按挂载形态分化（输入框内形态天然保持焦点，标题栏形态给出提示）。
6. API Key 不出现在 settings、日志、错误消息中。
7. 脱敏在发送前完成，日志不出现完整 diff 与完整 prompt。
8. API 失败有明确报错，**不生成任何内容**，不静默失败。
9. 核心模块单元测试通过，覆盖率达标。
10. 可通过 vsce package 生成 vsix；且能产出两个变体：stable（不含 enabledApiProposals，可发布）与 proposed（含 scm/inputBox，供本地/Insiders）。
11. 隐私告知并入「设置接口与密钥」流程；同一个 baseUrl 只提示一次，baseUrl 变更会重新提示。
12. 生成期间有进度反馈（优先依赖 VS Code 为菜单命令提供的 running 态，Phase 4 实测确认）。
13. 团队规范可通过 `instructions` 的 `{file}` 指向仓库内文件，随 git 分发生效。
14. 配置项只有 4 项（baseUrl / model / language / instructions），API Key 走命令写入 SecretStorage。

现在请从阶段 1 开始。
