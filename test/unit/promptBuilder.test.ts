import { beforeEach, describe, expect, it } from 'vitest';
import * as vscode from 'vscode';
import { __resetMocks, __setFileContent, mockUri } from '../mocks/vscode';
import { PromptBuilder } from '../../src/ai/PromptBuilder';
import type { CommitInput } from '../../src/core/types';

const fileSystem = vscode.workspace.fs;

function input(overrides: Partial<CommitInput> = {}): CommitInput {
  return {
    diff: 'diff --git a/a.ts b/a.ts\n+const a = 1;',
    changedFiles: ['a.ts'],
    truncated: false,
    language: 'zh-CN',
    instructions: [],
    ...overrides,
  };
}

describe('PromptBuilder.buildSystemPrompt', () => {
  beforeEach(() => {
    __resetMocks();
  });

  it('内置提示词包含 Conventional Commits 格式要求', async () => {
    const prompt = await new PromptBuilder(fileSystem).buildSystemPrompt(input());

    expect(prompt).toContain('type(scope): subject');
    expect(prompt).toContain('feat');
    expect(prompt).toContain('fix');
    expect(prompt).toContain('72');
  });

  it('中文语言要求', async () => {
    const prompt = await new PromptBuilder(fileSystem).buildSystemPrompt(input({ language: 'zh-CN' }));

    expect(prompt).toContain('中文');
  });

  it('英文语言要求', async () => {
    const prompt = await new PromptBuilder(fileSystem).buildSystemPrompt(input({ language: 'en' }));

    expect(prompt).toContain('English');
  });

  it('把 text 规则拼进提示词', async () => {
    const prompt = await new PromptBuilder(fileSystem).buildSystemPrompt(
      input({ instructions: [{ text: '团队规则A' }] }),
    );

    expect(prompt).toContain('团队规则A');
  });

  it('diff 被截断时提示词里说明只覆盖了部分改动', async () => {
    const prompt = await new PromptBuilder(fileSystem).buildSystemPrompt(
      input({ truncated: true }),
    );

    expect(prompt).toContain('截断');
  });

  it('diff 没被截断时不加截断说明', async () => {
    const prompt = await new PromptBuilder(fileSystem).buildSystemPrompt(
      input({ truncated: false }),
    );

    expect(prompt).not.toContain('截断');
  });

  it('把 file 规则的文件内容拼进提示词', async () => {
    __setFileContent('/repo/docs/rules.md', '文件里的规则内容');

    const prompt = await new PromptBuilder(fileSystem).buildSystemPrompt(
      input({ instructions: [{ file: 'docs/rules.md' }] }),
      mockUri('/repo'),
    );

    expect(prompt).toContain('文件里的规则内容');
  });

  it('规则文件读取失败时报错并指出文件名', async () => {
    __setFileContent('/repo/docs/missing.md', new Error('ENOENT'));

    await expect(
      new PromptBuilder(fileSystem).buildSystemPrompt(
        input({ instructions: [{ file: 'docs/missing.md' }] }),
        mockUri('/repo'),
      ),
    ).rejects.toThrow('missing.md');
  });

  it('有 file 规则但没有仓库根目录时报错', async () => {
    await expect(
      new PromptBuilder(fileSystem).buildSystemPrompt(input({ instructions: [{ file: 'docs/rules.md' }] })),
    ).rejects.toThrow('仓库根目录');
  });

  it('拒绝读取仓库根目录之外的文件', async () => {
    await expect(
      new PromptBuilder(fileSystem).buildSystemPrompt(
        input({ instructions: [{ file: '../../../.ssh/id_rsa' }] }),
        mockUri('/repo'),
      ),
    ).rejects.toThrow('仓库内');
  });

  it('多条规则按顺序拼接', async () => {
    const prompt = await new PromptBuilder(fileSystem).buildSystemPrompt(
      input({ instructions: [{ text: '规则一' }, { text: '规则二' }] }),
    );

    expect(prompt.indexOf('规则一')).toBeLessThan(prompt.indexOf('规则二'));
  });
});
