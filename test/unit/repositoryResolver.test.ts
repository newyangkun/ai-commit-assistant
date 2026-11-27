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

describe('RepositoryResolver.resolve', () => {
  beforeEach(() => {
    __resetMocks();
  });

  it('cwd 等于仓库根时命中该仓库', () => {
    withRepositories(['/repo-a', '/repo-b']);

    const resolved = new RepositoryResolver(new GitService()).resolve('/repo-a');

    expect(resolved.rootUri.fsPath).toBe('/repo-a');
  });

  it('cwd 在仓库子目录里时命中该仓库', () => {
    withRepositories(['/repo-a']);

    const resolved = new RepositoryResolver(new GitService()).resolve('/repo-a/src/deep');

    expect(resolved.rootUri.fsPath).toBe('/repo-a');
  });

  it('形似路径不误匹配：/repo 与 /repo-other', () => {
    withRepositories(['/repo', '/repo-other']);

    const resolved = new RepositoryResolver(new GitService()).resolve('/repo-other/src');

    expect(resolved.rootUri.fsPath).toBe('/repo-other');
  });

  it('嵌套仓库取最长匹配', () => {
    withRepositories(['/repo', '/repo/packages/sub']);

    const resolved = new RepositoryResolver(new GitService()).resolve('/repo/packages/sub/src');

    expect(resolved.rootUri.fsPath).toBe('/repo/packages/sub');
  });

  it('cwd 不在任何仓库里时退回第一个仓库', () => {
    withRepositories(['/repo-a', '/repo-b']);

    const resolved = new RepositoryResolver(new GitService()).resolve('/elsewhere');

    expect(resolved.rootUri.fsPath).toBe('/repo-a');
  });

  it('没有 cwd 时退回第一个仓库', () => {
    withRepositories(['/repo-a', '/repo-b']);

    const resolved = new RepositoryResolver(new GitService()).resolve();

    expect(resolved.rootUri.fsPath).toBe('/repo-a');
  });

  it('路径含空格与中文时也能命中', () => {
    withRepositories(['/我的 项目']);

    const resolved = new RepositoryResolver(new GitService()).resolve('/我的 项目/src');

    expect(resolved.rootUri.fsPath).toBe('/我的 项目');
  });

  it('Windows 风格路径也能命中', () => {
    withRepositories(['C:/work/repo']);

    const resolved = new RepositoryResolver(new GitService()).resolve('C:\\work\\repo\\src');

    expect(resolved.rootUri.fsPath).toBe('C:/work/repo');
  });

  it('一个仓库都没有时报错', () => {
    withRepositories([]);

    expect(() => new RepositoryResolver(new GitService()).resolve()).toThrow('未检测到 Git 仓库');
  });
});
