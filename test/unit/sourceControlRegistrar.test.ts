import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from 'vscode';
import { __getRegisteredCommands, __resetMocks, __setActiveEditor, mockUri } from '../mocks/vscode';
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

  it('执行生成命令时把活动编辑器的目录传进去', async () => {
    const generate = vi.fn(async (): Promise<void> => undefined);
    registerSourceControlCommands(fakeContext, { generate });
    __setActiveEditor(mockUri('/repo/src/a.ts'));

    await vscodeExecute('gitCommitHelper.generateCommitMessage');

    expect(generate).toHaveBeenCalledWith('/repo/src/a.ts');
  });

  it('没有活动编辑器时传 undefined', async () => {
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

async function vscodeExecute(id: string): Promise<void> {
  const { commands } = await import('../mocks/vscode');
  await commands.executeCommand(id);
}
