import { describe, expect, it } from 'vitest';
import { DiffProcessor } from '../../src/git/DiffProcessor';

function block(path: string, lines: string[] = []): string {
  return [
    `diff --git a/${path} b/${path}`,
    'index 1111111..2222222 100644',
    `--- a/${path}`,
    `+++ b/${path}`,
    ...lines,
    '',
  ].join('\n');
}

describe('DiffProcessor.process', () => {
  it('空输入返回空结果', () => {
    const result = new DiffProcessor().process('');

    expect(result.text).toBe('');
    expect(result.files).toEqual([]);
    expect(result.stats).toEqual({ filesChanged: 0, insertions: 0, deletions: 0 });
    expect(result.truncated).toBe(false);
  });

  it('保留普通文件块并统计增删行', () => {
    const raw = block('src/a.ts', ['@@ -1,2 +1,3 @@', ' const a = 1;', '-const b = 2;', '+const b = 3;', '+const c = 4;']);

    const result = new DiffProcessor().process(raw);

    expect(result.files).toEqual(['src/a.ts']);
    expect(result.stats.filesChanged).toBe(1);
    expect(result.stats.insertions).toBe(2);
    expect(result.stats.deletions).toBe(1);
  });

  it('丢弃二进制文件块', () => {
    const raw =
      block('src/a.ts', ['+const a = 1;']) +
      block('assets/logo.png', ['Binary files a/assets/logo.png and b/assets/logo.png differ']);

    const result = new DiffProcessor().process(raw);

    expect(result.files).toEqual(['src/a.ts']);
    expect(result.text).not.toContain('Binary files');
  });

  it('丢弃 GIT binary patch 标记的块', () => {
    const raw = block('assets/logo.png', ['GIT binary patch', 'literal 12']);

    const result = new DiffProcessor().process(raw);

    expect(result.files).toEqual([]);
  });

  it('丢弃生成物与 lock 文件', () => {
    const raw =
      block('node_modules/pkg/index.js', ['+x']) +
      block('dist/app.js', ['+x']) +
      block('package-lock.json', ['+x']) +
      block('yarn.lock', ['+x']) +
      block('public/app.min.js', ['+x']) +
      block('public/app.js.map', ['+x']) +
      block('src/keep.ts', ['+x']);

    const result = new DiffProcessor().process(raw);

    expect(result.files).toEqual(['src/keep.ts']);
  });

  it('脱敏 AKIA 开头的访问密钥', () => {
    const raw = block('config.ts', ['+const id = "AKIAIOSFODNN7EXAMPLE";']);

    const result = new DiffProcessor().process(raw);

    expect(result.text).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(result.text).toContain('***AKID***');
  });

  it('脱敏 password 赋值', () => {
    const raw = block('config.ts', ['+password = supersecret123']);

    const result = new DiffProcessor().process(raw);

    expect(result.text).not.toContain('supersecret123');
  });

  it('脱敏私钥块', () => {
    const raw = block('key.pem', [
      '+-----BEGIN RSA PRIVATE KEY-----',
      '+MIIEpAIBAAKCAQEA1234567890',
      '+-----END RSA PRIVATE KEY-----',
    ]);

    const result = new DiffProcessor().process(raw);

    expect(result.text).not.toContain('-----BEGIN RSA PRIVATE KEY-----');
    expect(result.text).toContain('***PRIVATE KEY***');
  });

  it('脱敏 Bearer token 与 sk- 开头的 API Key', () => {
    const raw = block('config.ts', ['+const h = "Bearer abcdefghijklmnop";', '+const k = "sk-abcdefghijklmnopqrstuvwxyz1234";']);

    const result = new DiffProcessor().process(raw);

    expect(result.text).not.toContain('abcdefghijklmnop');
    expect(result.text).not.toContain('sk-abcdefghijklmnopqrstuvwxyz1234');
  });

  it('脱敏以下划线分隔的环境变量名', () => {
    const raw = block('.env', [
      '+ACCESS_TOKEN=ya29.a0AfH6SMBxExampleTokenValue',
      '+AUTH_TOKEN=hunter2hunter2hunter2',
      '+CLIENT_SECRET=xyz9876543210abcdef',
      '+REFRESH_TOKEN=rt_1234567890abcdefghij',
      '+SESSION_SECRET=s3cr3tcookievalue12345',
      '+SECRET_KEY=abcd1234efgh5678',
      '+DB_PASSWORD=letmein12345',
      '+PRIVATE_TOKEN=priv_abc123def456ghi789',
      '+SLACK_TOKEN=xoxb-1234567890-abcdefghijkl',
      '+npm_token=npm_abcdefghijklmnopqrstuvwxyz12',
    ]);

    const result = new DiffProcessor().process(raw);

    for (const secret of [
      'ya29.a0AfH6SMBxExampleTokenValue',
      'hunter2hunter2hunter2',
      'xyz9876543210abcdef',
      'rt_1234567890abcdefghij',
      's3cr3tcookievalue12345',
      'abcd1234efgh5678',
      'letmein12345',
      'priv_abc123def456ghi789',
      'xoxb-1234567890-abcdefghijkl',
      'npm_abcdefghijklmnopqrstuvwxyz12',
    ]) {
      expect(result.text, `${secret} 应被脱敏`).not.toContain(secret);
    }
  });

  it('脱敏带凭据的连接 URL', () => {
    const raw = block('.env', ['+DATABASE_URL=postgres://user:sup3rs3cret@db.example.com/app']);

    const result = new DiffProcessor().process(raw);

    expect(result.text).not.toContain('sup3rs3cret');
  });

  it('不过度脱敏：短值的类型声明保持原样', () => {
    const raw = block('types.ts', ['+const token: string = x;']);

    const result = new DiffProcessor().process(raw);

    expect(result.text).toContain('token: string');
  });

  it('超长 diff 被截断并标记', () => {
    const raw = block('big.txt', Array.from({ length: 3000 }, (_, i) => `+line ${i}`));

    const result = new DiffProcessor().process(raw);

    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(DiffProcessor.MAX_DIFF_CHARS + 40);
    expect(result.text.endsWith('…（变更内容已截断）')).toBe(true);
  });

  it('未超长的 diff 不标记截断', () => {
    const raw = block('small.txt', ['+short']);

    const result = new DiffProcessor().process(raw);

    expect(result.truncated).toBe(false);
    expect(result.text).toContain('+short');
  });
});
