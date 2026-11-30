import * as vscode from 'vscode';
import type { ResponseParser } from '../ai/ResponseParser';
import type { LlmProvider } from '../ai/LlmProvider';
import type { ResolvedConfig, ConfigurationService } from '../config/ConfigurationService';
import { UserFacingError } from '../core/errors';
import type { CommitInput } from '../core/types';
import type { DiffProcessor } from '../git/DiffProcessor';
import type { GitService } from '../git/GitService';
import type { RepositoryResolver } from '../scm/RepositoryResolver';
import type { SourceControlService } from '../scm/SourceControlService';
import type { UserInteraction } from '../ui/UserInteraction';
import type { Logger } from '../util/logger';

/**
 * Provider 的创建方式。`repoRoot` 传进来，是为了让 Provider 能按当前仓库解析
 * `instructions` 里的 `{file}` 规则。
 */
export type ProviderFactory = (
  config: ResolvedConfig,
  apiKey: string,
  repoRoot: vscode.Uri,
) => LlmProvider;

/**
 * 编排整条流水线：定位仓库 → 读 staged → 处理 → 生成 → 写入输入框。
 *
 * 任何一步失败都只提示错误，**不修改输入框** —— 用户已有的内容必须原封不动。
 */
export class CommitMessageService {
  constructor(
    private readonly resolver: RepositoryResolver,
    private readonly gitService: GitService,
    private readonly diffProcessor: DiffProcessor,
    private readonly config: ConfigurationService,
    private readonly providerFactory: ProviderFactory,
    private readonly sourceControl: SourceControlService,
    private readonly responseParser: ResponseParser,
    private readonly ui: UserInteraction,
    private readonly logger: Logger,
  ) {}

  /**
   * 生成 commit message 并写入目标仓库的输入框。
   *
   * @param hint 目标仓库的路径 —— 来自菜单命令的参数（用户点了哪个仓库的按钮）。
   *             传不进来时：只有一个仓库就直接用；多个仓库则让用户选。
   */
  async generate(hint?: string): Promise<void> {
    const startedAt = Date.now();

    try {
      const repository = await this.pickRepository(hint);
      if (!repository) {
        return;
      }

      // 优先用暂存区；暂存区为空时改用工作区的改动（未暂存的修改 + 未跟踪文件）
      let rawDiff = await this.gitService.getStagedDiff(repository.rootUri);
      let source = '暂存区';
      if (rawDiff.trim() === '') {
        rawDiff = await this.gitService.getWorkingTreeDiff(repository.rootUri);
        source = '工作区';
      }

      if (rawDiff.trim() === '') {
        this.ui.showInfo('没有检测到变更（暂存区和工作区都是空的）');
        return;
      }

      const diff = this.diffProcessor.process(rawDiff);
      if (diff.text.trim() === '') {
        this.ui.showInfo('变更都被过滤掉了（均为二进制文件或生成物），没有可提交的内容');
        return;
      }

      const apiKey = await this.config.getApiKey();
      if (!this.config.hasRequiredValues(repository.rootUri) || !apiKey) {
        this.ui.showError('请先执行「AI Commit Assistant: 设置接口与密钥」');
        return;
      }

      const config = this.config.get(repository.rootUri);
      const input: CommitInput = {
        diff: diff.text,
        changedFiles: diff.files,
        truncated: diff.truncated,
        language: config.language,
        instructions: config.instructions,
      };

      const provider = this.providerFactory(config, apiKey, repository.rootUri);
      const candidates = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: '正在生成 commit message…',
        },
        async () => provider.generateCommitMessage(input),
      );
      if (candidates.length === 0) {
        throw new UserFacingError('AI 未返回 commit message');
      }

      const message = this.responseParser.parse(candidates[0]);
      this.sourceControl.fill(repository, message);
      this.logger.log(
        `已生成 commit message（模型 ${config.model}，耗时 ${Date.now() - startedAt}ms，数据来自${source}）`,
      );
    } catch (error) {
      if (error instanceof UserFacingError) {
        this.ui.showError(error.message);
        if (error.detail) {
          this.logger.log(`错误详情：${error.detail}`);
        }
        return;
      }
      // 未知错误不把原文抛给用户，避免意外带出敏感信息
      this.ui.showError('生成 commit message 时发生未知错误');
      this.logger.log(`错误详情：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * 确定目标仓库：命令参数优先；只有一个仓库时直接用；多个且定不下来时让用户选。
   *
   * **绝不"随便取一个仓库"** —— 写错仓库是这个插件最严重的失败模式。
   */
  private async pickRepository(hint?: string) {
    const repositories = await this.resolver.list();
    if (repositories.length === 0) {
      throw new UserFacingError('未检测到 Git 仓库');
    }

    const matched = this.resolver.resolveByPath(repositories, hint);
    if (matched) {
      return matched;
    }

    if (repositories.length === 1) {
      return repositories[0];
    }

    return this.ui.pickRepository(repositories);
  }
}
