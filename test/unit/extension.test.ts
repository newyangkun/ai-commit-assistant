import { beforeEach, describe, expect, it } from 'vitest';
import type { ExtensionContext } from 'vscode';
import {
  __getRegisteredCommands,
  __getShownInfos,
  __resetMocks,
  __setInputBoxResults,
  commands,
  mockGlobalState,
  mockSecretStorage,
  workspace,
} from '../mocks/vscode';
import { API_KEY_SECRET } from '../../src/config/ConfigurationService';
import { activate } from '../../src/extension';

const fakeContext = {
  subscriptions: [],
  secrets: mockSecretStorage,
  globalState: mockGlobalState,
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
    const registered = __getRegisteredCommands();
    expect(registered).toContain('gitCommitHelper.generateCommitMessage');
    expect(registered).toContain('gitCommitHelper.configure');
  });

  it('把注册的命令放进 context.subscriptions', () => {
    activate(fakeContext);
    expect(fakeContext.subscriptions.length).toBeGreaterThan(0);
  });

  it('执行设置命令会保存接口地址、模型名与密钥', async () => {
    __setInputBoxResults(['https://api.example.com/v1', 'my-model', 'sk-test']);
    activate(fakeContext);

    await commands.executeCommand('gitCommitHelper.configure');

    expect(await mockSecretStorage.get(API_KEY_SECRET)).toBe('sk-test');
    const config = workspace.getConfiguration('gitCommitHelper');
    expect(config.get<string>('ai.baseUrl')).toBe('https://api.example.com/v1');
    expect(config.get<string>('ai.model')).toBe('my-model');
  });

  it('设置被取消时不写入任何东西', async () => {
    __setInputBoxResults(['https://api.example.com/v1', undefined, 'sk-test']);
    activate(fakeContext);

    await commands.executeCommand('gitCommitHelper.configure');

    expect(await mockSecretStorage.get(API_KEY_SECRET)).toBeUndefined();
  });

  it('同一个接口地址再次设置时不再弹隐私告知', async () => {
    const privacyNotices = () =>
      __getShownInfos().filter((message) => message.includes('提交变更内容将发送到'));

    __setInputBoxResults(['https://api.example.com/v1', 'my-model', 'sk-test']);
    activate(fakeContext);
    await commands.executeCommand('gitCommitHelper.configure');
    expect(privacyNotices().length).toBe(1);

    __setInputBoxResults(['https://api.example.com/v1', 'my-model', 'sk-second']);
    await commands.executeCommand('gitCommitHelper.configure');

    expect(privacyNotices().length).toBe(1);
    expect(await mockSecretStorage.get(API_KEY_SECRET)).toBe('sk-second');
  });
});
