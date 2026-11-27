import { UserFacingError } from '../core/errors';

/** 取出第一段 markdown 代码围栏里的内容（围栏不必包住整段回复） */
const FENCED_BLOCK = /```[^\n]*\n([\s\S]*?)```/;

/**
 * 清理模型返回的文本。
 *
 * 只做必要的清理：去掉 markdown 代码围栏、首尾成对双引号与空白。不做格式校验 ——
 * 模型不听话也不拦，由用户判断。
 */
export class ResponseParser {
  parse(raw: string): string {
    let text = raw.trim();

    const fenced = FENCED_BLOCK.exec(text);
    if (fenced) {
      text = fenced[1].trim();
    }

    if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
      text = text.slice(1, -1).trim();
    }

    if (text === '') {
      throw new UserFacingError('AI 未返回有效的 commit message');
    }

    return text;
  }
}
