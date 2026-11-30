# AI Commit Assistant 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 做一个 VS Code 插件，在 Source Control 提交输入框旁放一个 ✨ 按钮，点击后用用户配置的 OpenAI 兼容接口根据 staged diff 生成 commit message，直接写入该仓库的输入框，不自动提交。

**Architecture:** 一条线性流水线 —— 命令入口 → 仓库定位 → staged diff 采集 → diff 过滤/脱敏/截断 → 提示词组装 → Provider 调用 → 响应清理 → 写入输入框。菜单挂载点分两个打包变体（stable 用 `scm/repository`/`scm/title`，proposed 用 `scm/inputBox`），运行时代码完全一致。

**Tech Stack:** TypeScript 5（strict）· VS Code Extension API · `vscode.git` 扩展 API（仅用于枚举仓库）· git CLI（`execFile`，参数数组）· 全局 `fetch` · esbuild · Vitest（mock `vscode` 模块 + 真实 git 临时仓库）· ESLint + typescript-eslint · `@vscode/vsce`

**Spec:** `docs/superpowers/specs/2026-11-27-git-commit-helper-design.md`（另见根目录 `document.md` 的决策记录 D1–D20）

> **⚠️ 计划执行后的几处修订**（本计划写于实机验证之前）：
> 1. **D19 推翻了「只读 staged」的约束** —— 用户实测后要求「优先 Staged Changes，没有则识别 changes 中的文件」。
>    实现已改为：staged 为空 → 退回工作区（未暂存修改 + 未跟踪文件合成 diff 块）→ 两者都空才提示「没有检测到变更」。
>    下文凡出现「只读 staged」「提示请先 stage」的字样，**一律以 D19 为准**。
> 2. **D20/D21/D22 改了发布身份** —— publisher `ai-commit-assistant`，name `git-commit-assistant-ai`，
>    显示名 `AI 提交助手`（下文提到的 `git-commit-helper` 字样均为旧名）。
>    **Marketplace 上扩展名与显示名都要全局唯一**：`ai-commit-assistant` 与 `AI Commit Assistant`
>    都已被别人的扩展占用，发布时被服务端拒绝过。

---

## Global Constraints

以下每条都是硬约束，任何任务的实现都隐含包含：

- **TypeScript strict**，禁止 `any`（必要时用 `unknown` + 类型守卫）。
- `engines.vscode`: `^1.82.0`（全局 `fetch` 与 `AbortSignal.timeout` 需要 Node 18；VS Code 1.81 仍是 Node 16）。
- **API Key 只写 `SecretStorage`**（键名 `gitCommitHelper.apiKey`），绝不进 `settings.json`、日志、错误消息、通知文本。
- **绝不自动 `git commit`、绝不自动 `git add`、绝不修改工作区**。
- **发送前必须完成脱敏**；脱敏后的文本才进提示词。
- **多仓库下不得写错仓库**；匹配不到就报错或让用户选，禁止随便取一个。
- **只读 staged**（`git diff --cached`）；staged 为空 → 提示「没有已暂存的变更，请先 stage 文件」并结束，**不读工作区 diff、不调用 API**。
- **失败即报错**，不生成本地兜底 message，不静默失败。
- **直接覆盖输入框**，不弹确认对话框，不做候选列表，不做预览面板。
- **`scm/inputBox` 不得出现在 stable 变体的 manifest 里**（它需要 `enabledApiProposals`，带该声明无法上架 Marketplace）。
- **git 命令一律用 `execFile` + 参数数组**，不经过 shell。
- **配置项只有 4 个**：`gitCommitHelper.ai.baseUrl`、`gitCommitHelper.ai.model`、`gitCommitHelper.language`、`gitCommitHelper.instructions`。
- **命令必须声明 `icon`**（`$(sparkle)`），否则菜单里显示文字而非图标。
- 两个挂载点（`scm/inputBox` 与 `scm/title`/`scm/repository`）**共用同一条命令**，运行时代码不得按菜单形态分支。

---

## Review Focus

以下五类输入/状况在 spec 里只被隐含提及、却最容易真的坑到用户。每个都已在下面标出了拥有它的任务与测试。

1. **模型返回空字符串或只有空白** → 不得写入输入框（否则把用户已有的手写内容清空）。归属 Task 9。
2. **diff 里含二进制文件** → 二进制内容不得发给 API（会污染提示词，且 `git diff` 的 `Binary files ... differ` 行必须剔除）。归属 Task 5。
3. **仓库路径形似**（`/repo` 与 `/repo-other`，或路径含空格/中文）→ 前缀匹配必须选中正确的仓库，不得误写。归属 Task 6。
4. **API 调用失败时** → 输入框内容必须原封不动（不得因失败清空或改写用户已有内容）。归属 Task 9。
5. **密钥出现在 diff 内容里**（例如 `.env` 被 stage）→ 必须在发送前脱敏。归属 Task 5。

---

## 文件结构

| 文件 | 职责 |
|---|---|
| `package.json` | 扩展 manifest：命令、菜单（两形态）、4 个配置项、activationEvents、engines、scripts |
| `scripts/build-package.mjs` | 由源 manifest 产出 `stable` / `proposed` 两个变体到 `dist-package/` |
| `src/extension.ts` | `activate()`：装配依赖、注册命令、监听配置变更 |
| `src/core/types.ts` | 共享类型：`CommitInput`、`DiffContext`、`InstructionEntry` |
| `src/core/errors.ts` | 错误分类与用户可读文案（`UserFacingError`） |
| `src/config/ConfigurationService.ts` | 读 4 个配置项（按 scope）、读写 SecretStorage、设置向导命令 |
| `src/git/GitService.ts` | 枚举 git 仓库（`vscode.git` API）、取 staged diff（git CLI） |
| `src/git/DiffProcessor.ts` | 过滤二进制/生成物、脱敏、截断、统计 |
| `src/ai/LlmProvider.ts` | Provider 接口与类型 |
| `src/ai/OpenAICompatibleProvider.ts` | `fetch` 调用、超时、重试、错误归类 |
| `src/ai/PromptBuilder.ts` | 组装提示词（内置模板 + `instructions` 逐条追加，含 `{file}` 读取） |
| `src/ai/ResponseParser.ts` | 提取文本、去 markdown 围栏与多余引号、判空 |
| `src/commit/CommitMessageService.ts` | 编排整条流水线 |
| `src/scm/SourceControlRegistrar.ts` | 注册菜单贡献与命令 |
| `src/scm/RepositoryResolver.ts` | 定位目标仓库 |
| `src/scm/SourceControlService.ts` | 写入输入框 |
| `src/ui/UserInteraction.ts` | 错误提示、隐私告知、输出面板日志 |
| `src/util/logger.ts` | 输出面板日志（模型名 + 耗时） |
| `test/mocks/vscode.ts` | 手写的 `vscode` 模块 mock（含 `__resetMocks` 等测试钩子） |
| `test/helpers/gitRepo.ts` | 临时 git 仓库的创建与提交辅助 |

