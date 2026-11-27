import { beforeEach, describe, expect, it } from 'vitest';
import type { ExtensionContext } from 'vscode';
import { __getRegisteredCommands, __resetMocks } from '../mocks/vscode';
import { activate } from '../../src/extension';

const fakeContext = { subscriptions: [] } as unknown as ExtensionContext;

describe('extension 激活', () => {
  beforeEach(() => {
    __resetMocks();
  });

  it('激活时不抛异常', () => {
    expect(() => activate(fakeContext)).not.toThrow();
  });

  it('注册了命令', () => {
    activate(fakeContext);
    expect(__getRegisteredCommands()).toContain('gitCommitHelper.noop');
  });

  it('把注册的命令放进 context.subscriptions', () => {
    activate(fakeContext);
    expect(fakeContext.subscriptions.length).toBeGreaterThan(0);
  });
});
