import { UserFacingError } from '../core/errors';
import type { GitRepository, GitService } from '../git/GitService';

/** 把路径归一化成 POSIX 风格并去掉结尾斜杠，便于统一比较 */
function normalize(path: string): string {
  const posix = path.replace(/\\/g, '/');
  return posix.length > 1 && posix.endsWith('/') ? posix.slice(0, -1) : posix;
}

/**
 * 定位目标仓库。
 *
 * 匹配规则（对齐实战做法）：cwd 等于仓库根，或 cwd 落在仓库根之下（用 `root + '/'`
 * 拼接，避免 `/repo` 误匹配 `/repo-other`）。多个仓库同时命中时取根路径最长的那个，
 * 这样嵌套仓库会优先命中内层。
 *
 * 匹配不上就退回第一个仓库 —— 宁可退化，也不要凭空猜一个。
 */
export class RepositoryResolver {
  constructor(private readonly gitService: GitService) {}

  resolve(cwd?: string): GitRepository {
    const repositories = this.gitService.listRepositories();

    if (repositories.length === 0) {
      throw new UserFacingError('未检测到 Git 仓库');
    }

    if (cwd === undefined) {
      return repositories[0];
    }

    const target = normalize(cwd);
    const matches = repositories.filter((repository) => {
      const root = normalize(repository.rootUri.fsPath);
      return target === root || target.startsWith(`${root}/`);
    });

    if (matches.length === 0) {
      return repositories[0];
    }

    return matches.reduce((longest, candidate) =>
      normalize(candidate.rootUri.fsPath).length > normalize(longest.rootUri.fsPath).length
        ? candidate
        : longest,
    );
  }
}
