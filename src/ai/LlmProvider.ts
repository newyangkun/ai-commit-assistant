import type { CommitInput } from '../core/types';

/**
 * AI 服务抽象。
 *
 * 返回候选 commit message 的文本数组 —— 当前流程只取第一条，保留数组是为了将来
 * 支持多候选时不必改接口。
 */
export interface LlmProvider {
  generateCommitMessage(input: CommitInput): Promise<string[]>;
}

/** 组装 system 提示词的回调 */
export type SystemPromptBuilder = (input: CommitInput) => Promise<string>;

export interface ProviderOptions {
  timeoutMs?: number;
  maxRetries?: number;
  extraHeaders?: Record<string, string>;
  retryDelayMs?: number;
}

export interface ProviderDeps {
  buildSystemPrompt?: SystemPromptBuilder;
  fetchImpl?: typeof fetch;
}
