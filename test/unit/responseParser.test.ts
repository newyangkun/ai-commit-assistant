import { describe, expect, it } from 'vitest';
import { ResponseParser } from '../../src/ai/ResponseParser';

describe('ResponseParser.parse', () => {
  it('去掉 markdown 代码围栏', () => {
    expect(new ResponseParser().parse('```\nfeat: x\n```')).toBe('feat: x');
  });

  it('去掉带语言标记的代码围栏', () => {
    expect(new ResponseParser().parse('```text\nfeat: x\n```')).toBe('feat: x');
  });

  it('去掉带前言的回复里的代码围栏', () => {
    expect(new ResponseParser().parse('好的：\n```\nfeat: x\n```')).toBe('feat: x');
  });

  it('去掉首尾成对双引号', () => {
    expect(new ResponseParser().parse('"feat: x"')).toBe('feat: x');
  });

  it('去掉首尾空白', () => {
    expect(new ResponseParser().parse('  feat: x  ')).toBe('feat: x');
  });

  it('保留多行内容', () => {
    expect(new ResponseParser().parse('feat: x\n\nbody line')).toBe('feat: x\n\nbody line');
  });

  it('只有空白时报错', () => {
    expect(() => new ResponseParser().parse('   ')).toThrow('AI 未返回有效的 commit message');
  });

  it('空字符串时报错', () => {
    expect(() => new ResponseParser().parse('')).toThrow('AI 未返回有效的 commit message');
  });
});