---

### Task 1: 脚手架与构建管线

**Files:**
- Create: `package.json`、`tsconfig.json`、`tsconfig.build.json`、`esbuild.mjs`、`vitest.config.ts`、`.gitignore`、`.vscodeignore`、`src/extension.ts`、`src/core/types.ts`、`src/core/errors.ts`、`test/mocks/vscode.ts`
- Test: `test/unit/extension.test.ts`、`test/unit/manifest.test.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - `src/core/types.ts`：
    ```ts
    export type Language = 'zh-CN' | 'en';
    export interface InstructionEntry { text?: string; file?: string; }
    export interface DiffStats { filesChanged: number; insertions: number; deletions: number; }
    export interface DiffContext { text: string; files: string[]; stats: DiffStats; truncated: boolean; }
    export interface CommitInput { diff: string; changedFiles: string[]; stats: DiffStats; language: Language; instructions: InstructionEntry[]; }
    ```
  - `src/core/errors.ts`：
    ```ts
    export class UserFacingError extends Error { constructor(message: string, readonly detail?: string) }
    ```
  - `src/extension.ts`：`export function activate(context: vscode.ExtensionContext): void` —— 本任务里只注册一个空命令 `gitCommitHelper.noop` 用于验证激活链路。

**Notes:**
- `package.json` 的 `contributes.menus` 同时写 `scm/inputBox`、`scm/repository`、`scm/title` 三处，全部指向同一条命令 `gitCommitHelper.generateCommitMessage`；`enabledApiProposals: ["contribSourceControlInputBoxMenu"]` 写在源 manifest 里（Task 2 的脚本负责在 stable 变体里剥掉）。
- `test/mocks/vscode.ts` 必须导出（供后续所有任务使用）：`workspace.getConfiguration(section, scopeUri?)`、`workspace.fs.readFile(uri)`、`workspace.onDidChangeConfiguration`、`window.showErrorMessage`、`window.showInformationMessage`、`window.showInputBox`、`window.showQuickPick`、`window.createOutputChannel`、`window.activeTextEditor`、`mockSecretStorage`（**SecretStorage 的测试替身** —— 真实的 vscode API 没有全局 `vscode.secrets`，只能从 `context.secrets` 取得）、`commands.registerCommand/executeCommand`、`extensions.getExtension`、`Uri.file`、`Uri.joinPath`、`ThemeIcon`、`EventEmitter`、`Disposable`、`version`；以及测试钩子 `__resetMocks()`、`__setConfiguration(obj)`、`__setRepositories(repos)`、`__setSecret(key, value)`、`__getRegisteredCommands()`、`__setActiveEditor(uri)`、`__fireConfigurationChange()`、`__getShownErrors()`、`__getShownInfos()`、`__getOutputLines(name)`、`__setExtension(id, exports)`。
- `vitest.config.ts` 里设 `resolve.alias.vscode` 指向 `test/mocks/vscode.ts`，`test.include` 覆盖 `test/**/*.test.ts`。

- [ ] **Step 1: 写 manifest 契约测试（先失败）**

`test/unit/manifest.test.ts` 断言（直接读 `package.json`）：
- `contributes.commands` 里存在 `gitCommitHelper.generateCommitMessage`，且其 `icon === "$(sparkle)"`、`title` 以 `AI Commit Assistant` 开头
- `contributes.menus["scm/inputBox"]` 与 `contributes.menus["scm/title"]` 各有一条指向该命令的条目，`when` 均包含 `scmProvider == git`
- `contributes.menus` 里出现的每个 `command` 都能在 `contributes.commands` 里找到（负向声明 `-` 开头的除外）
- `contributes.configuration` 的属性名恰好等于 `["gitCommitHelper.ai.baseUrl","gitCommitHelper.ai.model","gitCommitHelper.language","gitCommitHelper.instructions"]`（数量与名称都要卡死）
- `engines.vscode === "^1.82.0"`
- `enabledApiProposals` 含 `contribSourceControlInputBoxMenu`

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/manifest.test.ts`
Expected: FAIL —— 因为 `package.json` 还不存在。

- [ ] **Step 3: 写 `package.json`**

要点：`name: "git-commit-helper"`、`displayName: "AI Commit Assistant"`、`publisher` 填占位 `"placeholder"`（Phase 7 发布前替换为真实 publisher ID）、`version: "0.0.1"`、`engines.vscode: "^1.75.0"`、`main: "./dist/extension.js"`、`activationEvents: ["onStartupFinished"]`、`categories: ["Other"]`、`capabilities.untrustedWorkspaces: { supported: false }`（要跑 git CLI，不信任工作区不跑）。

`contributes.configuration` 写成**对象数组**（带 `title` 的分组形式），4 个属性各自的 `scope`：
- `gitCommitHelper.ai.baseUrl` → `resource`，`type: "string"`，`markdownDescription` 说明填 `{baseUrl}/chat/completions` 的基地址
- `gitCommitHelper.ai.model` → `resource`，`type: "string"`
- `gitCommitHelper.language` → `resource`，`enum: ["zh-CN","en"]`，`default: "zh-CN"`
- `gitCommitHelper.instructions` → `resource`，`type: "array"`，`items: { type: "object", properties: { text: {type:"string"}, file: {type:"string"} } }`，`default: []`

`scripts`：`build`（esbuild）、`typecheck`（`tsc --noEmit`）、`lint`（eslint）、`test`（vitest run）、`package`（`node scripts/build-package.mjs stable`）、`package:proposed`。

- [ ] **Step 4: 写 `tsconfig.json` / `tsconfig.build.json` / `esbuild.mjs` / `vitest.config.ts` / `.gitignore` / `.vscodeignore`**

`tsconfig.json`：`strict: true`、`target: "ES2022"`、`module: "commonjs"`、`moduleResolution: "node"`、`lib: ["ES2022"]`、`outDir: "dist"`、`rootDir: "src"`、`types: ["node","vscode"]`、`skipLibCheck: true`、`noUnusedLocals: true`、`noUnusedParameters: true`、`noImplicitOverride: true`、`exactOptionalPropertyTypes: false`。

`esbuild.mjs`：`entryPoints: ["src/extension.ts"]`、`bundle: true`、`platform: "node"`、`target: "node18"`、`format: "cjs"`、`external: ["vscode"]`、`outfile: "dist/extension.js"`、`sourcemap: true`、`minify: false`。

`.gitignore`：`node_modules/`、`dist/`、`dist-package/`、`*.vsix`、`.eslintcache`、`coverage/`。
`.vscodeignore`：`.gitignore` 里除 `node_modules` 外的全部 + `src/`、`test/`、`scripts/`、`tsconfig*.json`、`esbuild.mjs`、`vitest.config.ts`、`.eslintrc*`。

