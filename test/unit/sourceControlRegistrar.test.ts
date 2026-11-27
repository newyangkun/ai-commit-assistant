import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from 'vscode';
import { __getRegisteredCommands, __resetMocks, mockUri } from '../mocks/vscode';
import { registerSourceControlCommands } from '../../src/scm/SourceControlRegistrar';

const fakeContext = { subscriptions: [] } as unknown as ExtensionContext;

describe('registerSourceControlCommands', () => {
  beforeEach(() => {
    __resetMocks();
    fakeContext.subscriptions.length = 0;
  });

  it('注册生成与设置两个命令', () => {
    registerSourceControlCommands(fakeContext, { generate: async () => undefined });

    const commands = __getRegisteredCommands();
    expect(commands).toContain('gitCommitHelper.generateCommitMessage');
    expect(commands).toContain('gitCommitHelper.configure');
  });

  it('优先使用命令参数里的仓库路径', async () => {
    const generate = vi.fn(async (): Promise<void> => undefined);
    registerSourceControlCommands(fakeContext, { generate });

    await vscodeExecute('gitCommitHelper.generateCommitMessage', mockUri('/repo-b'));

    expect(generate).toHaveBeenCalledWith('/repo-b');
  });

  it('命令参数是带 rootUri 的对象时也能取到仓库路径', async () => {
    const generate = vi.fn(async (): Promise<void> => undefined);
    registerSourceControlCommands(fakeContext, { generate });

    await vscodeExecute('gitCommitHelper.generateCommitMessage', { rootUri: mockUri('/repo-c') });

    expect(generate).toHaveBeenCalledWith('/repo-c');
  });

  it('没有命令参数时传 undefined', async () => {
    const generate = vi.fn(async (): Promise<void> => undefined);
    registerSourceControlCommands(fakeContext, { generate });

    await vscodeExecute('gitCommitHelper.generateCommitMessage');

    expect(generate).toHaveBeenCalledWith(undefined);
  });

  it('注册的命令放进 context.subscriptions', () => {
    registerSourceControlCommands(fakeContext, { generate: async () => undefined });

    expect(fakeContext.subscriptions.length).toBeGreaterThan(0);
  });
});

async function vscodeExecute(id: string, ...args: unknown[]): Promise<void> {
  const { commands } = await import('../mocks/vscode');
  await commands.executeCommand(id, ...args);
}
