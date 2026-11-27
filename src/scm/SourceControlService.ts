import type { GitRepository } from '../git/GitService';

/** 把 commit message 写进仓库的提交输入框 */
export class SourceControlService {
  /**
   * 直接覆盖输入框内容。
   *
   * 不做确认、不做选区、不做聚焦 —— 与 Copilot / CodeBuddy / TabAI 的行为一致。
   */
  fill(repository: GitRepository, message: string): void {
    repository.inputBox.value = message;
  }
}
