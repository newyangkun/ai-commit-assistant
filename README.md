# AI 提交助手

在 VS Code 的 Source Control 提交输入框旁放一个 ✨ 按钮，点一下就根据**你的改动**生成一条 commit message，直接填进输入框。优先读已暂存的变更，暂存区为空时自动改用工作区的改动。

> Generate Conventional Commits messages from your Git diff, using any OpenAI-compatible endpoint you configure.

- 用你自己配置的 **OpenAI 兼容接口**（任何服务商都行），不绑定、不写死模型名
- **不自动提交、不自动 `git add`** —— 生成的 message 你可以随便改，改完自己提交
- **密钥只存在本机** SecretStorage，不进 `settings.json`、不进日志
- 团队规范可以写进仓库里的文件，跟着 git 分发给所有人

## 安装

### Marketplace

在扩展面板搜索 `AI 提交助手` 安装即可。

### 手动装 vsix

```bash
npm install
npm run build
npm run package          # 生成 stable 变体的 vsix
code --install-extension dist-package/*.vsix
```

### 想让按钮出现在提交输入框**里面**

输入框内嵌按钮依赖一个 VS Code 的 **Proposed API**（`contribSourceControlInputBoxMenu`），带它的扩展无法上架 Marketplace，因此需要单独构建一份：

```bash
npm run package:proposed
code --install-extension dist-package/*.vsix --force
```

装完后启动 VS Code 时带上：

```bash
code --enable-proposed-api=ai-commit-assistant.git-commit-assistant-ai
```

> 想留在输入框内按钮、但不想折腾命令行：开发时在 VS Code 里打开本仓库目录按 <kbd>F5</kbd>，
> Extension Development Host 会直接以 proposed 模式加载。

两种形态的按钮**共用同一条命令**，行为完全一致。

## 配置

首次使用执行命令 **AI 提交助手: 设置接口与密钥**（命令面板 <kbd>Ctrl/Cmd</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>），依次填写接口地址、模型名与 API Key。

也可以直接改设置：

| 设置项 | 说明 |
|---|---|
| `gitCommitHelper.ai.baseUrl` | OpenAI 兼容接口地址，例如 `https://api.example.com/v1`。插件会在其后拼接 `/chat/completions` |
| `gitCommitHelper.ai.model` | 模型名，例如 `gpt-4o-mini` |
| `gitCommitHelper.language` | `zh-CN`（默认）或 `en` |
| `gitCommitHelper.instructions` | 团队提交规范，规则数组 |

### 把团队规范写进仓库

`instructions` 的每一条可以是直接写的文本，也可以指向仓库里的一个文件：

```jsonc
"gitCommitHelper.instructions": [
  { "text": "type 只允许 feat / fix / docs / refactor / chore" },
  { "file": "docs/commit-rules.md" }        // 路径相对仓库根，且必须在仓库内
]
```

把这段配置写进仓库的 `.vscode/settings.json` 并提交，团队成员 clone 下来规范就自动生效。

**设置的作用域分两类：**

| 设置 | 作用域 | 含义 |
|---|---|---|
| `ai.baseUrl`、`ai.model` | **机器级** | 只有用户设置能改，**仓库的 `.vscode/settings.json` 无法覆盖** —— 否则一个仓库就能把你的 API Key 引到它指定的地址去 |
| `language`、`instructions` | 仓库级 | 可以按仓库/工作区配置，团队共享的就是这两项 |

API Key 永远不会进仓库，也不会被仓库里的配置影响去向。

## 隐私

- **API Key** 只写入本机 SecretStorage，不进 `settings.json`、日志、错误消息。
- **diff 内容**会发送到你配置的 `baseUrl`。**同一个接口地址只提示一次**；换了地址会重新提示（重新执行一次设置命令即可）。
- 发送前会对常见密钥模式（token、password、私钥、AK/SK、Bearer）做脱敏，二进制文件与生成物（`node_modules`、`dist`、`*.min.js` 等）会被过滤掉。
- 日志只记录模型名与耗时，不记录 diff、提示词或响应内容。

## 已知限制

- **stable 形态无法把焦点送回输入框** —— VS Code 的 `SourceControlInputBox` 没有 focus API。按钮长在输入框**里面**时（proposed 形态）焦点自然还在；用标题栏按钮时填完需要自己点回输入框。
- **多仓库且无法判断目标时会让你选一次** —— 插件优先用菜单命令参数里的仓库路径（点哪个按钮就写哪个仓库）；参数缺失且工作区有多个仓库时，会弹出仓库列表让你选，**绝不会默默写进某一个仓库**。
- **已装 GitHub Copilot 的用户会看到两个 ✨** —— 那是 Copilot 自己的按钮。想只留一个，在 `package.json` 的 `contributes.menus` 里加一行负向声明：
  ```jsonc
  "scm/inputBox": [
    { "command": "gitCommitHelper.generateCommitMessage", "when": "scmProvider == git" },
    { "command": "-github.copilot.git.generateCommitMessage", "when": "scmProvider == git" }
  ]
  ```
  （该行为不在 VS Code 公开文档里，升级后可能失效。）
- **优先读暂存区** —— 你 `git add` 过就按暂存内容生成；暂存区为空时自动改用工作区的改动（含未跟踪的新文件）。注意此时未暂存的内容也会发给 AI。
- **超长 diff 会被截断到 12000 字符** —— 改动特别多时 AI 只看得到一部分。提示词里会明确告诉它「已被截断」，但生成的消息仍可能只覆盖部分改动。
- **需要 VS Code 1.82 以上** —— 用到 Node 18 的全局 `fetch` 与 `AbortSignal.timeout`。
- **不支持多供应商切换、流式输出**。

## 开发

### 本地跑起来（开发模式）

在 VS Code 里按 <kbd>F5</kbd> 即可启动扩展开发宿主（`.vscode/launch.json` 已配好，会自动先构建）。
新弹出的窗口里就是插件本体：命令面板执行 `AI 提交助手: 设置接口与密钥` 填好接口与密钥，
在一个 git 仓库里暂存改动后点输入框旁的 ✨ 即可。

> WSL 用户注意：一定要用 **Remote - WSL** 打开本项目（Windows 侧没装 Git，扩展需要执行
> `git diff --cached`）。完整步骤见仓库里的 `docs/how-to-test-locally.md`。

```bash
npm install       # 安装依赖
npm run build     # esbuild 打包到 dist/
npm test          # Vitest（mock vscode API + 真实 git 临时仓库）
npm run typecheck # tsc --noEmit
npm run lint      # ESLint
npm run package   # 生成 stable 变体 vsix
```

## 反馈与参与

源码、问题反馈都在 <https://github.com/newyangkun/ai-commit-assistant> —— 有 bug 或想要新功能，开个 issue 就行。

## License

MIT
