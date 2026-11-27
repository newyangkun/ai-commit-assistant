import type { GitRepository, GitService } from '../git/GitService';

/** 把路径归一化成 POSIX 风格并去掉结尾斜杠，便于统一比较 */
function normalize(path: string): string {
  const posix = path.replace(/\\/g, '/');
  return posix.length > 1 && posix.endsWith('/') ? posix.slice(0, -1) : posix;
}

/**
 * 定位目标仓库。
 *
 * 匹配规则（对齐实战做法）：路径等于仓库根，或落在仓库根之下（用 `root + '/'` 拼接，
 * 避免 `/repo` 误匹配 `/repo-other`）。多个仓库同时命中时取根路径最长的那个，
 * 这样嵌套仓库会优先命中内层。
 *
 * **匹配不上时返回 undefined，而不是随便取一个仓库** —— 取第一个仓库正是 TabAI 踩过的坑
 * （多根工作区把消息写进了错误的仓库）。
 */
export class RepositoryResolver {
  constructor(private readonly gitService: GitService) {}

  /** 当前工作区里的全部仓库 */
  list(): Promise<GitRepository[]> {
    return this.gitService.listRepositories();
  }

  /** 按路径定位唯一仓库；无法确定时返回 undefined */
  resolveByPath(repositories: GitRepository[], cwd?: string): GitRepository | undefined {
    if (cwd === undefined) {
      return undefined;
    }

    const target = normalize(cwd);
    const matches = repositories.filter((repository) => {
      const root = normalize(repository.rootUri.fsPath);
      return target === root || target.startsWith(`${root}/`);
    });

    if (matches.length === 0) {
      return undefined;
    }

    return matches.reduce((longest, candidate) =>
      normalize(candidate.rootUri.fsPath).length > normalize(longest.rootUri.fsPath).length
        ? candidate
        : longest,
    );
  }
}
