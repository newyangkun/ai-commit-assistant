import * as vscode from 'vscode';

export interface SourceControlCommandDeps {
  /** 生成 commit message 并写入目标仓库的输入框 */
  generate: (cwd?: string) => Promise<void>;
  /** 设置向导（Task 10 提供实现） */
  configure?: () => Promise<void>;
}

/**
 * 注册 Source Control 相关的命令。
 *
 * `scm/inputBox` 与 `scm/title` / `scm/repository` 贡献的是同一条命令，
 * 因此两种挂载点的行为完全一致。
 */
export function registerSourceControlCommands(
  context: vscode.ExtensionContext,
  deps: SourceControlCommandDeps,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('gitCommitHelper.generateCommitMessage', async () => {
      const cwd = vscode.window.activeTextEditor?.document.uri.fsPath;
      await deps.generate(cwd);
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('gitCommitHelper.configure', async () => {
      await deps.configure?.();
    }),
  );
}
