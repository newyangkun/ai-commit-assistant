import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface CommandContribution {
  command: string;
  title: string;
  icon?: string;
}

interface MenuContribution {
  command: string;
  when?: string;
  group?: string;
}

interface ConfigurationContribution {
  title?: string;
  properties: Record<string, { scope?: string; type?: string; default?: unknown }>;
}

interface Manifest {
  name: string;
  displayName: string;
  publisher: string;
  engines: { vscode: string };
  enabledApiProposals?: string[];
  scripts: Record<string, string>;
  icon?: string;
  repository?: { type: string; url: string };
  bugs?: { url: string };
  contributes: {
    commands: CommandContribution[];
    menus: Record<string, MenuContribution[]>;
    configuration: ConfigurationContribution[];
  };
}

const manifest = JSON.parse(
  readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'),
) as Manifest;

const GENERATE_COMMAND = 'gitCommitHelper.generateCommitMessage';
const EXPECTED_CONFIG_KEYS = [
  'gitCommitHelper.ai.baseUrl',
  'gitCommitHelper.ai.model',
  'gitCommitHelper.language',
  'gitCommitHelper.instructions',
];

describe('manifest 契约', () => {
  it('发布身份是 ai-commit-assistant.git-commit-assistant-ai', () => {
    // publisher 是用户建的发布者账号；name 与 displayName 在 Marketplace 上都要全局唯一
    // （`ai-commit-assistant` 与 `AI Commit Assistant` 都已被别人占用）
    expect(manifest.publisher).toBe('ai-commit-assistant');
    expect(manifest.name).toBe('git-commit-assistant-ai');
    expect(manifest.displayName).toBe('AI 提交助手');
  });

  it('声明了生成 commit message 的命令，且带 sparkle 图标', () => {
    const command = manifest.contributes.commands.find((c) => c.command === GENERATE_COMMAND);
    expect(command).toBeDefined();
    expect(command?.icon).toBe('$(sparkle)');
    expect(command?.title.startsWith('AI 提交助手')).toBe(true);
  });

  it('三个菜单挂载点都指向同一条命令，且限定为 git 仓库', () => {
    for (const menuId of ['scm/inputBox', 'scm/repository', 'scm/title']) {
      const entries = manifest.contributes.menus[menuId] ?? [];
      const entry = entries.find((e) => e.command === GENERATE_COMMAND);
      expect(entry, `${menuId} 应贡献 ${GENERATE_COMMAND}`).toBeDefined();
      expect(entry?.when).toContain('scmProvider == git');
    }
  });

  it('菜单里引用的命令都已在 contributes.commands 中声明', () => {
    const declared = new Set(manifest.contributes.commands.map((c) => c.command));
    for (const [menuId, entries] of Object.entries(manifest.contributes.menus)) {
      for (const entry of entries) {
        if (entry.command.startsWith('-')) {
          continue; // 负向声明：用于隐藏其它扩展的命令，不需要自己声明
        }
        expect(declared.has(entry.command), `${menuId} 引用了未声明的命令 ${entry.command}`).toBe(true);
      }
    }
  });

  it('配置项恰好是约定的 4 个', () => {
    const keys = manifest.contributes.configuration.flatMap((c) => Object.keys(c.properties));
    expect(keys.sort()).toEqual([...EXPECTED_CONFIG_KEYS].sort());
  });

  it('接口地址与模型是 machine scope（仓库设置不能把密钥发到别的端点）', () => {
    const props = manifest.contributes.configuration.flatMap((c) => Object.entries(c.properties));
    expect(props.find(([k]) => k === 'gitCommitHelper.ai.baseUrl')?.[1].scope).toBe('machine');
    expect(props.find(([k]) => k === 'gitCommitHelper.ai.model')?.[1].scope).toBe('machine');
  });

  it('语言与规范是 resource scope（可按仓库配置），language 默认 zh-CN', () => {
    const props = manifest.contributes.configuration.flatMap((c) => Object.entries(c.properties));
    expect(props.find(([k]) => k === 'gitCommitHelper.language')?.[1].scope).toBe('resource');
    expect(props.find(([k]) => k === 'gitCommitHelper.instructions')?.[1].scope).toBe('resource');
    expect(props.find(([k]) => k === 'gitCommitHelper.language')?.[1].default).toBe('zh-CN');
  });

  it('engines 要求 VS Code 1.82 以上（需要 Node 18 的全局 fetch 与 AbortSignal.timeout）', () => {
    expect(manifest.engines.vscode).toBe('^1.82.0');
  });

  it('声明了 scm/inputBox 所需的 proposed API', () => {
    expect(manifest.enabledApiProposals).toContain('contribSourceControlInputBoxMenu');
  });

  it('打包脚本先构建再打包（否则会静默打出上一版的旧代码）', () => {
    expect(manifest.scripts.package).toMatch(/^npm run build &&/);
    expect(manifest.scripts['package:proposed']).toMatch(/^npm run build &&/);
  });

  it('指向真实的代码仓库与 issue 地址（占位地址会让用户点不到）', () => {
    expect(manifest.repository?.url).toBe(
      'https://github.com/newyangkun/ai-commit-assistant.git',
    );
    expect(manifest.bugs?.url).toBe(
      'https://github.com/newyangkun/ai-commit-assistant/issues',
    );
  });

  it('声明了图标，marketplace 页面才有图', () => {
    expect(manifest.icon).toBe('media/icon.png');
  });
});
