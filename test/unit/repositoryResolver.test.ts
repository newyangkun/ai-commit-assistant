import { beforeEach, describe, expect, it } from 'vitest';
import { __resetMocks, __setExtension, mockUri } from '../mocks/vscode';
import { GitService } from '../../src/git/GitService';
import { RepositoryResolver } from '../../src/scm/RepositoryResolver';

function withRepositories(paths: string[]): void {
  __setExtension('vscode.git', {
    getAPI: () => ({
      repositories: paths.map((path) => ({ rootUri: mockUri(path), inputBox: { value: '' } })),
    }),
  });
}

describe('RepositoryResolver', () => {
  beforeEach(() => {
    __resetMocks();
  });

  it('list 返回全部仓库', async () => {
    withRepositories(['/repo-a', '/repo-b']);

    const repositories = await new RepositoryResolver(new GitService()).list();

    expect(repositories.map((r) => r.rootUri.fsPath)).toEqual(['/repo-a', '/repo-b']);
  });

  it('路径等于仓库根时命中该仓库', async () => {
    withRepositories(['/repo-a', '/repo-b']);
    const resolver = new RepositoryResolver(new GitService());
    const repositories = await resolver.list();

    const resolved = resolver.resolveByPath(repositories, '/repo-a');

    expect(resolved?.rootUri.fsPath).toBe('/repo-a');
  });

  it('路径在仓库子目录里时命中该仓库', async () => {
    withRepositories(['/repo-a']);
    const resolver = new RepositoryResolver(new GitService());
    const repositories = await resolver.list();

    const resolved = resolver.resolveByPath(repositories, '/repo-a/src/deep');

    expect(resolved?.rootUri.fsPath).toBe('/repo-a');
  });

  it('形似路径不误匹配：/repo 与 /repo-other', async () => {
    withRepositories(['/repo', '/repo-other']);
    const resolver = new RepositoryResolver(new GitService());
    const repositories = await resolver.list();

    const resolved = resolver.resolveByPath(repositories, '/repo-other/src');

    expect(resolved?.rootUri.fsPath).toBe('/repo-other');
  });

  it('嵌套仓库取最长匹配', async () => {
    withRepositories(['/repo', '/repo/packages/sub']);
    const resolver = new RepositoryResolver(new GitService());
    const repositories = await resolver.list();

    const resolved = resolver.resolveByPath(repositories, '/repo/packages/sub/src');

    expect(resolved?.rootUri.fsPath).toBe('/repo/packages/sub');
  });

  it('没有路径时返回 undefined', async () => {
    withRepositories(['/repo-a', '/repo-b']);
    const resolver = new RepositoryResolver(new GitService());
    const repositories = await resolver.list();

    expect(resolver.resolveByPath(repositories, undefined)).toBeUndefined();
  });

  it('路径不属于任何仓库时返回 undefined（绝不退回第一个仓库）', async () => {
    withRepositories(['/repo-a', '/repo-b']);
    const resolver = new RepositoryResolver(new GitService());
    const repositories = await resolver.list();

    expect(resolver.resolveByPath(repositories, '/elsewhere')).toBeUndefined();
  });

  it('路径含空格与中文时也能命中', async () => {
    withRepositories(['/我的 项目']);
    const resolver = new RepositoryResolver(new GitService());
    const repositories = await resolver.list();

    const resolved = resolver.resolveByPath(repositories, '/我的 项目/src');

    expect(resolved?.rootUri.fsPath).toBe('/我的 项目');
  });

  it('Windows 风格路径也能命中', async () => {
    withRepositories(['C:/work/repo']);
    const resolver = new RepositoryResolver(new GitService());
    const repositories = await resolver.list();

    const resolved = resolver.resolveByPath(repositories, 'C:\\work\\repo\\src');

    expect(resolved?.rootUri.fsPath).toBe('C:/work/repo');
  });
});
