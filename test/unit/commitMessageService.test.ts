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
}

function createHarness(
  options: {
    stagedDiff?: string;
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

  const generateCommitMessage = vi.fn(async (): Promise<string[]> => {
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

  return { service, generateCommitMessage, inputBoxes };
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

  it('暂存区为空时不调用 AI，并提示先 stage', async () => {
    const harness = createHarness({ stagedDiff: '' });

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).not.toHaveBeenCalled();
    expect(__getShownInfos().join()).toContain('stage');
    expect(harness.inputBoxes.get(REPO_PATH)?.value).toBe('');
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
    expect(__getShownErrors().join()).toContain('设置接口与密钥');
  });

  it('未配置 API Key 时提示先执行设置命令', async () => {
    const harness = createHarness({ apiKey: '' });

    await harness.service.generate(REPO_PATH);

    expect(harness.generateCommitMessage).not.toHaveBeenCalled();
    expect(__getShownErrors().join()).toContain('设置接口与密钥');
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
});
