import { beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  __isExtensionActivated,
  __resetMocks,
  __setExtension,
  __setRepositories,
  mockUri,
} from '../mocks/vscode';
import { GitService } from '../../src/git/GitService';
import { createTempRepo, stageFile, writeFileInRepo } from '../helpers/gitRepo';

function gitApiExtension(repositories: unknown[]): unknown {
  return {
    getAPI: () => ({ repositories }),
  };
}

describe('GitService.listRepositories', () => {
  beforeEach(() => {
    __resetMocks();
  });

  it('返回 git 扩展报告的仓库', async () => {
    __setRepositories([
      { rootUri: mockUri('/repo-a'), inputBox: { value: '' } },
      { rootUri: mockUri('/repo-b'), inputBox: { value: 'x' } },
    ]);
    __setExtension('vscode.git', gitApiExtension([{ rootUri: mockUri('/repo-a'), inputBox: { value: '' } }]));

    const repositories = await new GitService().listRepositories();

    expect(repositories).toHaveLength(1);
    expect(repositories[0].rootUri.fsPath).toBe('/repo-a');
  });

  it('没有安装 git 扩展时返回空数组', async () => {
    expect(await new GitService().listRepositories()).toEqual([]);
  });

  it('git 扩展抛错时返回空数组', async () => {
    __setExtension('vscode.git', {
      getAPI: () => {
        throw new Error('boom');
      },
    });
    expect(await new GitService().listRepositories()).toEqual([]);
  });

  it('git 扩展尚未激活时先激活再取仓库', async () => {
    __setExtension('vscode.git', gitApiExtension([{ rootUri: mockUri('/repo-a'), inputBox: { value: '' } }]));

    const repositories = await new GitService().listRepositories();

    expect(repositories).toHaveLength(1);
    expect(__isExtensionActivated('vscode.git')).toBe(true);
  });
});

describe('GitService.getStagedDiff', () => {
  it('返回暂存区的变更内容', async () => {
    const repo = await createTempRepo({ 'a.txt': 'one\n' });
    await stageFile(repo, 'a.txt', 'one\ntwo\n');

    const diff = await new GitService().getStagedDiff(mockUri(repo));

    expect(diff).toContain('a.txt');
    expect(diff).toContain('+two');
  });

  it('未暂存的改动不出现', async () => {
    const repo = await createTempRepo({ 'a.txt': 'one\n' });
    await writeFileInRepo(repo, 'a.txt', 'changed\n');

    const diff = await new GitService().getStagedDiff(mockUri(repo));

    expect(diff).toBe('');
  });

  it('新建并暂存的文件也会出现在 diff 里', async () => {
    const repo = await createTempRepo({ 'a.txt': 'one\n' });
    await stageFile(repo, join('nested', 'b.txt'), 'new file\n');

    const diff = await new GitService().getStagedDiff(mockUri(repo));

    expect(diff).toContain('nested/b.txt');
  });

  it('找不到 git 可执行文件时抛出可读错误', async () => {
    await expect(
      new GitService('/nonexistent/git-binary').getStagedDiff(mockUri('/tmp')),
    ).rejects.toThrow('未找到 git');
  });
});
