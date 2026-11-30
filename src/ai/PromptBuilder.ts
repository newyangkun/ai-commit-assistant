import * as vscode from 'vscode';
import { UserFacingError } from '../core/errors';
import type { CommitInput, Language } from '../core/types';

/** 允许的 Conventional Commits type */
const ALLOWED_TYPES = [
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'perf',
  'test',
  'build',
  'ci',
  'chore',
  'revert',
];

const LANGUAGE_REQUIREMENT: Record<Language, string> = {
  'zh-CN': 'commit message 必须使用中文撰写（type、scope 保留英文 Conventional Commits 写法）。',
  en: 'The commit message must be written in English.',
};

/**
 * 组装 system 提示词。
 *
 * 内置要求 + 用户的 `instructions` 逐条追加。规范用自由文本表达，不做结构化白名单 ——
 * 用户想写什么就写什么。
 */
export class PromptBuilder {
  constructor(private readonly fs: vscode.FileSystem) {}

  async buildSystemPrompt(input: CommitInput, repoRoot?: vscode.Uri): Promise<string> {
    const requirements: string[] = [
      '你是一个 Git 提交信息助手。根据给定的 diff 生成一条提交信息。',
      '',
      '要求：',
      '- 使用 Conventional Commits 格式：`type(scope): subject`',
      `- type 只能取：${ALLOWED_TYPES.join('、')}`,
      '- scope 可以省略；subject 使用祈使句、简洁，不超过 72 个字符',
      '- 可以附带 body 与 footer（footer 放 BREAKING CHANGE 或 issue 引用）',
      '- **只输出提交信息本身**，不要任何解释、前言或 markdown 代码块',
      `- ${LANGUAGE_REQUIREMENT[input.language]}`,
    ];

    if (input.truncated) {
      // 模型必须知道它看到的不是全部改动，否则会漏写变更
      requirements.push(
        '- **diff 过长已被截断**，你看到的只是一部分改动。只描述你确实看到的，' +
          '不要编造没出现的内容，也不要因为看不到后半部分就断言改动只涉及某个文件',
      );
    }

    const sections: string[] = [requirements.join('\n')];

    for (const entry of input.instructions) {
      if (entry.text !== undefined && entry.text.trim() !== '') {
        sections.push(entry.text);
        continue;
      }

      if (entry.file !== undefined && entry.file.trim() !== '') {
        sections.push(await this.readRuleFile(entry.file, repoRoot));
      }
    }

    return sections.join('\n\n');
  }

  private async readRuleFile(file: string, repoRoot?: vscode.Uri): Promise<string> {
    if (!repoRoot) {
      throw new UserFacingError('未指定仓库根目录，无法解析规范文件');
    }

    const uri = vscode.Uri.joinPath(repoRoot, file);
    if (!isInside(repoRoot.fsPath, uri.fsPath)) {
      // `instructions` 可能来自仓库的 .vscode/settings.json，不能让它读到仓库之外的文件
      throw new UserFacingError(`规范文件必须位于仓库内：${file}`);
    }

    try {
      const content = await this.fs.readFile(uri);
      return new TextDecoder().decode(content);
    } catch (error) {
      throw new UserFacingError(
        `无法读取规范文件：${file}`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

/** 目标路径是否位于根目录之内 */
function isInside(root: string, target: string): boolean {
  const normalizedRoot = root.replace(/\\/g, '/').replace(/\/+$/, '');
  const normalizedTarget = target.replace(/\\/g, '/');
  return (
    normalizedTarget === normalizedRoot ||
    normalizedTarget.startsWith(`${normalizedRoot}/`)
  );
}
