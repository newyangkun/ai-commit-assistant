import * as vscode from 'vscode';
import type { InstructionEntry, Language } from '../core/types';

/** SecretStorage 里存放 API Key 的键名 */
export const API_KEY_SECRET = 'gitCommitHelper.apiKey';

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

  async setApiKey(key: string): Promise<void> {
    await this.secrets.store(API_KEY_SECRET, key);
  }

  onDidChange(listener: () => void): vscode.Disposable {
    return vscode.workspace.onDidChangeConfiguration(() => listener());
  }
}