- [ ] **Step 5: 写 `src/core/types.ts`、`src/core/errors.ts`、`src/extension.ts`**

`extension.ts` 本任务只做到：创建输出通道、注册 `gitCommitHelper.noop` 命令、返回。

- [ ] **Step 6: 写 `test/mocks/vscode.ts` 与 `test/unit/extension.test.ts`**

`extension.test.ts`：调用 `activate(fakeContext)`，断言不抛异常，且 `__getRegisteredCommands()` 含 `gitCommitHelper.noop`；调用 `__resetMocks()` 后再断言注册表已清空。

- [ ] **Step 7: 跑测试确认通过**

Run: `npx vitest run`
Expected: PASS（manifest 与 extension 两组全绿）。

- [ ] **Step 8: 类型检查与 lint**

Run: `npm run typecheck && npm run lint`
Expected: 两条命令都退出码 0，无输出错误。

- [ ] **Step 9: 提交**

```bash
git add package.json tsconfig.json tsconfig.build.json esbuild.mjs vitest.config.ts .gitignore .vscodeignore src test
git commit -m "feat: 脚手架与构建管线"
```

---

### Task 2: 打包变体脚本（stable / proposed）

**Files:**
- Create: `scripts/build-package.mjs`
- Test: `test/unit/buildPackage.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `package.json`（源 manifest）
- Produces: `scripts/build-package.mjs` 导出的函数
  ```ts
  // scripts/build-package.mjs（ESM，供 node 直接跑；测试用 vitest 动态 import）
  export function buildVariant(sourceManifest: object, variant: 'stable' | 'proposed'): object
  ```
  行为：
  - `stable`：删除 `enabledApiProposals` 字段；从 `contributes.menus` 里删掉 `scm/inputBox` 条目（若删完该 key 为空数组则删掉整个 key）；其余原样保留
  - `proposed`：原样返回（深拷贝）

**Notes:**
- 脚本还要支持命令行用法：`node scripts/build-package.mjs <stable|proposed>` → 把结果写到 `dist-package/package.json`（并复制 `README.md`、`LICENSE` 若存在），供 `vsce package` 使用。

- [ ] **Step 1: 写失败测试**

`test/unit/buildPackage.test.ts`：
- `buildVariant(source, 'stable')` 的结果中 `enabledApiProposals` 为 `undefined`
- `buildVariant(source, 'stable')` 的结果中 `contributes.menus['scm/inputBox']` 为 `undefined`
- `buildVariant(source, 'stable')` 的结果中 `contributes.menus['scm/title']` 仍存在且条目数与源相同
- `buildVariant(source, 'proposed')` 与源深相等
- 两个变体都**不修改**传入的源对象（断言源对象仍有 `enabledApiProposals`）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/buildPackage.test.ts`
Expected: FAIL —— `scripts/build-package.mjs` 还不存在（模块解析失败）。

- [ ] **Step 3: 实现 `buildVariant`**

用 `structuredClone` 做深拷贝，再按上面规则删字段。命令行分支用 `process.argv[2]` 判断 variant，缺省 `stable`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run test/unit/buildPackage.test.ts`
Expected: PASS。

- [ ] **Step 5: 实跑两个变体，人工核对**

Run: `node scripts/build-package.mjs stable && node -e "const p=require('./dist-package/package.json'); console.log('enabledApiProposals:',p.enabledApiProposals, '| scm/inputBox:', p.contributes.menus['scm/inputBox'])"` 然后 `node scripts/build-package.mjs proposed` 再跑同样的 `node -e`。
Expected: stable 输出 `enabledApiProposals: undefined | scm/inputBox: undefined`；proposed 输出 `enabledApiProposals: [ 'contribSourceControlInputBoxMenu' ] | scm/inputBox: [ {...} ]`。

- [ ] **Step 6: 提交**

```bash
git add scripts/build-package.mjs test/unit/buildPackage.test.ts
git commit -m "feat: stable / proposed 双变体打包脚本"
```

---

### Task 3: 配置与密钥

**Files:**
- Create: `src/config/ConfigurationService.ts`
- Test: `test/unit/configurationService.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `vscode` mock、`InstructionEntry` / `Language` 类型
- Produces:
  ```ts
  export interface ResolvedConfig {
    baseUrl: string;
    model: string;
    language: Language;
    instructions: InstructionEntry[];
  }
  export class ConfigurationService {
    constructor(private readonly secrets: vscode.SecretStorage, private readonly scope?: vscode.Uri) {}
    get(scope?: vscode.Uri): ResolvedConfig;          // 生效 scope = scope ?? 构造时的 scope（按仓库解析）
    hasRequiredValues(scope?: vscode.Uri): boolean;   // baseUrl 与 model 均非空
    getApiKey(): Promise<string | undefined>;
    setApiKey(key: string): Promise<void>;
    onDidChange(listener: () => void): vscode.Disposable;
  }
  ```
  `get()` 内部调用 `vscode.workspace.getConfiguration('gitCommitHelper', this.scope)`，逐项 `get<T>(key, default)`；`instructions` 读出后过滤掉既无 `text` 又无 `file` 的条目。

**Notes:**
- `scope` 传仓库 `rootUri`，实现 resource scope 的按仓库解析。
- 配置文件里**不存** API Key，只存键名；密钥实际值在 `SecretStorage`。

- [ ] **Step 1: 写失败测试**

`test/unit/configurationService.test.ts`：
- 默认值：`__setConfiguration({})` 时 `get()` 返回 `{ baseUrl: "", model: "", language: "zh-CN", instructions: [] }`
- 读取自定义值：`__setConfiguration({ "ai.baseUrl": "https://x", "ai.model": "m1", "language": "en" })` → `get()` 对应字段正确
- `instructions` 过滤：配置里放 `[{text:"a"},{file:"b.md"},{}]` → `get().instructions` 长度为 2
- `hasRequiredValues()`：baseUrl 空 → false；两个都非空 → true
- `setApiKey('k')` 后 `getApiKey()` 返回 `'k'`；`__resetMocks()` 后返回 `undefined`
- `onDidChange` 返回的 Disposable 被 dispose 后不再回调

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/configurationService.test.ts`
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现 `ConfigurationService`**

`get()` 里 `baseUrl` 与 `model` 用 `?? ""`，`language` 用 `?? "zh-CN"`，`instructions` 用 `?? []` 再过滤。
`onDidChange` 监听 `vscode.workspace.onDidChangeConfiguration`（mock 里要补这个事件源）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run test/unit/configurationService.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/config/ConfigurationService.ts test/unit/configurationService.test.ts
git commit -m "feat: 配置读取与 SecretStorage 密钥管理"
```

