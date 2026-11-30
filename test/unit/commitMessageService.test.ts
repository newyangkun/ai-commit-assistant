import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __getShownErrors,
  __getShownInfos,
  __resetMocks,
  __setConfiguration,
  __setExtension,
  __setQuickPickResult,
  __setSecret,
  mockUri,
} from '../mocks/vscode';
import { CommitMessageService } from '../../src/commit/CommitMessageService';
import { DiffProcessor } from '../../src/git/DiffProcessor';
import { GitService } from '../../src/git/GitService';
import { ResponseParser } from '../../src/ai/ResponseParser';
import { ConfigurationService } from '../../src/config/ConfigurationService';
import { RepositoryResolver } from '../../src/scm/RepositoryResolver';
import { SourceControlService } from '../../src/scm/SourceControlService';
import { UserInteraction } from '../../src/ui/UserInteraction';
import { Logger } from '../../src/util/logger';
import { mockSecretStorage } from '../mocks/vscode';
import type { LlmProvider } from '../../src/ai/LlmProvider';
import type { CommitInput } from '../../src/core/types';

const REPO_PATH = '/repo';

function setRepositories(paths: string[]): void {
  __setExtension('vscode.git', {
    getAPI: () => ({
      repositories: paths.map((path) => ({ rootUri: mockUri(path), inputBox: { value: '' } })),
    }),
  });
}

interface Harness {
  service: CommitMessageService;
  generateCommitMessage: ReturnType<typeof vi.fn>;
  inputBoxes: Map<string, { value: string }>;
  sentDiffs: string[];
  sentInputs: CommitInput[];
}

function createHarness(
  options: {
    stagedDiff?: string;
    workingTreeDiff?: string;
    candidates?: string[];
    providerError?: Error;
    baseUrl?: string;
    model?: string;
    apiKey?: string;
    repoPaths?: string[];
  } = {},
): Harness {
  const {
    stagedDiff = 'diff --git a/a.ts b/a.ts\n+const a = 1;',
    workingTreeDiff = '',
    candidates = ['feat: generated'],
    providerError,
    baseUrl = 'https://api.example.com/v1',
    model = 'my-model',
    apiKey = 'sk-test',
    repoPaths = [REPO_PATH],
  } = options;

  setRepositories(repoPaths);
  __setConfiguration({ 'ai.baseUrl': baseUrl, 'ai.model': model });
  if (apiKey) {
    __setSecret('gitCommitHelper.apiKey', apiKey);
  }

  const inputBoxes = new Map<string, { value: string }>();
  for (const path of repoPaths) {
    inputBoxes.set(path, { value: '' });
  }
  const gitService = new GitService();
  const originalList = gitService.listRepositories.bind(gitService);
  gitService.listRepositories = async () =>
    (await originalList()).map((repository) => {
      const box = inputBoxes.get(repository.rootUri.fsPath) ?? { value: '' };
      inputBoxes.set(repository.rootUri.fsPath, box);
      return { rootUri: repository.rootUri, inputBox: box };
    });
  // 这个测试关注编排流程，diff 内容直接给固定值，不去真的跑 git
  gitService.getStagedDiff = async () => stagedDiff;
  gitService.getWorkingTreeDiff = async () => workingTreeDiff;

  const sentDiffs: string[] = [];
  const sentInputs: CommitInput[] = [];
  const generateCommitMessage = vi.fn(async (input: CommitInput): Promise<string[]> => {
    sentDiffs.push(input.diff);
    sentInputs.push(input);
    if (providerError) {
      throw providerError;
    }
    return candidates;
  });
  const provider: LlmProvider = { generateCommitMessage };

  const config = new ConfigurationService(mockSecretStorage);
  const service = new CommitMessageService(
    new RepositoryResolver(gitService),
    gitService,
    new DiffProcessor(),
    config,
    () => provider,
    new SourceControlService(),
    new ResponseParser(),
    new UserInteraction(),
    new Logger({ appendLine: () => undefined }),
  );

  return { service, generateCommitMessage, inputBoxes, sentDiffs, sentInputs };
}

