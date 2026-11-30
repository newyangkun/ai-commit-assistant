import { describe, expect, it } from 'vitest';
import * as vscode from 'vscode';
import { mockUri } from '../mocks/vscode';
import type { CommitInput } from '../../src/core/types';
import { OpenAICompatibleProvider } from '../../src/ai/OpenAICompatibleProvider';
import { PromptBuilder } from '../../src/ai/PromptBuilder';

interface FakeResponse {
  status?: number;
  body?: unknown;
  error?: Error;
}

interface FakeFetch {
  impl: typeof fetch;
  calls: Array<{ url: string; init: RequestInit }>;
}

function fakeFetch(responses: FakeResponse[]): FakeFetch {
  const calls: Array<{ url: string; init: RequestInit }> = [];

  const impl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(url), init: init ?? {} });
    const next: FakeResponse = responses.shift() ?? {
      status: 200,
      body: { choices: [{ message: { content: 'feat: fallback' } }] },
    };

    if (next.error) {
      throw next.error;
    }

    const status = next.status ?? 200;
    const text = typeof next.body === 'string' ? next.body : JSON.stringify(next.body ?? {});

    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => text,
    } as unknown as Response;
  };

  return { impl: impl as unknown as typeof fetch, calls };
}

const input: CommitInput = {
  diff: 'diff --git a/a.ts b/a.ts\n+const a = 1;',
  changedFiles: ['a.ts'],
  truncated: false,
  language: 'zh-CN',
  instructions: [],
};

function provider(fetchImpl: typeof fetch, baseUrl = 'https://api.example.com/v1') {
  return new OpenAICompatibleProvider(baseUrl, 'my-model', 'sk-test', {}, { fetchImpl });
}