---

### Task 4: staged diff 采集与仓库枚举

**Files:**
- Create: `src/git/GitService.ts`、`test/helpers/gitRepo.ts`
- Test: `test/unit/gitService.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `vscode` mock
- Produces:
  ```ts
  export interface GitRepository {
    rootUri: vscode.Uri;
    inputBox: { value: string };
  }
  export class GitService {
    listRepositories(): GitRepository[];
    getStagedDiff(rootUri: vscode.Uri): Promise<string>;   // 执行 git diff --cached
  }
  ```
  - `listRepositories()` 通过 `vscode.extensions.getExtension('vscode.git')` 取 `exports.getAPI(1).repositories`，映射成 `{ rootUri, inputBox }`；扩展不存在或抛错 → 返回 `[]`
  - `getStagedDiff()` 用 `execFile('git', ['-C', rootPath, 'diff', '--cached'], { maxBuffer: 20 * 1024 * 1024 })`；git 不可用（非零退出且 stderr 含 `not found`）→ 抛 `UserFacingError('未找到 git 可执行文件')`

**Notes:**
- `test/helpers/gitRepo.ts` 提供 `createTempRepo(files: Record<string,string>): Promise<string>`：建临时目录 → `git init` → 写文件 → `git add` → `git -c user.email=t@t -c user.name=t commit -m init`（需要提交才能有 HEAD）。另提供 `stageFile(repo, path, content)`。

- [ ] **Step 1: 写失败测试**

`test/unit/gitService.test.ts`：
- `listRepositories()` 在 mock 设了 2 个仓库时返回 2 个，`rootUri` 与 mock 一致
- mock 未装 `vscode.git` 扩展时返回 `[]`
- `getStagedDiff()`：建临时仓库 → 改一个已跟踪文件但不 stage → diff 为空字符串；再 `git add` → diff 含该文件名
- `getStagedDiff()` 在 git 不可用时抛 `UserFacingError`（用一个不存在的 git 路径注入测试：允许 `GitService` 构造函数接受可选的 git 可执行路径参数，默认 `'git'`）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/gitService.test.ts`
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现 `GitService`**

`getStagedDiff` 用 `promisify(execFile)`，捕获错误后判断 `error.code === 'ENOENT'` → 抛 `UserFacingError('未找到 git 可执行文件，请确认已安装 Git')`，其余 → `UserFacingError('读取暂存区变更失败：' + 简短原因)`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run test/unit/gitService.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/git/GitService.ts test/helpers/gitRepo.ts test/unit/gitService.test.ts
git commit -m "feat: 仓库枚举与 staged diff 采集"
```

---

### Task 5: diff 过滤 / 脱敏 / 截断 / 统计

**Files:**
- Create: `src/git/DiffProcessor.ts`
- Test: `test/unit/diffProcessor.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `DiffContext` / `DiffStats` 类型
- Produces:
  ```ts
  export class DiffProcessor {
    static readonly MAX_DIFF_CHARS = 12000;
    process(raw: string): DiffContext;
  }
  ```
  `process` 的处理顺序固定为：**切分文件块 → 丢弃二进制/生成物/lock 文件 → 统计 → 脱敏 → 截断**。

**Notes:**
- 文件块以 `^diff --git a/(.+) b/(.+)$` 行为界切分；块内出现 `Binary files .* differ` 或 `GIT binary patch` 即判为二进制，整块丢弃。
- 生成物 / lock 判定（大小写不敏感，匹配路径任一段或文件名）：`node_modules`、`dist`、`build`、`out`、`coverage`、`.next`、`.cache`、`vendor`；文件名匹配 `*.min.js`、`*.min.css`、`*.map`、`*.lock`、`package-lock.json`、`yarn.lock`、`pnpm-lock.yaml`、`*.log`。
- 统计：`filesChanged` = 保留块数；`insertions` = 块内以 `+` 开头且不是 `+++` 的行数；`deletions` 同理 `-`。
- 脱敏正则（全部替换为对应占位符，替换结果**不得**包含原文）：
  - `-----BEGIN … PRIVATE KEY-----` … `-----END … PRIVATE KEY-----`（跨行）→ `***PRIVATE KEY***`
  - `\bAKIA[0-9A-Z]{16}\b` → `***AKID***`
  - `\bsk-[A-Za-z0-9]{20,}\b` → `***API KEY***`
  - `\bgh[pousr]_[A-Za-z0-9]{16,}\b` → `***TOKEN***`
  - `(?i)\b(bearer)\s+[A-Za-z0-9._~+/=-]{10,}` → `Bearer ***`
  - `(?i)\b(password|passwd|secret|token|api[_-]?key|access[_-]?key)\s*[:=]\s*["']?([^\s"',;]{8,})` → `$1: ***`
  - `(?i)aws_secret_access_key\s*[:=]\s*[^\s"',;]+` → `aws_secret_access_key: ***`
- 截断：保留前 `MAX_DIFF_CHARS` 个字符，`truncated = true`，并在末尾追加 `\n…（变更内容已截断）`。

- [ ] **Step 1: 写失败测试**

`test/unit/diffProcessor.test.ts`，每条一个用例：
- 过滤二进制块：diff 含一个二进制文件块 + 一个文本块 → `files` 只含文本文件
- 过滤生成物：路径含 `node_modules/xxx/index.js`、`dist/app.js`、`package-lock.json`、`a.min.js` → 全部不出现在 `files`
- 统计：给一段含 3 个新增行、1 个删除行的 diff → `stats.insertions === 3`、`stats.deletions === 1`、`stats.filesChanged === 1`
- 脱敏：文本里含 `AKIAIOSFODNN7EXAMPLE` → 结果不含 `AKIAIOSFODNN7EXAMPLE`，含 `***AKID***`
- 脱敏：含 `password = supersecret123` → 结果不含 `supersecret123`
- 脱敏：含 `-----BEGIN RSA PRIVATE KEY-----\nxxx\n-----END RSA PRIVATE KEY-----` → 结果不含 `-----BEGIN RSA PRIVATE KEY-----`
- 脱敏不过度：`token: string`（值不足 8 字符）→ 原样保留
- 截断：构造 20000 字符的 diff → `text.length <= 12000 + 20`、`truncated === true`、`text` 以 `…（变更内容已截断）` 结尾
- 空输入：`process('')` → `text === ''`、`files` 为空、`stats` 全 0

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/diffProcessor.test.ts`
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现 `DiffProcessor`**

按 Notes 里的顺序实现；正则全部用 `new RegExp(..., 'g')` 并注意 `lastIndex` 重置（用 `replace` 时 `g` 标志会自动重置，但提取用 `exec` 时要手动归零）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run test/unit/diffProcessor.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/git/DiffProcessor.ts test/unit/diffProcessor.test.ts
git commit -m "feat: diff 过滤、脱敏、截断与统计"
```

