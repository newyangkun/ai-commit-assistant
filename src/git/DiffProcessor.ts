import type { DiffContext } from '../core/types';

/** 截断时追加的标记 */
const TRUNCATION_MARKER = '\n…（变更内容已截断）';

/** 路径中任意一段命中即视为生成物 */
const GENERATED_DIRECTORIES = [
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.cache',
  'vendor',
];

/** 文件名命中即视为生成物或锁文件 */
const GENERATED_FILE_PATTERNS = [
  /\.min\.js$/i,
  /\.min\.css$/i,
  /\.map$/i,
  /\.lock$/i,
  /^package-lock\.json$/i,
  /^yarn\.lock$/i,
  /^pnpm-lock\.yaml$/i,
  /\.log$/i,
];

/** 脱敏规则：命中的内容一律替换掉，原文不得残留 */
const REDACTIONS: Array<{ pattern: RegExp; replacement: string }> = [
  {
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replacement: '***PRIVATE KEY***',
  },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: '***AKID***' },
  { pattern: /\bsk-[A-Za-z0-9]{20,}\b/g, replacement: '***API KEY***' },
  { pattern: /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, replacement: '***TOKEN***' },
  { pattern: /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{10,}/gi, replacement: '$1 ***' },
  {
    // 键名整体匹配，覆盖 ACCESS_TOKEN / CLIENT_SECRET / DB_PASSWORD / SECRET_KEY /
    // npm_token 这类环境变量写法。值必须够长（≥8 字符）才脱敏，避免把 `token: string`
    // 这类类型声明也抹掉。
    pattern:
      /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|credential|private[_-]?key)[A-Za-z0-9_.-]*)(\s*[:=]\s*)["']?([^\s"',;]{8,})/gi,
    replacement: '$1$2***',
  },
  {
    pattern: /aws_secret_access_key\s*[:=]\s*[^\s"',;]+/gi,
    replacement: 'aws_secret_access_key: ***',
  },
  {
    // 带凭据的连接串：postgres://user:password@host/db
    pattern: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi,
    replacement: '$1***$3',
  },
];

interface DiffBlock {
  path: string;
  lines: string[];
}

/**
 * 把原始 diff 处理成可以安全发给 AI 的文本。
 *
 * 顺序固定为：切块 → 丢弃二进制/生成物 → 统计 → 脱敏 → 截断。
 */
export class DiffProcessor {
  static readonly MAX_DIFF_CHARS = 12000;

  process(raw: string): DiffContext {
    if (raw.trim() === '') {
      return {
        text: '',
        files: [],
        stats: { filesChanged: 0, insertions: 0, deletions: 0 },
        truncated: false,
      };
    }

    const blocks = this.splitBlocks(raw).filter((block) => !this.shouldDiscard(block));

    const files = blocks.map((block) => block.path);
    const stats = {
      filesChanged: blocks.length,
      insertions: this.countLines(blocks, '+'),
      deletions: this.countLines(blocks, '-'),
    };

    let text = blocks.map((block) => block.lines.join('\n')).join('\n');
    text = this.redact(text);

    let truncated = false;
    if (text.length > DiffProcessor.MAX_DIFF_CHARS) {
      text = text.slice(0, DiffProcessor.MAX_DIFF_CHARS) + TRUNCATION_MARKER;
      truncated = true;
    }

    return { text, files, stats, truncated };
  }

  /** 按 `diff --git a/x b/y` 头切块 */
  private splitBlocks(raw: string): DiffBlock[] {
    const lines = raw.split('\n');
    const blocks: DiffBlock[] = [];

    let current: DiffBlock | undefined;

    for (const line of lines) {
      const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
      if (header) {
        if (current) {
          blocks.push(current);
        }
        const oldPath = header[1];
        const newPath = header[2];
        current = { path: newPath === '/dev/null' ? oldPath : newPath, lines: [line] };
        continue;
      }
      if (current) {
        current.lines.push(line);
      }
    }

    if (current) {
      blocks.push(current);
    }

    return blocks;
  }

  /** 二进制文件、生成物、锁文件一律丢弃 */
  private shouldDiscard(block: DiffBlock): boolean {
    const content = block.lines.join('\n');
    if (/^Binary files .* differ$/m.test(content) || content.includes('GIT binary patch')) {
      return true;
    }

    const segments = block.path.split('/').filter(Boolean);
    if (segments.some((segment) => GENERATED_DIRECTORIES.includes(segment))) {
      return true;
    }

    const fileName = segments[segments.length - 1] ?? '';
    return GENERATED_FILE_PATTERNS.some((pattern) => pattern.test(fileName));
  }

  private countLines(blocks: DiffBlock[], marker: '+' | '-'): number {
    let count = 0;
    for (const block of blocks) {
      for (const line of block.lines) {
        if (line.startsWith(marker) && !line.startsWith(marker.repeat(3))) {
          count += 1;
        }
      }
    }
    return count;
  }

  private redact(text: string): string {
    let result = text;
    for (const { pattern, replacement } of REDACTIONS) {
      result = result.replace(pattern, replacement);
    }
    return result;
  }
}