describe('OpenAICompatibleProvider', () => {
  it('返回模型给出的 commit message', async () => {
    const fetchMock = fakeFetch([
      { status: 200, body: { choices: [{ message: { content: 'feat: add thing' } }] } },
    ]);

    const result = await provider(fetchMock.impl).generateCommitMessage(input);

    expect(result).toEqual(['feat: add thing']);
  });

  it('请求发到 {baseUrl}/chat/completions', async () => {
    const fetchMock = fakeFetch([
      { status: 200, body: { choices: [{ message: { content: 'x' } }] } },
    ]);

    await provider(fetchMock.impl, 'https://api.example.com/v1').generateCommitMessage(input);

    expect(fetchMock.calls[0].url).toBe('https://api.example.com/v1/chat/completions');
  });

  it('baseUrl 结尾带斜杠时不会出现双斜杠', async () => {
    const fetchMock = fakeFetch([
      { status: 200, body: { choices: [{ message: { content: 'x' } }] } },
    ]);

    await provider(fetchMock.impl, 'https://api.example.com/v1/').generateCommitMessage(input);

    expect(fetchMock.calls[0].url).toBe('https://api.example.com/v1/chat/completions');
  });

  it('带上 Bearer 认证头与 JSON 内容类型', async () => {
    const fetchMock = fakeFetch([
      { status: 200, body: { choices: [{ message: { content: 'x' } }] } },
    ]);

    await provider(fetchMock.impl).generateCommitMessage(input);

    const headers = fetchMock.calls[0].init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer sk-test');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('extraHeaders 会被带上', async () => {
    const fetchMock = fakeFetch([
      { status: 200, body: { choices: [{ message: { content: 'x' } }] } },
    ]);

    await new OpenAICompatibleProvider(
      'https://api.example.com/v1',
      'my-model',
      'sk-test',
      { extraHeaders: { 'X-Trace': 'abc' } },
      { fetchImpl: fetchMock.impl },
    ).generateCommitMessage(input);

    const headers = fetchMock.calls[0].init.headers as Record<string, string>;
    expect(headers['X-Trace']).toBe('abc');
  });

  it('请求体包含模型名与 diff', async () => {
    const fetchMock = fakeFetch([
      { status: 200, body: { choices: [{ message: { content: 'x' } }] } },
    ]);

    await provider(fetchMock.impl).generateCommitMessage(input);

    const body = JSON.parse(fetchMock.calls[0].init.body as string) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe('my-model');
    expect(body.messages.some((m) => m.content.includes('a.ts'))).toBe(true);
  });

  it('请求体里带上改动的文件列表（帮模型判断 scope）', async () => {
    const fetchMock = fakeFetch([
      { status: 200, body: { choices: [{ message: { content: 'x' } }] } },
    ]);

    await provider(fetchMock.impl).generateCommitMessage({
      ...input,
      changedFiles: ['src/api/user.ts', 'src/api/auth.ts'],
    });

    const body = JSON.parse(fetchMock.calls[0].init.body as string) as {
      messages: Array<{ role: string; content: string }>;
    };
    const userMessage = body.messages.find((m) => m.role === 'user');
    expect(userMessage?.content).toContain('src/api/user.ts');
    expect(userMessage?.content).toContain('src/api/auth.ts');
    // diff 本身也还在
    expect(userMessage?.content).toContain('+const a = 1;');
  });

  it('使用注入的 system 提示词（与真实 PromptBuilder 联通）', async () => {
    const fetchMock = fakeFetch([
      { status: 200, body: { choices: [{ message: { content: 'x' } }] } },
    ]);
    const promptBuilder = new PromptBuilder(vscode.workspace.fs);

    await new OpenAICompatibleProvider(
      'https://api.example.com/v1',
      'my-model',
      'sk-test',
      {},
      {
        fetchImpl: fetchMock.impl,
        buildSystemPrompt: (i) => promptBuilder.buildSystemPrompt(i, mockUri('/repo')),
      },
    ).generateCommitMessage(input);

    const body = JSON.parse(fetchMock.calls[0].init.body as string) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain('type(scope): subject');
  });

  it('非 2xx 响应报错，消息含状态码且不含 API Key', async () => {
    const fetchMock = fakeFetch([{ status: 401, body: 'unauthorized' }]);

    const error = await provider(fetchMock.impl)
      .generateCommitMessage(input)
      .then(
        () => undefined,
        (e: unknown) => e as Error,
      );

    expect(error?.message).toContain('401');
    expect(error?.message).not.toContain('sk-test');
  });

  it('返回非法 JSON 时报错', async () => {
    const fetchMock = fakeFetch([{ status: 200, body: 'not-json{' }]);

    await expect(provider(fetchMock.impl).generateCommitMessage(input)).rejects.toThrow(
      'AI 返回内容无法解析',
    );
  });

  it('缺少 choices 时报错', async () => {
    const fetchMock = fakeFetch([{ status: 200, body: { foo: 'bar' } }]);

    await expect(provider(fetchMock.impl).generateCommitMessage(input)).rejects.toThrow(
      'AI 返回内容无法解析',
    );
  });

  it('content 为空字符串时报错', async () => {
    const fetchMock = fakeFetch([
      { status: 200, body: { choices: [{ message: { content: '' } }] } },
    ]);

    await expect(provider(fetchMock.impl).generateCommitMessage(input)).rejects.toThrow(
      'AI 未返回 commit message',
    );
  });

  it('服务端错误会重试', async () => {
    const fetchMock = fakeFetch([
      { status: 500, body: 'boom' },
      { status: 500, body: 'boom' },
      { status: 200, body: { choices: [{ message: { content: 'feat: ok' } }] } },
    ]);

    const result = await new OpenAICompatibleProvider(
      'https://api.example.com/v1',
      'my-model',
      'sk-test',
      { maxRetries: 2, retryDelayMs: 0 },
      { fetchImpl: fetchMock.impl },
    ).generateCommitMessage(input);

    expect(result).toEqual(['feat: ok']);
    expect(fetchMock.calls).toHaveLength(3);
  });

  it('超过重试次数后报错', async () => {
    const fetchMock = fakeFetch([
      { status: 500, body: 'boom' },
      { status: 500, body: 'boom' },
    ]);

    await expect(
      new OpenAICompatibleProvider(
        'https://api.example.com/v1',
        'my-model',
        'sk-test',
        { retryDelayMs: 0 },
        { fetchImpl: fetchMock.impl },
      ).generateCommitMessage(input),
    ).rejects.toThrow('500');
  });

  it('超时报错（AbortSignal.timeout 抛的是 TimeoutError）', async () => {
    const timeoutError = new DOMException(
      'The operation was aborted due to timeout',
      'TimeoutError',
    );
    const fetchMock = fakeFetch([{ error: timeoutError }, { error: timeoutError }]);

    await expect(
      new OpenAICompatibleProvider(
        'https://api.example.com/v1',
        'my-model',
        'sk-test',
        { retryDelayMs: 0 },
        { fetchImpl: fetchMock.impl },
      ).generateCommitMessage(input),
    ).rejects.toThrow('超时');
  });

  it('超时报错', async () => {
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' });
    // 默认 maxRetries=1 → 总共尝试 2 次，两次都超时才算失败
    const fetchMock = fakeFetch([{ error: abortError }, { error: abortError }]);

    await expect(
      new OpenAICompatibleProvider(
        'https://api.example.com/v1',
        'my-model',
        'sk-test',
        { retryDelayMs: 0 },
        { fetchImpl: fetchMock.impl },
      ).generateCommitMessage(input),
    ).rejects.toThrow('超时');
  });
});