---

### Task 6: 仓库定位

**Files:**
- Create: `src/scm/RepositoryResolver.ts`
- Test: `test/unit/repositoryResolver.test.ts`

**Interfaces:**
- Consumes: Task 4 的 `GitRepository`
- Produces:
  ```ts
  export class RepositoryResolver {
    constructor(private readonly gitService: GitService) {}
    resolve(cwd?: string): GitRepository;   // 无匹配且无仓库 → 抛 UserFacingError
  }
  ```
  匹配规则：`cwd === root.fsPath` 或 `cwd.startsWith(root.fsPath + '/')`；命中即返回该仓库（多个命中时取 `rootUri.fsPath` 最长的那个）。无 `cwd` 或无命中 → 返回第一个仓库。仓库列表为空 → 抛 `UserFacingError('未检测到 Git 仓库')`。

**Notes:**
- 比较前把两边都归一化为 POSIX 分隔符（Windows 上把 `\` 换成 `/`），并去掉末尾 `/`。

- [ ] **Step 1: 写失败测试**

`test/unit/repositoryResolver.test.ts`：
- `cwd` 等于某仓库根 → 返回该仓库
- `cwd` 在某仓库子目录下 → 返回该仓库
- **形似仓库不误匹配**：`/repo` 与 `/repo-other` 同时存在，`cwd = '/repo-other/src'` → 返回 `/repo-other`（不是 `/repo`）
- `cwd` 不在任何仓库 → 返回第一个仓库
- 无 `cwd` → 返回第一个仓库
- 仓库列表为空 → 抛 `UserFacingError`
- 嵌套仓库：`/repo` 与 `/repo/packages/sub` 同时存在，`cwd = '/repo/packages/sub/src'` → 返回 `/repo/packages/sub`（取最长匹配）
- 路径含空格与中文：`/我的 项目` → 正确匹配

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/repositoryResolver.test.ts`
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现 `RepositoryResolver`**

按 Notes 规则实现；最长匹配用 `reduce` 比较 `rootUri.fsPath.length`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run test/unit/repositoryResolver.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/scm/RepositoryResolver.ts test/unit/repositoryResolver.test.ts
git commit -m "feat: 多仓库定位与最长前缀匹配"
```

---

### Task 7: AI Provider 调用

**Files:**
- Create: `src/ai/LlmProvider.ts`、`src/ai/OpenAICompatibleProvider.ts`
- Test: `test/unit/openAICompatibleProvider.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `CommitInput`
- Produces:
  ```ts
  // src/ai/LlmProvider.ts
  export interface LlmProvider {
    generateCommitMessage(input: CommitInput): Promise<string[]>;
  }
  export interface ProviderOptions {
    timeoutMs?: number;    // 默认 30000
    maxRetries?: number;   // 默认 1
    extraHeaders?: Record<string, string>;
  }
  ```
  ```ts
  // src/ai/OpenAICompatibleProvider.ts
  export class OpenAICompatibleProvider implements LlmProvider {
    constructor(
      private readonly baseUrl: string,
      private readonly model: string,
      private readonly apiKey: string,
      private readonly options: ProviderOptions = {},
      private readonly fetchImpl: typeof fetch = fetch,   // 便于测试注入
    ) {}
    generateCommitMessage(input: CommitInput): Promise<string[]>;
  }
  ```
  请求体：`{ model, messages: [{ role: 'system', content: <提示词> }, { role: 'user', content: <diff> }] }`；`POST {baseUrl}/chat/completions`；请求头 `Authorization: Bearer {apiKey}` + `Content-Type: application/json` + `extraHeaders` 合并（`extraHeaders` 同名键覆盖默认头）。

**Notes:**
- `baseUrl` 末尾的 `/` 要去掉，避免拼出 `//chat/completions`。
- 超时用 `AbortSignal.timeout(timeoutMs)`。
- 重试：仅对网络错误与 5xx / 429 重试，`maxRetries` 次（总尝试次数 = 1 + maxRetries），退避固定 1000ms（测试里可注入 `sleep` 或把退避设为 0 —— 用 `options.retryDelayMs?: number` 暴露，默认 1000）。
- 响应：解析 JSON，取 `choices[0].message.content`；若结构不符 → 抛 `UserFacingError('AI 返回内容无法解析')`。**content 为空字符串** → 抛 `UserFacingError('AI 未返回 commit message')`。
- HTTP 非 2xx → 抛 `UserFacingError`，消息含状态码与截断后的响应体前 200 字符（**不含**请求头与 API Key）。

- [ ] **Step 1: 写失败测试**

`test/unit/openAICompatibleProvider.test.ts`（用 `fetchImpl` 注入假 fetch）：
- 正常返回：`choices[0].message.content === 'feat: add thing'` → `generateCommitMessage` 返回 `['feat: add thing']`
- URL 拼接正确：断言 fetch 被调用时 URL 为 `https://api.example.com/chat/completions`（baseUrl 带尾斜杠时也不出现双斜杠）
- 请求头含 `Authorization: Bearer sk-test`
- `extraHeaders: { 'X-Trace': '1' }` → 请求头含 `X-Trace: 1`
- 非 2xx → 抛 `UserFacingError`，消息含状态码，**不含** apiKey
- 非法 JSON → 抛 `UserFacingError('AI 返回内容无法解析')`
- `choices` 缺失 → 同上
- content 为空字符串 → 抛 `UserFacingError('AI 未返回 commit message')`
- 5xx 时重试：前两次 500、第三次 200 → 最终成功，且 fetch 被调用 3 次
- 超时：fetch 抛 `AbortError` → 抛 `UserFacingError`，消息含「超时」

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/openAICompatibleProvider.test.ts`
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现两个文件**

按 Notes 实现；`generateCommitMessage` 先用 `PromptBuilder` 之外的简单拼接？不 —— **提示词组装属于 Task 8**。本任务里 Provider 只需把 `input` 拼成两条消息：`system` 用一个占位常量（Task 8 会替换为真实组装），`user` 用 `input.diff`。

> 实现提示：把 system 内容的组装抽成 `buildMessages(input): {role, content}[]` 私有方法，Task 8 直接改这个方法即可，不动 Provider 其它逻辑。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run test/unit/openAICompatibleProvider.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/ai/LlmProvider.ts src/ai/OpenAICompatibleProvider.ts test/unit/openAICompatibleProvider.test.ts
git commit -m "feat: OpenAI 兼容 Provider 调用、超时与重试"
```

---

### Task 8: 提示词组装与响应解析

