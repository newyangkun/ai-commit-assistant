import { beforeEach, describe, expect, it } from 'vitest';
import {
  __fireConfigurationChange,
  __resetMocks,
  __setConfiguration,
  mockSecretStorage,
} from '../mocks/vscode';
import { API_KEY_SECRET, ConfigurationService } from '../../src/config/ConfigurationService';

const secrets = mockSecretStorage;

function createService(): ConfigurationService {
  return new ConfigurationService(secrets);
}

describe('ConfigurationService', () => {
  beforeEach(() => {
    __resetMocks();
  });

  it('未配置时返回默认值', () => {
    expect(createService().get()).toEqual({
      baseUrl: '',
      model: '',
      language: 'zh-CN',
      instructions: [],
    });
  });

  it('读取已配置的值', () => {
    __setConfiguration({
      'ai.baseUrl': 'https://api.example.com/v1',
      'ai.model': 'my-model',
      language: 'en',
    });
    const config = createService().get();
    expect(config.baseUrl).toBe('https://api.example.com/v1');
    expect(config.model).toBe('my-model');
    expect(config.language).toBe('en');
  });

  it('丢弃既没有 text 也没有 file 的规则条目', () => {
    __setConfiguration({
      instructions: [{ text: '一条规则' }, { file: 'docs/rules.md' }, {}],
    });
    expect(createService().get().instructions).toEqual([
      { text: '一条规则' },
      { file: 'docs/rules.md' },
    ]);
  });

  it('baseUrl 或 model 为空时缺少必需值', () => {
    __setConfiguration({ 'ai.baseUrl': 'https://api.example.com/v1' });
    expect(createService().hasRequiredValues()).toBe(false);

    __setConfiguration({ 'ai.baseUrl': 'https://api.example.com/v1', 'ai.model': 'm' });
    expect(createService().hasRequiredValues()).toBe(true);
  });

  it('空白字符串不算已配置', () => {
    __setConfiguration({ 'ai.baseUrl': '   ', 'ai.model': 'm' });
    expect(createService().hasRequiredValues()).toBe(false);
  });

  it('API Key 从 SecretStorage 读出', async () => {
    const service = createService();
    expect(await service.getApiKey()).toBeUndefined();

    await secrets.store(API_KEY_SECRET, 'sk-test');
    expect(await service.getApiKey()).toBe('sk-test');
  });

  it('不提供写密钥的方法（写入由设置向导负责，避免出现第二个写入口）', () => {
    expect('setApiKey' in createService()).toBe(false);
  });

  it('配置变更时通知监听者', () => {
    const service = createService();
    let called = 0;
    service.onDidChange(() => {
      called += 1;
    });

    __fireConfigurationChange();
    expect(called).toBe(1);
  });

  it('dispose 之后不再通知', () => {
    const service = createService();
    let called = 0;
    const disposable = service.onDidChange(() => {
      called += 1;
    });

    disposable.dispose();
    __fireConfigurationChange();
    expect(called).toBe(0);
  });
});
