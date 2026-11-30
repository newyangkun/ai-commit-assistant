/** 生成 commit message 使用的语言 */
export type Language = 'zh-CN' | 'en';

/** 一条规范规则：要么直接给文本，要么指向仓库里的文件 */
export interface InstructionEntry {
  text?: string;
  file?: string;
}

/** 处理后的 diff：已过滤、已脱敏、已截断 */
export interface DiffContext {
  text: string;
  files: string[];
  truncated: boolean;
}

/** 送给 Provider 的输入 */
export interface CommitInput {
  diff: string;
  changedFiles: string[];
  /** diff 是否因为过长被截断 —— 模型必须知道它看到的不是全部改动 */
  truncated: boolean;
  language: Language;
  instructions: InstructionEntry[];
}