**Files:**
- Create: `src/ai/PromptBuilder.ts`、`src/ai/ResponseParser.ts`
- Test: `test/unit/promptBuilder.test.ts`、`test/unit/responseParser.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `CommitInput` / `InstructionEntry`、Task 7 的 `ProviderOptions` 无关
- Produces:
  ```ts
  // src/ai/PromptBuilder.ts
  export class PromptBuilder {
    constructor(private readonly fs: vscode.FileSystem) {}
    buildSystemPrompt(input: CommitInput, repoRoot?: vscode.Uri): Promise<string>;
  }
  ```
  ```ts
  // src/ai/ResponseParser.ts
  export class ResponseParser {
    parse(raw: string): string;   // 去围栏、去多余引号、trim；结果为空白 → 抛 UserFacingError
  }
  ```
  - `buildSystemPrompt`：内置要求（Conventional Commits 格式 `type(scope): subject`、type 取值范围、`subject` 不超过 72 字符、**只输出 commit message 本身不要解释**、语言按 `input.language`）+ `input.instructions` 逐条追加
  - `{ text: '...' }` → 直接追加该文本
  - `{ file: 'docs/commit.md' }` → 相对 `repoRoot` 读取（`vscode.Uri.joinPath(repoRoot, file)`）后追加；**读取失败 → 抛 `UserFacingError('无法读取规范文件：' + file)`**
  - `{ file: '...' }` 未提供 `repoRoot` → 抛 `UserFacingError('未指定仓库根目录，无法解析规范文件')`
  - `parse`：先 `trim`；若整体被 ``` 包裹则去掉围栏（``` 或 ```text 开头、对应结尾）；再去掉首尾成对的双引号；再次 `trim`；若结果为空或只有空白 → 抛 `UserFacingError('AI 未返回有效的 commit message')`

- [ ] **Step 1: 写失败测试**

`test/unit/promptBuilder.test.ts`：
- 内置提示词包含 `type(scope): subject`、`feat`、`fix` 等 type 字样、`72`
- `language === 'en'` 时提示词里出现英文要求；`zh-CN` 时出现中文要求
- `instructions` 里 `{text:'团队规则A'}` → 提示词包含 `团队规则A`
- `instructions` 里 `{file:'docs/r.md'}`（mock `workspace.fs.readFile` 返回 `'文件内容'`）→ 提示词包含 `文件内容`
- `{file:'missing.md'}`（mock readFile 抛错）→ 抛 `UserFacingError`，消息含 `missing.md`
- `{file:...}` 且未传 `repoRoot` → 抛 `UserFacingError`

`test/unit/responseParser.test.ts`：
- `'```\nfeat: x\n```'` → `'feat: x'`
- `'```text\nfeat: x\n```'` → `'feat: x'`
- `'"feat: x"'` → `'feat: x'`
- `'  feat: x  '` → `'feat: x'`
- `'   '` → 抛 `UserFacingError`
- `''` → 抛 `UserFacingError`

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/promptBuilder.test.ts test/unit/responseParser.test.ts`
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现两个文件**

按 Notes 实现；`buildSystemPrompt` 里语言要求用两个常量表按 `language` 选择。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run test/unit/promptBuilder.test.ts test/unit/responseParser.test.ts`
Expected: PASS。

- [ ] **Step 5: 把 Task 7 的 Provider 接到真实提示词**

改 `OpenAICompatibleProvider.buildMessages`，让 `system` 内容来自 `PromptBuilder`（Provider 构造时接收一个 `PromptBuilder` 实例或一个 `buildSystemPrompt` 回调）。
同时给 `test/unit/openAICompatibleProvider.test.ts` 补一条断言：system 消息内容包含 `type(scope): subject`。

- [ ] **Step 6: 跑全部测试**

Run: `npx vitest run`
Expected: 全部 PASS。

- [ ] **Step 7: 提交**

```bash
git add src/ai/PromptBuilder.ts src/ai/ResponseParser.ts src/ai/OpenAICompatibleProvider.ts test/unit
git commit -m "feat: 提示词组装与响应解析"
```

---

### Task 9: Source Control 集成与端到端编排

**Files:**
- Create: `src/scm/SourceControlRegistrar.ts`、`src/scm/SourceControlService.ts`、`src/commit/CommitMessageService.ts`、`src/ui/UserInteraction.ts`、`src/util/logger.ts`
- Modify: `src/extension.ts`
- Test: `test/unit/commitMessageService.test.ts`、`test/unit/sourceControlRegistrar.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `ConfigurationService`、Task 4 的 `GitService`、Task 5 的 `DiffProcessor`、Task 6 的 `RepositoryResolver`、Task 7 的 `OpenAICompatibleProvider`、Task 8 的 `PromptBuilder` / `ResponseParser`
- Produces:
  ```ts
  // src/scm/SourceControlService.ts
  export class SourceControlService {
    fill(repository: GitRepository, message: string): void;   // 直接覆盖 repository.inputBox.value
  }
  ```
  ```ts
  // src/commit/CommitMessageService.ts
  export class CommitMessageService {
    constructor(
      private readonly resolver: RepositoryResolver,
      private readonly gitService: GitService,
      private readonly diffProcessor: DiffProcessor,
      private readonly config: ConfigurationService,
      private readonly providerFactory: (cfg: ResolvedConfig, apiKey: string) => LlmProvider,
      private readonly sourceControl: SourceControlService,
      private readonly promptBuilder: PromptBuilder,
      private readonly responseParser: ResponseParser,
      private readonly ui: UserInteraction,
    ) {}
    async generate(cwd?: string): Promise<void>;
  }
  ```
  `generate` 的固定顺序（任何一步失败都**不修改输入框**）：
  1. `resolver.resolve(cwd)` → 拿仓库
  2. `gitService.getStagedDiff(rootUri)` → raw diff
  3. raw 为空 → `ui.showInfo('没有已暂存的变更，请先 stage 文件')` 并 return（**不调 API**）
  4. `diffProcessor.process(raw)` → `DiffContext`
  5. `config.get()` + `config.getApiKey()`；缺 baseUrl / model / apiKey → `ui.showError('请先执行「AI Commit Assistant: 设置接口与密钥」')` 并 return
  6. `promptBuilder.buildSystemPrompt(input, rootUri)`
  7. `provider.generateCommitMessage(input)` → 候选数组；空数组 → 抛错
  8. `responseParser.parse(candidates[0])`
  9. `sourceControl.fill(repository, message)` —— **直接覆盖**
  10. `logger.log(...)` 记模型名与耗时

  ```ts
  // src/ui/UserInteraction.ts
  export class UserInteraction {
    showError(message: string): void;
    showInfo(message: string): void;
  }
  ```
  ```ts
  // src/util/logger.ts
  export class Logger {
    constructor(private readonly channel: vscode.OutputChannel) {}
    log(message: string): void;
  }
  ```
  ```ts
  // src/scm/SourceControlRegistrar.ts
  export function registerSourceControlCommands(
    context: vscode.ExtensionContext,
    deps: { generate: (cwd?: string) => Promise<void> },
  ): void;
  ```
  注册命令 `gitCommitHelper.generateCommitMessage`，以及 `gitCommitHelper.configure`（调用 Task 3 的设置向导）。命令实现里从 `vscode.window.activeTextEditor?.document.uri.fsPath` 取 `cwd`（无活动编辑器则传 `undefined`）。

**Notes:**
- `UserFacingError` 一律走 `ui.showError(error.message)`；非 `UserFacingError` 的异常也转成 `UserFacingError`（消息含「未知错误」）。
- `fill` 只写 `repository.inputBox.value = message`，**不做 focus、不做选区、不加确认**。

- [ ] **Step 1: 写失败测试**

`test/unit/commitMessageService.test.ts`（全部用 mock 依赖，不碰网络）：
- **staged 为空**：diff 为 `''` → 不调用 provider、`inputBox.value` 不变、调用了 `ui.showInfo`
- **成功路径**：diff 非空 → provider 被调用 1 次、`inputBox.value` 等于解析后的 message
- **模型返回空白**：provider 返回 `['   ']` → 抛 `UserFacingError`（经 ui.showError 呈现）、**`inputBox.value` 保持原值**（Review Focus #1、#4）
- **provider 抛错**：`inputBox.value` 保持原值、`ui.showError` 被调用
- **未配置 baseUrl**：`inputBox.value` 不变、`ui.showError` 的消息含 `设置接口与密钥`
- **未配置 API Key**：同上
- **覆盖已有内容**：预置 `inputBox.value = '用户手写内容'`，成功路径后 `inputBox.value` 变成生成的 message（直接覆盖，不弹确认）
- **多仓库**：resolver 返回第二个仓库时，写入的是第二个仓库的 `inputBox`，第一个仓库的 `inputBox.value` 不变（Review Focus #3）

`test/unit/sourceControlRegistrar.test.ts`：
- 注册后 `__getRegisteredCommands()` 含 `gitCommitHelper.generateCommitMessage` 与 `gitCommitHelper.configure`
- 执行 `gitCommitHelper.generateCommitMessage` 时，`deps.generate` 被调用，且传入的 `cwd` 等于 mock 的活动编辑器路径

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/commitMessageService.test.ts test/unit/sourceControlRegistrar.test.ts`
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现 `SourceControlService`、`UserInteraction`、`Logger`**

