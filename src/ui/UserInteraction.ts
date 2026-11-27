import { basename } from 'node:path';
import * as vscode from 'vscode';
import type { GitRepository } from '../git/GitService';

/** 与用户交互：错误提示、普通提示、仓库选择 */
export class UserInteraction {
  showError(message: string): void {
    void vscode.window.showErrorMessage(message);
  }

  showInfo(message: string): void {
    void vscode.window.showInformationMessage(message);
  }

  /**
   * 多仓库且无法自动判断目标时，让用户选一个。
   *
   * 返回 undefined 表示用户取消。
   */
  async pickRepository(repositories: GitRepository[]): Promise<GitRepository | undefined> {
    const items = repositories.map((repository) => ({
      label: basename(repository.rootUri.fsPath),
      description: repository.rootUri.fsPath,
      repository,
    }));

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: '选择要生成 commit message 的仓库',
    });

    return picked?.repository;
  }
}
