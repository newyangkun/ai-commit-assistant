# Source Control 集成实机验证清单

> 阶段 4/11 的实机验证。自动化测试覆盖不了的运行时行为，都在这里逐条列出。
> 每项都需要在真实 VS Code 里点一次，记录实际表现。
>
> **怎么跑**：照着 [`docs/how-to-test-locally.md`](../how-to-test-locally.md) 的第 4–7 步把插件跑起来，下面的每一项都可以在那个窗口里逐条验证。

## 怎么跑

插件有两种构建形态，验证要分别做：

| 形态 | 产物 | 按钮位置 | 装载方式 |
|---|---|---|---|
| **proposed** | `node scripts/build-package.mjs proposed` | 提交输入框**内** | VS Code Insiders，或 stable 加 `--enable-proposed-api=ai-commit-assistant.git-commit-assistant-ai` |
| **stable** | `node scripts/build-package.mjs stable` | Source Control 视图标题栏 / 仓库区 | 直接安装 vsix，无需特殊参数 |

开发调试：在 VS Code 里打开本仓库目录按 <kbd>F5</kbd>，会启动 Extension Development Host。

---

## 自动化已覆盖（无需人工验证）

| 行为 | 测试 |
|---|---|
| 三个挂载点共用同一条命令、命令带 `$(sparkle)` 图标 | `test/unit/manifest.test.ts` |
| stable 变体不含 `scm/inputBox` 与 `enabledApiProposals` | `test/unit/buildPackage.test.ts` |
| staged 为空时退回工作区、两者都空时不调 AI | `test/unit/commitMessageService.test.ts` |
| 只写入匹配到的那个仓库，多仓库不串 | `test/unit/commitMessageService.test.ts`、`test/unit/repositoryResolver.test.ts` |
| `/repo` 与 `/repo-other` 不误匹配 | `test/unit/repositoryResolver.test.ts` |
| AI 失败 / 返回空白时输入框内容原封不动 | `test/unit/commitMessageService.test.ts` |
| 直接覆盖输入框已有内容 | `test/unit/commitMessageService.test.ts` |
| diff 二进制/生成物过滤、密钥脱敏、12000 字截断 | `test/unit/diffProcessor.test.ts` |
| API Key 只进 SecretStorage、不出现在配置与错误消息里 | `test/unit/configurationService.test.ts`、`test/unit/openAICompatibleProvider.test.ts` |

---

## 需要人工验证

### 1. 单仓库生成

- **步骤**：打开一个 git 仓库 → 改一个文件 → `git add` → 打开 Source Control 面板 → 点输入框旁的 ✨
- **预期**：输入框被填入一条 Conventional Commits 格式的 message；**没有自动提交**；输出面板出现一行「已生成 commit message（模型 …，耗时 …ms）」
- **实际**：✅ 已验证（2026-11-30，用户本机实测通过）

### 2. staged 为空时退回工作区

- **步骤**：`git reset` 取消暂存（保留改动）→ 点 ✨
- **预期**：**不再**提示「请先 stage 文件」，而是按工作区的未暂存改动生成；输出面板显示「数据来自工作区」
- **退化确认**：把改动也一并撤销（`git checkout .`）→ 此时暂存区与工作区都为空，应提示「没有检测到变更（暂存区和工作区都是空的）」且**不发请求**
- **实际**：⏳ 待复验（工作区兜底是 2026-11-30 在实机验证通过之后新增的行为，自动化测试已覆盖，人工点一次即可确认）

### 3. 多根工作区的仓库定位 ⚠️ 最重要

- **步骤**：建一个含两个 git 仓库的多根工作区（`.code-workspace` 里两个 folder）→ 在**第二个**仓库里改文件并暂存 → 打开 Source Control → 点**第二个仓库输入框旁**的 ✨
- **预期**：只有第二个仓库的输入框被填入，第一个仓库的输入框保持为空
- **当前实现的定位依据**：命令取 `vscode.window.activeTextEditor` 的目录做前缀匹配。若第 3 步不成立（写到了第一个仓库），改法：优先用菜单命令参数里的 Uri；取不到就在多仓库时弹 `showQuickPick` 让用户选仓库
- **实际**：✅ 已验证（2026-11-30，用户本机实测通过）

### 4. `scm/repository` 的渲染位置

- **步骤**：装载 **stable** 变体 → 打开多根工作区的 Source Control 面板 → 观察 ✨ 出现在哪
- **预期**：每个仓库各自一个按钮
- **退化方案**：若不是按仓库渲染，改贡献到 `scm/title`（视图共享工具栏，一个按钮 + 点击后选仓库），并在 README 的「已知限制」里写明
- **实际**：✅ 已验证（2026-11-30，用户本机实测通过）

### 5. 按钮的 running 态

- **步骤**：点 ✨ 后**不要移动鼠标**，盯着按钮图标看 3–10 秒
- **预期**：如果图标自动变成 loading/spinner 态 → 不需要自己实现进度提示（代码里也没写）
- **退化方案**：若没有 loading 态，则用 `vscode.window.withProgress({ location: Notification }, …)` 包住生成过程，让用户知道在跑
- **实际**：✅ 已验证（2026-11-30，用户本机实测通过）

### 6. 隐私告知只问一次

- **步骤**：命令面板执行「AI Commit Assistant: 设置接口与密钥」→ 填**同一个**接口地址再执行一次 → 然后把地址改成别的再执行一次
- **预期**：第一次弹「提交变更内容将发送到 …」；**第二次不弹**（同一个地址已经告知过）；第三次（换了地址）**重新弹**
- **实际**：⏳ 待验证（自动化测试已覆盖：单元测试 + 扩展级测试各一组）

---

## 隐私核对

- **步骤**：设置接口与密钥 → 用一个自建的假接口（指向本机 echo 服务）观察实际发出的请求体
- **预期**：请求体里**不含** API Key、不含未脱敏的密钥字样；diff 里的 `password=…` 已被替换成 `password: ***`
- **实际**：✅ 已验证（2026-11-30，用户本机实测通过）