`UserInteraction.showError` → `vscode.window.showErrorMessage(message)`；`showInfo` → `vscode.window.showInformationMessage(message)`。
`Logger.log` → `channel.appendLine(message)`。

- [ ] **Step 4: 实现 `CommitMessageService.generate`**

严格按 Notes 里的 10 步顺序；用 `try/catch` 把所有异常收敛成 `ui.showError`，**catch 里不碰 inputBox**。

- [ ] **Step 5: 实现 `SourceControlRegistrar` 与设置向导**

`registerSourceControlCommands` 里：
```ts
context.subscriptions.push(vscode.commands.registerCommand('gitCommitHelper.generateCommitMessage', async () => {
  const cwd = vscode.window.activeTextEditor?.document.uri.fsPath;
  await deps.generate(cwd);
}));
context.subscriptions.push(vscode.commands.registerCommand('gitCommitHelper.configure', async () => { /* 见 Task 10 */ }));
```
设置向导本次先做成占位（`ui.showInfo('设置向导将在后续任务实现')`），Task 10 补齐。

- [ ] **Step 6: 改 `src/extension.ts` 装配全部依赖并注册命令**

`activate` 里 new 出所有依赖、按 Task 9 的构造签名注入、调用 `registerSourceControlCommands`。
同时订阅 `config.onDidChange(...)`，在配置变更时 `logger.log('配置已更新')` —— 使该接口有实际用途（spec 要求配置变更监听），且不引入额外行为。

- [ ] **Step 7: 跑测试确认通过**

Run: `npx vitest run`
Expected: 全部 PASS。

- [ ] **Step 8: 提交**

```bash
git add src test
git commit -m "feat: Source Control 集成与端到端编排"
```

---

### Task 10: 设置向导与隐私告知

**Files:**
- Modify: `src/config/ConfigurationService.ts`、`src/scm/SourceControlRegistrar.ts`
- Test: `test/unit/configure.test.ts`

**Interfaces:**
- Consumes: Task 3 的 `ConfigurationService`、Task 9 的 `UserInteraction`
- Produces:
  ```ts
  // src/config/ConfigurationService.ts 新增
  export interface ConfigureResult { baseUrl: string; model: string; apiKey: string; }
  export async function runConfigureWizard(
    ui: { showInput(options: { prompt: string; value?: string; password?: boolean }): Promise<string | undefined> },
    secrets: vscode.SecretStorage,
    getBaseUrl: () => string,
    getModel: () => string,
  ): Promise<ConfigureResult | undefined>;
  ```
  流程：依次询问 baseUrl（预填当前值）→ model（预填当前值）→ API Key（`password: true`，**不回显、不写日志**）→ **隐私告知**：`ui.showInfo('提交变更内容将发送到 ' + baseUrl)`（在写入密钥之前执行）→ 写 `SecretStorage` 与两个配置项。
  用户取消任一步 → 返回 `undefined`，**不做任何写入**。

**Notes:**
- 隐私告知必须在**写入密钥之前**执行（先告知、后保存）。
- API Key 只进 `SecretStorage`，**不写入配置项**。

- [ ] **Step 1: 写失败测试**

`test/unit/configure.test.ts`：
- 正常流程：三次输入依次给出值 → 返回 `ConfigureResult`；`secrets` 里存了 apiKey；配置里 `ai.baseUrl` / `ai.model` 被更新
- 隐私告知在写入密钥**之前**发生：断言调用顺序（用一个记录调用序列的假 ui / 假 secrets）
- 中途取消（model 那步返回 undefined）→ 返回 `undefined`，且 `secrets` 与配置**均未被修改**
- API Key 输入框的 `password` 选项为 `true`
- 隐私告知文本里包含 baseUrl

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run test/unit/configure.test.ts`
Expected: FAIL —— 函数不存在。

- [ ] **Step 3: 实现 `runConfigureWizard` 并接到 `gitCommitHelper.configure` 命令**

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run`
Expected: 全部 PASS。

- [ ] **Step 5: 提交**

```bash
git add src test
git commit -m "feat: 设置向导与首次隐私告知"
```

---

### Task 11: 实机验证与 manifest 修正

**Files:**
- Modify: `src/scm/SourceControlRegistrar.ts`（仅在实测结论要求时）、`package.json`（仅在实测结论要求时）
- Create: `docs/verification/scm-verification.md`（记录实测结论）

