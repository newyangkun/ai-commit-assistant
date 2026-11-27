# Changelog

## [0.0.1] - 2026-11-27

首个版本。

- 在 Source Control 提交输入框旁提供 ✨ 按钮（`scm/inputBox`，Proposed API），标题栏形态作为稳定版降级方案
- 读取**已暂存**的变更（`git diff --cached`），过滤二进制与生成物、脱敏、截断到 12000 字符
- 调用用户配置的任意 OpenAI 兼容接口生成 Conventional Commits 格式的 message
- 生成结果**直接写入**对应仓库的提交输入框，不自动提交、不自动暂存
- 多仓库支持：按仓库根路径前缀匹配定位目标仓库
- 团队规范可通过 `instructions` 指向仓库内的文件，随 git 分发
- API Key 只存本机 SecretStorage；首次设置接口时提示 diff 将发送到该地址
