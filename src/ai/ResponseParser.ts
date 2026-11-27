import { UserFacingError } from '../core/errors';

/** 去掉 markdown 代码围栏（``` 或 ```text 开头、对应围栏结尾） */
const CODE_FENCE = /^```[^\n]*\n([\s\S]*?)\n?```$/;

/**
 * 清理模型返回的文本。
 *
 * 只做必要的清理：去掉 markdown 代码围栏、首尾成对双引号与空白。不做格式校验 ——
 * 模型不听话也不拦，由用户判断。
 */
export class ResponseParser {
  parse(raw: string): string {
    let text = raw.trim();

    const fenced = CODE_FENCE.exec(text);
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