**Interfaces:**
- Consumes: Task 1–10 全部
- Produces: 一份实测结论文档，作为后续打包决策的依据

**Notes:**
- 本任务**不写新代码**，只做验证并把结论写进文档；只有验证结论要求改代码时才改。

- [ ] **Step 1: 构建并在本机 VS Code 里加载插件**

Run: `npm run build` 然后用 VS Code 打开该目录按 <kbd>F5</kbd> 启动扩展开发宿主。
Expected: 扩展宿主启动无报错，扩展激活无异常。

- [ ] **Step 2: 验证单仓库场景**

在测试仓库里 stage 一个文件，点 Source Control 输入框旁的 ✨。
Expected: 输入框被填入 commit message；**没有自动提交**；输出面板出现一行含模型名与耗时的日志。

- [ ] **Step 3: 验证 staged 为空的提示**

不 stage 任何文件，点 ✨。
Expected: 提示「没有已暂存的变更，请先 stage 文件」；**没有发起 API 请求**（输出面板无请求日志）。

- [ ] **Step 4: 验证多根工作区的仓库定位（Review Focus #3）**

建一个含两个 git 仓库的多根工作区，在**第二个仓库**的输入框点 ✨。
Expected: 只填入第二个仓库的输入框，第一个仓库的输入框保持为空。**若不成立**，改 `RepositoryResolver` 与命令取 `cwd` 的方式（优先用命令参数里的 Uri；取不到则多仓库时弹 `showQuickPick` 让用户选仓库），并补一条对应单测。

- [ ] **Step 5: 验证 `scm/repository` 的渲染位置**

在 stable 变体里看按钮渲染在 Source Control 视图的哪个位置、是否每个仓库各有一个。
Expected: 记录实际表现。**若不是按仓库渲染**，改用 `scm/title` 并在文档里记明。

- [ ] **Step 6: 验证按钮的 running 态**

点 ✨ 后观察按钮图标。
Expected: 若图标自动变成 loading/spinner 态，则**不实现**进度提示；若没有，则加一个 `vscode.window.withProgress({ location: Notification }, ...)` 包裹生成过程。

- [ ] **Step 7: 把结论写进 `docs/verification/scm-verification.md`**

逐条记录上面 5 项的实际表现与结论。

- [ ] **Step 8: 提交**

```bash
git add -A
git commit -m "docs: 实机验证结论"
```

---

### Task 12: 打包、文档与 CI

**Files:**
- Create: `README.md`、`CHANGELOG.md`、`.github/workflows/ci.yml`、`.eslintrc.json`（或 eslint flat config `eslint.config.mjs`）
- Modify: `package.json`（`publisher` 占位保持；补 `repository` / `license` / `keywords`）

**Interfaces:**
- Consumes: Task 2 的打包脚本、Task 1 的 scripts
- Produces: 可发布的 vsix 与一条 CI 流水线

- [ ] **Step 1: 写 `README.md`**

必须包含：功能一句话、**安装方式**（Marketplace / 手动装 vsix / Insiders 装 proposed 变体的 `--enable-proposed-api` 说明）、**配置说明**（4 个配置项 + `instructions` 的 `{file}` 用法 + 团队规范随仓库分发的做法）、**隐私说明**（diff 会发到哪个 baseUrl、密钥只存本地 SecretStorage）、**已知限制**（stable 形态无法聚焦输入框、与 Copilot 的 ✨ 并存时可加的负向声明片段）。

- [ ] **Step 2: 写 `CHANGELOG.md`**

首版：`## [0.0.1] - 2026-11-27` 段落，列出主要功能。

- [ ] **Step 3: 写 ESLint 配置并让 `npm run lint` 通过**

用 `typescript-eslint` 的 flat config（`eslint.config.mjs`），规则至少包含 `no-explicit-any: error`、`@typescript-eslint/no-floating-promises: error`。
Run: `npm run lint`
Expected: 退出码 0。

- [ ] **Step 4: 写 CI workflow `.github/workflows/ci.yml`**

job 矩阵 `node-version: [20]`；步骤顺序：`npm ci` → `npm run lint` → `npm run typecheck` → `npm run test` → `npm run build` → `npm run package`（跑 stable 变体的 `vsce package`，产物 `dist-package/*.vsix` 需 `git archive` 或 `actions/upload-artifact` 留存）。
**不要**在 CI 里跑 `@vscode/test-electron`（WSL/GUI 不稳定；且主链路不依赖它）。

- [ ] **Step 5: 实跑两个变体的打包**

Run: `npm run package`（stable）→ Expected: 生成 `dist-package/git-commit-helper-<version>.vsix`，且 `unzip -p dist-package/*.vsix extension/package.json` 里**没有** `enabledApiProposals`、**没有** `scm/inputBox`。
Run: `npm run package:proposed` → Expected: 生成的 vsix 里 `enabledApiProposals` 含 `contribSourceControlInputBoxMenu`，且 `scm/inputBox` 存在。

- [ ] **Step 6: 覆盖率检查（spec 要求核心模块 ≥ 80%）**

在 `vitest.config.ts` 里加 `coverage: { provider: 'v8', include: ['src/**/*.ts'], reporter: ['text', 'html'] }`，并加脚本 `test:coverage`。
Run: `npm run test:coverage`
Expected: `src/core/**`、`src/git/DiffProcessor.ts`、`src/scm/RepositoryResolver.ts`、`src/ai/**`、`src/config/**` 这几个核心模块的覆盖率均 ≥ 80%（低于则补测试，不允许调低阈值）。

- [ ] **Step 7: 提交**

```bash
git add -A
git commit -m "chore: 打包、文档与 CI"
```

---

## 自查（对照 spec）

- **spec 覆盖**：目标 / 非目标 / 反目标 → Task 9（反目标三条各有单测）；配置 4 项 → Task 3；菜单双形态 → Task 1 + Task 2；仓库定位 → Task 6；diff 处理 → Task 5；提示词优先级 → Task 8；打包变体 → Task 2；隐私与安全 → Task 10；聚焦限制 → Task 9（不做 focus，spec 已明确不要求）；测试策略 → 各任务的测试步骤 + Task 12 CI；风险清单 → Task 11 实机验证覆盖 #1/#2/#3，其余为已知并已接受。
- **步骤粒度**：每个步骤都能确定写出一件事；没有「补充边界情况」这类空步骤。
- **类型一致性**：`DiffContext` / `CommitInput` 在 Task 1 定义，Task 5/7/8 复用；`GitRepository` 在 Task 4 定义，Task 6/9 复用；`ResolvedConfig` 在 Task 3 定义，Task 9 复用；`LlmProvider` 在 Task 7 定义，Task 9 复用。
- **比例**：本计划约 620 行，对应一份约 310 行的 spec 与约 2000 行的目标代码 —— 计划只给签名、测试名与断言，未抄写实现体。
