import { beforeEach, describe, expect, it } from 'vitest';
import { __resetMocks, __setConfiguration } from '../mocks/vscode';
import {
  API_KEY_SECRET,
  NOTICE_ACK_KEY,
  runConfigureWizard,
} from '../../src/config/ConfigurationService';

interface InputOptions {
  prompt: string;
  value?: string;
  password?: boolean;
}

interface Recorder {
  ui: {
    showInput(options: InputOptions): Promise<string | undefined>;
    showInfo(message: string): void;
  };
  secrets: { store(key: string, value: string): Promise<void> };
  notice: {
    get(key: string): string | undefined;
    update(key: string, value: string | undefined): Promise<void>;
  };
  calls: string[];
  notices: string[];
  inputOptions: InputOptions[];
  stored: Map<string, string>;
  noticeState: Map<string, string>;
}

function createRecorder(answers: Array<string | undefined>): Recorder {
  const calls: string[] = [];
  const notices: string[] = [];
  const inputOptions: InputOptions[] = [];
  const stored = new Map<string, string>();
  const noticeState = new Map<string, string>();
  const queue = [...answers];

  return {
    calls,
    notices,
    inputOptions,
    stored,
    noticeState,
    ui: {
      async showInput(options: InputOptions): Promise<string | undefined> {
        calls.push('showInput');
        inputOptions.push(options);
        return queue.shift();
      },
      showInfo(message: string): void {
        calls.push('showInfo');
        notices.push(message);
      },
    },
    secrets: {
      async store(key: string, value: string): Promise<void> {
        calls.push('store');
        stored.set(key, value);
      },
    },
    notice: {
      get: (key: string) => noticeState.get(key),
      update: async (key: string, value: string | undefined): Promise<void> => {
        if (value === undefined) {
          noticeState.delete(key);
        } else {
          noticeState.set(key, value);
        }
      },
    },
  };
}

describe('runConfigureWizard', () => {
  beforeEach(() => {
    __resetMocks();
  });

  it('依次收集接口地址、模型名与密钥并保存', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', 'my-model', 'sk-test']);

    const result = await runConfigureWizard(
      recorder.ui,
      recorder.secrets,
      () => '',
      () => '',
      recorder.notice,
    );

    expect(result).toEqual({
      baseUrl: 'https://api.example.com/v1',
      model: 'my-model',
      apiKey: 'sk-test',
    });
    expect(recorder.stored.get(API_KEY_SECRET)).toBe('sk-test');
  });

  it('把接口地址与模型名写进配置', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', 'my-model', 'sk-test']);

    await runConfigureWizard(recorder.ui, recorder.secrets, () => '', () => '', recorder.notice);

    const { workspace } = await import('../mocks/vscode');
    const config = workspace.getConfiguration('gitCommitHelper');
    expect(config.get<string>('ai.baseUrl')).toBe('https://api.example.com/v1');
    expect(config.get<string>('ai.model')).toBe('my-model');
  });

  it('隐私告知发生在写入密钥之前', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', 'my-model', 'sk-test']);

    await runConfigureWizard(recorder.ui, recorder.secrets, () => '', () => '', recorder.notice);

    expect(recorder.calls.indexOf('showInfo')).toBeLessThan(
      recorder.calls.indexOf('store'),
    );
  });

  it('隐私告知文本里包含接口地址', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', 'my-model', 'sk-test']);

    await runConfigureWizard(recorder.ui, recorder.secrets, () => '', () => '', recorder.notice);

    expect(recorder.notices.join()).toContain('https://api.example.com/v1');
  });

  it('API Key 输入框是密码模式', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', 'my-model', 'sk-test']);

    await runConfigureWizard(recorder.ui, recorder.secrets, () => '', () => '', recorder.notice);

    expect(recorder.inputOptions[2].password).toBe(true);
  });

  it('中途取消则不写入任何东西', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', undefined, 'sk-test']);
    __setConfiguration({ 'ai.baseUrl': '原有值' });

    const result = await runConfigureWizard(recorder.ui, recorder.secrets, () => '', () => '', recorder.notice);

    expect(result).toBeUndefined();
    expect(recorder.stored.size).toBe(0);
    const { workspace } = await import('../mocks/vscode');
    expect(workspace.getConfiguration('gitCommitHelper').get<string>('ai.baseUrl')).toBe('原有值');
  });

  it('密钥为空时视为取消', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', 'my-model', '']);

    const result = await runConfigureWizard(recorder.ui, recorder.secrets, () => '', () => '', recorder.notice);

    expect(result).toBeUndefined();
    expect(recorder.stored.size).toBe(0);
  });

  it('输入框预填当前已配置的值', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', 'my-model', 'sk-test']);

    await runConfigureWizard(
      recorder.ui,
      recorder.secrets,
      () => 'https://old.example.com',
      () => 'old-model',
      recorder.notice,
    );

    expect(recorder.inputOptions[0].value).toBe('https://old.example.com');
    expect(recorder.inputOptions[1].value).toBe('old-model');
  });

  it('告知过的接口地址被记下来', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', 'my-model', 'sk-test']);

    await runConfigureWizard(recorder.ui, recorder.secrets, () => '', () => '', recorder.notice);

    expect(recorder.noticeState.get(NOTICE_ACK_KEY)).toBe('https://api.example.com/v1');
  });

  it('同一个接口地址再次设置时不再重复告知', async () => {
    const first = createRecorder(['https://api.example.com/v1', 'my-model', 'sk-test']);
    await runConfigureWizard(first.ui, first.secrets, () => '', () => '', first.notice);
    expect(first.notices.length).toBe(1);

    const second = createRecorder(['https://api.example.com/v1', 'new-model', 'sk-new']);
    second.noticeState.set(NOTICE_ACK_KEY, 'https://api.example.com/v1');
    await runConfigureWizard(second.ui, second.secrets, () => '', () => '', second.notice);

    expect(second.notices).toEqual([]);
    // 密钥照样保存 —— 免掉的是重复的告知，不是整个流程
    expect(second.stored.get(API_KEY_SECRET)).toBe('sk-new');
  });

  it('换了接口地址就重新告知', async () => {
    const recorder = createRecorder(['https://other.example.com/v1', 'my-model', 'sk-test']);
    recorder.noticeState.set(NOTICE_ACK_KEY, 'https://api.example.com/v1');

    await runConfigureWizard(recorder.ui, recorder.secrets, () => '', () => '', recorder.notice);

    expect(recorder.notices.length).toBe(1);
    expect(recorder.notices[0]).toContain('https://other.example.com/v1');
    expect(recorder.noticeState.get(NOTICE_ACK_KEY)).toBe('https://other.example.com/v1');
  });

  it('中途取消时不记告知状态', async () => {
    const recorder = createRecorder(['https://api.example.com/v1', 'my-model', undefined]);

    await runConfigureWizard(recorder.ui, recorder.secrets, () => '', () => '', recorder.notice);

    expect(recorder.noticeState.get(NOTICE_ACK_KEY)).toBeUndefined();
  });
});
