import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { UserFacingError } from '../core/errors';

const execFileAsync = promisify(execFile);

/** git 扩展的 id */
const GIT_EXTENSION_ID = 'vscode.git';

/** git diff --cached 的输出上限（20MB），超出会被截断并报错 */
const MAX_DIFF_BUFFER = 20 * 1024 * 1024;

/** 未跟踪文件超过这个体积就不读（多半是二进制或生成物） */
const MAX_UNTRACKED_FILE_BYTES = 512 * 1024;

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
    return this.runGit(['-C', rootUri.fsPath, 'diff', '--cached']);
  }

  /**
   * 读取工作区的变更：已跟踪文件的未暂存改动 + 未跟踪文件的新增内容。
   *
   * 未跟踪文件在 Source Control 的「Changes」里是可见的，但 `git diff` 不包含它们，
   * 所以这里为它们合成一段 diff，好让后续的过滤、脱敏、统计逻辑照常工作。
   */
  async getWorkingTreeDiff(rootUri: vscode.Uri): Promise<string> {
    const tracked = await this.runGit(['-C', rootUri.fsPath, 'diff']);
    const untracked = await this.collectUntrackedDiff(rootUri);

    return [tracked, untracked].filter((part) => part.trim() !== '').join('\n');
  }

  /** 把未跟踪文件合成为 diff 块 */
  private async collectUntrackedDiff(rootUri: vscode.Uri): Promise<string> {
    const output = await this.runGit([
      '-C',
      rootUri.fsPath,
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
    ]);

    const blocks: string[] = [];
    for (const relativePath of output.split('\0').filter((path) => path !== '')) {
      const block = await this.readUntrackedFile(rootUri.fsPath, relativePath);
      if (block !== undefined) {
        blocks.push(block);
      }
    }

    return blocks.join('\n');
  }

  /** 读一个未跟踪文件并合成 diff 块；二进制或过大的文件跳过 */
  private async readUntrackedFile(
    rootPath: string,
    relativePath: string,
  ): Promise<string | undefined> {
    try {
      const fullPath = join(rootPath, relativePath);
      const fileStat = await stat(fullPath);
      if (!fileStat.isFile() || fileStat.size > MAX_UNTRACKED_FILE_BYTES) {
        return undefined;
      }

      const buffer = await readFile(fullPath);
      if (buffer.indexOf(0) !== -1) {
        return undefined; // 二进制文件
      }

      const lines = buffer.toString('utf8').split('\n');
      if (lines[lines.length - 1] === '') {
        lines.pop();
      }

      return [
        `diff --git a/${relativePath} b/${relativePath}`,
        'new file mode 100644',
        '--- /dev/null',
        `+++ b/${relativePath}`,
        `@@ -0,0 +1,${lines.length} @@`,
        ...lines.map((line) => `+${line}`),
      ].join('\n');
    } catch {
      return undefined;
    }
  }

  /** 执行一条 git 命令并返回标准输出 */
  private async runGit(args: string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync(this.gitPath, args, {
        maxBuffer: MAX_DIFF_BUFFER,
      });
      return stdout;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        throw new UserFacingError('未找到 git 可执行文件，请确认已安装 Git 并在 PATH 中');
      }
      throw new UserFacingError(
        '读取 Git 变更失败',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
