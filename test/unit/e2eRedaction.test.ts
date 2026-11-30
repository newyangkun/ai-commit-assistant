import { describe, expect, it } from 'vitest';
import { DiffProcessor } from '../../src/git/DiffProcessor';
import { OpenAICompatibleProvider } from '../../src/ai/OpenAICompatibleProvider';
import type { CommitInput } from '../../src/core/types';

/**
 * 端到端核对：diff 里的密钥不能在 HTTP 请求体里出现。
 *
 * 单测只验证脱敏规则本身，这里验证的是「diff → 请求体」这条完整链路。
 */
describe('脱敏端到端', () => {
  it('暂存区里的密钥不会进入请求体', async () => {
    const raw = [
      'diff --git a/.env b/.env',
      'index 1111111..2222222 100644',
      '--- a/.env',
      '+++ b/.env',
      '+CLIENT_SECRET=supersecretvalue123',
      '+AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      '+api_key = anotherSecretValue',
      '',
    ].join('\n');

    const diff = new DiffProcessor().process(raw);

    let sentBody = '';
    const fetchImpl = (async (_url: unknown, init?: RequestInit): Promise<Response> => {
      sentBody = String(init?.body ?? '');
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content: 'feat: x' } }] }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const input: CommitInput = {
      diff: diff.text,
      changedFiles: diff.files,
      truncated: diff.truncated,
      language: 'zh-CN',
      instructions: [],
    };

    await new OpenAICompatibleProvider(
      'https://api.example.com/v1',
      'my-model',
      'sk-test',
      {},
      { fetchImpl, buildSystemPrompt: async () => 'prompt' },
    ).generateCommitMessage(input);

    expect(sentBody).not.toContain('supersecretvalue123');
    expect(sentBody).not.toContain('wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY');
    expect(sentBody).not.toContain('anotherSecretValue');
  });
});
