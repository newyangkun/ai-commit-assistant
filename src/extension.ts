import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext): void {
  const channel = vscode.window.createOutputChannel('Git Commit Helper');
  context.subscriptions.push(channel);

  context.subscriptions.push(
    vscode.commands.registerCommand('gitCommitHelper.noop', () => {
      channel.appendLine('Git Commit Helper 已激活');
    }),
  );
}
