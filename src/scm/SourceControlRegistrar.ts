import * as vscode from 'vscode';

export interface SourceControlCommandDeps {
  /** 生成 commit message 并写入目标仓库的输入框 */
  generate: (cwd?: string) => Promise<void>;
  /** 设置向导（Task 10 提供实现） */
  configure?: () => Promise<void>;
}

/**
 * 从菜单命令的参数里提取仓库路径。
 *
 * VS Code 在调用 `scm/inputBox` 菜单命令时会把该输入框所属仓库的 rootUri 作为第一个参数
 * 传进来（`scm/title` / `scm/repository` 则传带 `rootUri` 的对象）。这个参数是**唯一
 * 能准确指出"用户点了哪个仓库"**的信息 —— 用活动编辑器的路径代替它会把消息写进错误的仓库。
 */
function extractRepositoryPath(arg: unknown): string | undefined {
  if (arg === null || typeof arg !== 'object') {
    return undefined;
  }

  const candidate = arg as {
    rootUri?: { fsPath?: string };
    uri?: { fsPath?: string };
    fsPath?: string;
  };

  return (
    candidate.rootUri?.fsPath ??
    candidate.uri?.fsPath ??
    (typeof candidate.fsPath === 'string' ? candidate.fsPath : undefined)
  );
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
    vscode.commands.registerCommand('gitCommitHelper.generateCommitMessage', async (arg?: unknown) => {
      await deps.generate(extractRepositoryPath(arg));
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('gitCommitHelper.configure', async () => {
      await deps.configure?.();
    }),
  );
}
