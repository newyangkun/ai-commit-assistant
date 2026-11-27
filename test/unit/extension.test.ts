import { beforeEach, describe, expect, it } from 'vitest';
import type { ExtensionContext } from 'vscode';
import { __getRegisteredCommands, __resetMocks, mockSecretStorage } from '../mocks/vscode';
import { activate } from '../../src/extension';

const fakeContext = {
  subscriptions: [],
  secrets: mockSecretStorage,
} as unknown as ExtensionContext;

describe('extension 激活', () => {
  beforeEach(() => {
    __resetMocks();
    fakeContext.subscriptions.length = 0;
  });

  it('激活时不抛异常', () => {
    expect(() => activate(fakeContext)).not.toThrow();
  });

  it('注册了生成与设置命令', () => {
    activate(fakeContext);
    const commands = __getRegisteredCommands();
    expect(commands).toContain('gitCommitHelper.generateCommitMessage');
    expect(commands).toContain('gitCommitHelper.configure');
  });

  it('把注册的命令放进 context.subscriptions', () => {
    activate(fakeContext);
    expect(fakeContext.subscriptions.length).toBeGreaterThan(0);
  });
});