describe('CommitMessageService.generate', () => {
  beforeEach(() => {
    __resetMocks();
  });

  it('生成成功时把消息写入输入框', async () => {
    const harness = createHarness();

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).toHaveBeenCalledTimes(1);
    expect(harness.inputBoxes.get(REPO_PATH)?.value).toBe('feat: generated');
  });

  it('暂存区为空且工作区也为空时不调用 AI', async () => {
    const harness = createHarness({ stagedDiff: '', workingTreeDiff: '' });

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).not.toHaveBeenCalled();
    expect(harness.inputBoxes.get(REPO_PATH)?.value).toBe('');
  });

  it('暂存区有内容时优先用暂存区，不会把工作区的改动混进来', async () => {
    const harness = createHarness({
      stagedDiff: 'diff --git a/staged.ts b/staged.ts\n+staged change',
      workingTreeDiff: 'diff --git a/working.ts b/working.ts\n+working change',
    });

    await harness.service.generate(REPO_PATH);

    expect(harness.sentDiffs[0]).toContain('staged.ts');
    expect(harness.sentDiffs[0]).not.toContain('working.ts');
  });

  it('暂存区为空时改用工作区的改动', async () => {
    const harness = createHarness({
      stagedDiff: '',
      workingTreeDiff: 'diff --git a/working.ts b/working.ts\n+working change',
    });

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).toHaveBeenCalledTimes(1);
    expect(harness.sentDiffs[0]).toContain('working.ts');
  });

  it('暂存区为空但有未跟踪文件时也能生成', async () => {
    const harness = createHarness({
      stagedDiff: '',
      workingTreeDiff: 'diff --git a/new.txt b/new.txt\n+brand new',
    });

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).toHaveBeenCalledTimes(1);
    expect(harness.sentDiffs[0]).toContain('new.txt');
  });

  it('暂存区与工作区都没有内容时提示没有检测到变更', async () => {
    const harness = createHarness({ stagedDiff: '', workingTreeDiff: '' });

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).not.toHaveBeenCalled();
    expect(__getShownInfos().join()).toContain('没有检测到变更');
  });

  it('变更全被过滤掉时不调用 AI', async () => {
    const harness = createHarness({
      stagedDiff:
        'diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ',
    });

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).not.toHaveBeenCalled();
    expect(__getShownInfos().join()).toContain('过滤');
  });

  it('模型返回空白时保留输入框原内容并报错', async () => {
    const harness = createHarness({ candidates: ['   '] });
    harness.inputBoxes.get(REPO_PATH)!.value = '用户手写内容';

    await harness.service.generate(REPO_PATH);

    expect(harness.inputBoxes.get(REPO_PATH)?.value).toBe('用户手写内容');
    expect(__getShownErrors().join()).toContain('commit message');
  });

  it('AI 调用失败时保留输入框原内容并报错', async () => {
    const harness = createHarness({ providerError: new Error('网络炸了') });
    harness.inputBoxes.get(REPO_PATH)!.value = '用户手写内容';

    await harness.service.generate(REPO_PATH);

    expect(harness.inputBoxes.get(REPO_PATH)?.value).toBe('用户手写内容');
    expect(__getShownErrors().length).toBeGreaterThan(0);
  });

  it('未配置 baseUrl 时提示先执行设置命令', async () => {
    const harness = createHarness({ baseUrl: '' });

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).not.toHaveBeenCalled();
    // 报错里的命令名必须与命令面板里的实际标题一致，否则用户搜不到
    expect(__getShownErrors().join()).toContain('AI 提交助手: 设置接口与密钥');
  });

  it('未配置 API Key 时提示先执行设置命令', async () => {
    const harness = createHarness({ apiKey: '' });

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).not.toHaveBeenCalled();
    // 报错里的命令名必须与命令面板里的实际标题一致，否则用户搜不到
    expect(__getShownErrors().join()).toContain('AI 提交助手: 设置接口与密钥');
  });

  it('直接覆盖输入框里已有的内容', async () => {
    const harness = createHarness();

    await harness.service.generate(REPO_PATH);
    harness.inputBoxes.get(REPO_PATH)!.value = '用户手写内容';
    await harness.service.generate(REPO_PATH);

    expect(harness.inputBoxes.get(REPO_PATH)?.value).toBe('feat: generated');
  });

  it('按命令参数指定的仓库写入，不受其它仓库影响', async () => {
    const harness = createHarness({ repoPaths: ['/repo-a', '/repo-b'] });

    await harness.service.generate('/repo-b');

    expect(harness.inputBoxes.get('/repo-b')?.value).toBe('feat: generated');
    expect(harness.inputBoxes.get('/repo-a')?.value ?? '').toBe('');
  });

  it('多个仓库且无法确定时让用户选择', async () => {
    const harness = createHarness({ repoPaths: ['/repo-a', '/repo-b'] });
    __setQuickPickResult((items: Array<{ repository: unknown }>) => items[1]);

    await harness.service.generate(undefined);

    expect(harness.inputBoxes.get('/repo-b')?.value).toBe('feat: generated');
    expect(harness.inputBoxes.get('/repo-a')?.value ?? '').toBe('');
  });

  it('用户取消选择时不写任何东西', async () => {
    const harness = createHarness({ repoPaths: ['/repo-a', '/repo-b'] });
    __setQuickPickResult(undefined);

    await harness.service.generate(undefined);

    expect(harness.generateCommitMessage).not.toHaveBeenCalled();
    expect(harness.inputBoxes.get('/repo-a')?.value ?? '').toBe('');
    expect(harness.inputBoxes.get('/repo-b')?.value ?? '').toBe('');
  });

  it('只有一个仓库时不需要用户选择', async () => {
    const harness = createHarness({ repoPaths: ['/repo-only'] });

    await harness.service.generate(undefined);

    expect(harness.inputBoxes.get('/repo-only')?.value).toBe('feat: generated');
  });

  it('没有 Git 仓库时提示未检测到仓库', async () => {
    const harness = createHarness({ repoPaths: [] });

    await harness.service.generate();

    expect(__getShownErrors().join()).toContain('Git 仓库');
  });

  it('把改动的文件列表传给 AI（帮模型判断 scope）', async () => {
    const harness = createHarness({
      stagedDiff: 'diff --git a/src/api/user.ts b/src/api/user.ts\n+const user = 1;',
    });

    await harness.service.generate(REPO_PATH);

    expect(harness.sentInputs[0].changedFiles).toEqual(['src/api/user.ts']);
  });

  it('diff 没被截断时不告诉 AI 截断过', async () => {
    const harness = createHarness();

    await harness.service.generate(REPO_PATH);

    expect(harness.sentInputs[0].truncated).toBe(false);
  });

  it('diff 超长被截断时告诉 AI 只覆盖了部分改动', async () => {
    const longDiff =
      'diff --git a/big.ts b/big.ts\n' + '+const value = 1234567890;\n'.repeat(1000);
    const harness = createHarness({ stagedDiff: longDiff });

    await harness.service.generate(REPO_PATH);

    expect(harness.sentInputs[0].truncated).toBe(true);
  });
});
