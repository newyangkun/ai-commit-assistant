import * as vscode from 'vscode';
import { OpenAICompatibleProvider } from './ai/OpenAICompatibleProvider';
import { PromptBuilder } from './ai/PromptBuilder';
import { ResponseParser } from './ai/ResponseParser';
import { CommitMessageService } from './commit/CommitMessageService';
import { ConfigurationService, runConfigureWizard } from './config/ConfigurationService';
import { DiffProcessor } from './git/DiffProcessor';
import { GitService } from './git/GitService';
import { RepositoryResolver } from './scm/RepositoryResolver';
import { SourceControlService } from './scm/SourceControlService';
import { registerSourceControlCommands } from './scm/SourceControlRegistrar';
import { UserInteraction } from './ui/UserInteraction';
import { Logger } from './util/logger';

export function activate(context: vscode.ExtensionContext): void {
  const channel = vscode.window.createOutputChannel('AI Commit Assistant');
  context.subscriptions.push(channel);

  const logger = new Logger(channel);
  const ui = new UserInteraction();
  const config = new ConfigurationService(context.secrets);
  const gitService = new GitService();
  const promptBuilder = new PromptBuilder(vscode.workspace.fs);

  const commitMessageService = new CommitMessageService(
    new RepositoryResolver(gitService),
    gitService,
    new DiffProcessor(),
    config,
    (resolved, apiKey, repoRoot) =>
      new OpenAICompatibleProvider(resolved.baseUrl, resolved.model, apiKey, {}, {
        buildSystemPrompt: (input) => promptBuilder.buildSystemPrompt(input, repoRoot),
      }),
    new SourceControlService(),
    new ResponseParser(),
    ui,
    logger,
  );

  registerSourceControlCommands(context, {
    generate: (cwd) => commitMessageService.generate(cwd),
    configure: async () => {
      const current = config.get();
      const result = await runConfigureWizard(
        {
          showInput: (options) => vscode.window.showInputBox(options),
          showInfo: (message) => {
            void vscode.window.showInformationMessage(message);
          },
        },
        context.secrets,
        () => current.baseUrl,
        () => current.model,
        context.globalState,
      );
      if (result) {
        ui.showInfo('接口与密钥已保存');
      }
    },
  });

  context.subscriptions.push(
    config.onDidChange(() => {
      logger.log('配置已更新');
    }),
  );
}
