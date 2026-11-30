# 本地测试指南

十分钟内让插件在你自己的机器上跑起来。这篇是照着做就行的那种，不需要懂 VS Code 插件开发。

---

## 30 秒速览

```
① 在 VS Code 里「在 WSL 中打开」本项目   →  ② 建一个测试仓库
③ 按 F5 启动插件                        →  ④ 命令面板里设置接口与密钥
⑤ 改文件 → git add → 点输入框旁的 ✨    →  消息直接进输入框，不自动提交
```

---

## 1. 前置条件

- Windows 上装了 VS Code（本机 1.147.0 ✓）
- VS Code 装了 **Remote - WSL** 扩展（本机已装 `ms-vscode-remote.remote-wsl` ✓）

> **为什么必须在 WSL 里打开？**
> 本机 **Windows 侧没有安装 Git**，而插件要执行 `git diff --cached` 读取暂存区。
> 在 WSL 里打开，扩展就跑在 WSL 里，用的就是 WSL 的 git。跳过这步会看到「未找到 git 可执行文件」。

## 2. 在 WSL 里打开本项目

1. 在 Windows 的 VS Code 里按 <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>，输入 `Workspaces: Open Folder`（或用菜单 文件 → 打开文件夹）
2. 粘贴这个路径：

   ```
   \\wsl.localhost\Ubuntu-26.04\home\yangkun\workstation\ai-commit-assistant
   ```

3. VS Code 会提示「在 WSL 中重新打开」→ **点同意**。左下角应该显示 `WSL: Ubuntu-26.04`。

## 3. 建一个测试仓库

**别拿真实项目试**，先建个一次性的：

```bash
mkdir -p ~/commit-test && cd ~/commit-test && git init -q
printf 'hello\n' > a.txt && git add a.txt
git -c user.email=t@t.local -c user.name=t commit -q -m init
```

## 4. 按 F5 启动插件

1. 在项目窗口里按 <kbd>F5</kbd>
2. VS Code 会先跑一次构建（终端里能看到 `npm run build`），然后弹出一个新窗口 —— 那是 **Extension Development Host**，插件就跑在里面
3. 在新窗口里：文件 → 打开文件夹 → 选 `~/commit-test`（WSL 路径，选 `home` → `yangkun` → `commit-test`）

> 新窗口里要有代码文件才方便试。打开后左侧「源代码管理」面板就能看到那个仓库。

## 5. 设置接口与密钥

在 **Extension Development Host 那个窗口**里（不是原来的窗口）：

1. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> → 输入 `AI Commit Assistant: 设置接口与密钥` → 回车
2. 依次填三项：

   | 问什么 | 填什么 | 例子 |
   |---|---|---|
   | 接口地址 | **不带** `/chat/completions` 的前缀，插件会自己拼 | OpenAI：`https://api.openai.com/v1`<br>DeepSeek：`https://api.deepseek.com` |
   | 模型名 | 你账号能用的模型 | `gpt-4o-mini` / `deepseek-chat` |
   | API Key | 你的密钥 | 粘贴即可 |

3. 过程中会弹一条 **「提交变更内容将发送到 <你的接口地址>」** —— 这是隐私告知，属正常行为。**同一个地址只提示一次**，之后再设置（哪怕换模型名）不会再问；换了地址才会重新问。
4. 最后弹「接口与密钥已保存」✓

> API Key 存在本机的 SecretStorage 里，不会写进 `settings.json`，也不会出现在日志里。

## 6. 试一下

1. 在 `~/commit-test` 里改一下 `a.txt`（随便加一行）
2. 终端里 `git add a.txt`（**建议 add**：插件优先用暂存区的内容；没暂存时会退回读取工作区的改动，包括未跟踪的新文件）
3. 切到「源代码管理」面板
4. 点提交输入框右边的 ✨
5. 输入框里出现了 commit message —— **没有自动提交**，你可以随便改，改完自己按提交

## 7. 看日志

视图 → 输出 → 右上角下拉选 **AI Commit Assistant**，能看到：

```
已生成 commit message（模型 deepseek-chat，耗时 1234ms，数据来自暂存区）
```

出错时这里也有详情。

---

## 常见问题

**Q：按 F5 没反应 / 弹出「无法启动扩展宿主」**
- 确认左下角显示 `WSL: Ubuntu-26.04`；不是的话执行 `Remote-WSL: Reopen Folder in WSL`
- 看看 VS Code 的「终端」面板里 `npm run build` 有没有报错

**Q：提示「未找到 git 可执行文件」**
- 没在 WSL 里打开。回到第 2 步。

**Q：提示「没有检测到变更（暂存区和工作区都是空的）」**
- 暂存区和工作区都没内容 —— 既没暂存也没改动过任何文件。

**Q：提示「请先执行「AI Commit Assistant: 设置接口与密钥」」**
- 第 5 步没做完，或者设置命令是在**原来那个窗口**里执行的（要在插件窗口里执行）。

**Q：它读的是暂存区还是工作区？**
- **优先暂存区**：你 `git add` 过，就只根据暂存内容生成。
- 暂存区为空时**自动退回工作区**：包含未暂存的修改，以及未跟踪的新文件。
- 想知道这次用了哪份，在输出面板（视图 → 输出 → AI Commit Assistant）里看「数据来自暂存区 / 数据来自工作区」。

**Q：按钮没出现**
- 确认「源代码管理」面板是打开的（按钮在面板里）
- proposed 形态（输入框内）的按钮需要**扩展开发宿主**才会出现；装成正式扩展的 stable 形态，按钮在 Source Control **标题栏**（面板右上角那一排图标里）

**Q：报 401 / 404**
- baseUrl 填错了。记住**不要**自己带 `/chat/completions`；也不要用完整的对话接口地址。

**Q：隐私告知为什么这次没弹？**
- 同一个接口地址只告知一次（记在本机的扩展状态里），这是有意为之。换接口地址才会重新问。

**Q：一直转圈 / 超时**
- 默认 30 秒超时、重试 1 次（最坏 60 秒）。v1 没有把超时做成配置项，先换一个更快的接口试试。

---

## 8. 日常使用（可选）

测试通过后，可以把 stable 形态装成正式扩展：

```bash
npm run build
npm run package          # 产出 dist-package/git-commit-assistant-ai-0.0.1.vsix
code --install-extension dist-package/*.vsix
```

装好后重启 VS Code，在任意 git 仓库里都能用。**stable 形态的按钮在 Source Control 标题栏**（面板右上角那排图标），因为输入框内嵌按钮依赖 VS Code 的 Proposed API，无法上架 Marketplace。

> 输入框内的 ✨ 按钮目前只能在**扩展开发宿主**里体验（按 F5）。这是 VS Code 的限制，不是插件的缺陷。

---

## 相关文档

- `docs/verification/scm-verification.md` —— 需要人工确认的几项（多仓库定位、按钮位置等），本文第 4–7 步可以逐项验证
- `docs/superpowers/specs/2026-11-27-git-commit-helper-design.md` —— 完整设计文档
- `docs/superpowers/progress-2026-11-27.md` —— 开发过程中的决策记录
