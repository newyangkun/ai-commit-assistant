import * as vscode from 'vscode';
import type { InstructionEntry, Language } from '../core/types';

/** SecretStorage 里存放 API Key 的键名 */
export const API_KEY_SECRET = 'gitCommitHelper.apiKey';

/** 记住「已经就这个接口地址告知过用户」的键名 */
export const NOTICE_ACK_KEY = 'gitCommitHelper.noticeAckedBaseUrl';

/**
 * 隐私告知的「已确认」状态。
 *
 * 用 `vscode.Memento`（`context.globalState`）实现：跨工作区持久化，跟接口地址走而不是
 * 跟仓库走 —— 换了接口地址就是换了接收方，必须重新告知。
 */
export interface NoticeAcknowledgement {
  get(key: string): string | undefined;
  update(key: string, value: string | undefined): Thenable<void>;
}

export interface ResolvedConfig {
  baseUrl: string;
  model: string;
  language: Language;
  instructions: InstructionEntry[];
}

/**
 * 配置与密钥的读取入口。
 *
 * 配置项都是 `resource` scope，因此可以按仓库解析：调用 `get(repoRootUri)` 拿到的是
 * 该仓库（或其工作区）生效的值。
 */
export class ConfigurationService {
  constructor(
    private readonly secrets: vscode.SecretStorage,
    private readonly scope?: vscode.Uri,
  ) {}

  /** 读取配置；未指定 scope 时用构造时传入的默认 scope */
  get(scope?: vscode.Uri): ResolvedConfig {
    const config = vscode.workspace.getConfiguration('gitCommitHelper', scope ?? this.scope);
    const instructions = config.get<InstructionEntry[]>('instructions', []) ?? [];

    return {
      baseUrl: config.get<string>('ai.baseUrl', ''),
      model: config.get<string>('ai.model', ''),
      language: config.get<Language>('language', 'zh-CN'),
      instructions: instructions.filter((entry) => Boolean(entry?.text) || Boolean(entry?.file)),
    };
  }

  /** 是否已具备调用 AI 的必需配置 */
  hasRequiredValues(scope?: vscode.Uri): boolean {
    const config = this.get(scope);
    return config.baseUrl.trim() !== '' && config.model.trim() !== '';
  }

  async getApiKey(): Promise<string | undefined> {
    return this.secrets.get(API_KEY_SECRET);
  }

  onDidChange(listener: () => void): vscode.Disposable {
    return vscode.workspace.onDidChangeConfiguration(() => listener());
  }
}

export interface ConfigureResult {
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** 设置向导需要的最小 UI 能力，便于测试注入 */
export interface ConfigureUi {
  showInput(options: {
    prompt: string;
    value?: string;
    password?: boolean;
  }): Thenable<string | undefined>;
  showInfo(message: string): void;
}

/**
 * 设置接口地址、模型名与 API Key。
 *
 * 隐私告知（"提交变更内容会发送到 <baseUrl>"）必须在**写入密钥之前**执行；
 * 用户中途取消则不写入任何东西。
 *
 * 同一个接口地址只告知一次（状态记在 `notice` 里）；换了地址才重新告知 ——
 * 换了地址等于换了接收方。
 */
export async function runConfigureWizard(
  ui: ConfigureUi,
  secrets: Pick<vscode.SecretStorage, 'store'>,
  getBaseUrl: () => string,
  getModel: () => string,
  notice: NoticeAcknowledgement,
): Promise<ConfigureResult | undefined> {
  const baseUrl = await ui.showInput({
    prompt: 'OpenAI 兼容接口地址（例如 https://api.example.com/v1）',
    value: getBaseUrl(),
  });
  if (baseUrl === undefined || baseUrl.trim() === '') {
    return undefined;
  }

  const model = await ui.showInput({
    prompt: '模型名（例如 gpt-4o-mini）',
    value: getModel(),
  });
  if (model === undefined || model.trim() === '') {
    return undefined;
  }

  const apiKey = await ui.showInput({
    prompt: 'API Key（保存在本机 SecretStorage，不会写入 settings.json）',
    password: true,
  });
  if (apiKey === undefined || apiKey.trim() === '') {
    return undefined;
  }

  // 隐私告知必须先于写入；同一个地址只说一次，换地址才重新说
  if (notice.get(NOTICE_ACK_KEY) !== baseUrl) {
    ui.showInfo(`提交变更内容将发送到 ${baseUrl}`);
    await notice.update(NOTICE_ACK_KEY, baseUrl);
  }

  await secrets.store(API_KEY_SECRET, apiKey);

  const config = vscode.workspace.getConfiguration('gitCommitHelper');
  await config.update('ai.baseUrl', baseUrl, true);
  await config.update('ai.model', model, true);

  return { baseUrl, model, apiKey };
}
