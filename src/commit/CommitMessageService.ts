import type * as vscode from 'vscode';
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

  async generate(cwd?: string): Promise<void> {
    const startedAt = Date.now();

    try {
      const repository = this.resolver.resolve(cwd);

      const rawDiff = await this.gitService.getStagedDiff(repository.rootUri);
      if (rawDiff.trim() === '') {
        this.ui.showInfo('没有已暂存的变更，请先 stage 文件');
        return;
      }

      const diff = this.diffProcessor.process(rawDiff);

      const config = this.config.get(repository.rootUri);
      const apiKey = await this.config.getApiKey();
      if (config.baseUrl.trim() === '' || config.model.trim() === '' || !apiKey) {
        this.ui.showError('请先执行「Git Commit Helper: 设置接口与密钥」');
        return;
      }

      const input: CommitInput = {
        diff: diff.text,
        changedFiles: diff.files,
        stats: diff.stats,
        language: config.language,
        instructions: config.instructions,
      };

      const provider = this.providerFactory(config, apiKey, repository.rootUri);
      const candidates = await provider.generateCommitMessage(input);
      if (candidates.length === 0) {
        throw new UserFacingError('AI 未返回 commit message');
      }

      const message = this.responseParser.parse(candidates[0]);
      this.sourceControl.fill(repository, message);
      this.logger.log(
        `已生成 commit message（模型 ${config.model}，耗时 ${Date.now() - startedAt}ms）`,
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
      this.logger.log(
        `错误详情：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
