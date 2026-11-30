import { UserFacingError } from '../core/errors';
import type { CommitInput } from '../core/types';
import type { LlmProvider, ProviderDeps, ProviderOptions } from './LlmProvider';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 1_000;

/** 缺省提示词：Task 8 会用真正的 PromptBuilder 替换掉 */
const FALLBACK_SYSTEM_PROMPT =
  '你是 commit message 助手。根据给定的 diff 生成一条 Conventional Commits 格式的提交信息，只输出提交信息本身。';

/**
 * 任何 OpenAI 兼容的 Chat Completions 接口。
 *
 * 厂商差异都收敛在 baseUrl / model / extraHeaders / responsePath 这类配置上；
 * 这里实现的是最小交集：`POST {baseUrl}/chat/completions`。
 */
export class OpenAICompatibleProvider implements LlmProvider {
  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
    private readonly apiKey: string,
    private readonly options: ProviderOptions = {},
    private readonly deps: ProviderDeps = {},
  ) {}

  async generateCommitMessage(input: CommitInput): Promise<string[]> {
    const systemPrompt = this.deps.buildSystemPrompt
      ? await this.deps.buildSystemPrompt(input)
      : FALLBACK_SYSTEM_PROMPT;

    const body = JSON.stringify({
      model: this.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: this.buildUserMessage(input) },
      ],
    });

    const response = await this.request(body);
    const text = this.extractContent(response.bodyText);

    return [text];
  }

  /**
   * 用户消息 = 改动文件列表 + diff。
   *
   * 文件列表帮模型判断 `scope`（该写 `user` 还是 `auth`），diff 本身照原样带上。
   */
  private buildUserMessage(input: CommitInput): string {
    if (input.changedFiles.length === 0) {
      return input.diff;
    }

    const fileList = input.changedFiles.map((file) => `- ${file}`).join('\n');
    return `改动的文件：\n${fileList}\n\ndiff：\n${input.diff}`;
  }

  /** 带重试的请求 */
  private async request(body: string): Promise<{ status: number; bodyText: string }> {
    const maxRetries = this.options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const timeoutMs = this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const retryDelayMs = this.options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    const fetchImpl = this.deps.fetchImpl ?? fetch;

    let lastError: UserFacingError | undefined;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (attempt > 0) {
        await this.sleep(retryDelayMs);
      }

      let response: Response;
      try {
        response = await fetchImpl(this.endpoint(), {
          method: 'POST',
          headers: this.headers(),
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const failure = this.toRequestError(error);
        if (!failure.retryable || attempt === maxRetries) {
          throw failure.error;
        }
        lastError = failure.error;
        continue;
      }

      const bodyText = await response.text();

      if (response.ok) {
        return { status: response.status, bodyText };
      }

      const error = new UserFacingError(
        `AI 接口返回错误（HTTP ${response.status}）：${bodyText.slice(0, 200)}`,
      );
      const retryable = response.status >= 500 || response.status === 429;
      if (!retryable || attempt === maxRetries) {
        throw error;
      }
      lastError = error;
    }

    throw lastError ?? new UserFacingError('AI 接口调用失败');
  }

  private endpoint(): string {
    return `${this.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
      ...(this.options.extraHeaders ?? {}),
    };
  }

  /** 从响应体里取出 message.content */
  private extractContent(bodyText: string): string {
    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      throw new UserFacingError('AI 返回内容无法解析');
    }

    const choices = (parsed as { choices?: Array<{ message?: { content?: unknown } }> }).choices;
    const content = choices?.[0]?.message?.content;

    if (typeof content !== 'string') {
      throw new UserFacingError('AI 返回内容无法解析');
    }
    if (content.trim() === '') {
      throw new UserFacingError('AI 未返回 commit message');
    }

    return content;
  }

  private toRequestError(error: unknown): { error: UserFacingError; retryable: boolean } {
    // AbortSignal.timeout() 抛出的是 TimeoutError，手动 abort 才是 AbortError
    if (
      error instanceof Error &&
      (error.name === 'AbortError' || error.name === 'TimeoutError')
    ) {
      return { error: new UserFacingError('AI 接口调用超时'), retryable: true };
    }
    return {
      error: new UserFacingError(
        'AI 接口调用失败',
        error instanceof Error ? error.message : String(error),
      ),
      retryable: true,
    };
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
