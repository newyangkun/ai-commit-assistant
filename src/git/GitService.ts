import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { UserFacingError } from '../core/errors';

const execFileAsync = promisify(execFile);

/** git 扩展的 id */
const GIT_EXTENSION_ID = 'vscode.git';

/** git diff --cached 的输出上限（20MB），超出会被截断并报错 */
const MAX_DIFF_BUFFER = 20 * 1024 * 1024;

/** 一个 Git 仓库：根目录 + 它的提交输入框 */
export interface GitRepository {
  rootUri: vscode.Uri;
  inputBox: { value: string };
}

interface GitApiRepository {
  rootUri: vscode.Uri;
  inputBox: { value: string };
}

interface GitApi {
  repositories: GitApiRepository[];
}

interface GitExtensionExports {
  getAPI(version: 1): GitApi;
}

/**
 * 仓库枚举走 git 扩展 API；diff 内容走 git CLI。
 *
 * 之所以不用 `repository.diff()`：那个 API 的签名跨版本变过（`diff(cached)` → `diff(index)`），
 * 而且不好测。git CLI 的输出完全可控，也便于用临时仓库做真实测试。
 */
export class GitService {
  constructor(private readonly gitPath: string = 'git') {}

  /**
   * 列出当前工作区里的 Git 仓库；git 扩展不可用时返回空数组。
   *
   * 扩展在激活前 `exports` 是 undefined，所以要先 `activate()` —— 否则会把
   * 「还没激活」误报成「没有仓库」。
   */
  async listRepositories(): Promise<GitRepository[]> {
    try {
      const extension = vscode.extensions.getExtension<GitExtensionExports | undefined>(
        GIT_EXTENSION_ID,
      );
      if (!extension) {
        return [];
      }

      const exports = extension.exports ?? (await extension.activate());
      const api = exports?.getAPI(1);
      const repositories = api?.repositories ?? [];

      return repositories.map((repository) => ({
        rootUri: repository.rootUri,
        inputBox: repository.inputBox,
      }));
    } catch {
      return [];
    }
  }

  /** 读取暂存区的变更（`git diff --cached`） */
  async getStagedDiff(rootUri: vscode.Uri): Promise<string> {
    try {
      const { stdout } = await execFileAsync(
        this.gitPath,
        ['-C', rootUri.fsPath, 'diff', '--cached'],
        { maxBuffer: MAX_DIFF_BUFFER },
      );
      return stdout;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        throw new UserFacingError('未找到 git 可执行文件，请确认已安装 Git 并在 PATH 中');
      }
      throw new UserFacingError(
        '读取暂存区变更失败',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
