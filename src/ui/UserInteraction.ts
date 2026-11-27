import * as vscode from 'vscode';

/** 与用户交互：错误提示与普通提示 */
export class UserInteraction {
  showError(message: string): void {
    void vscode.window.showErrorMessage(message);
  }

  showInfo(message: string): void {
    void vscode.window.showInformationMessage(message);
  }
}
