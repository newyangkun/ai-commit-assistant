/** 日志出口；结构上与 vscode.OutputChannel 兼容，便于测试注入 */
export interface LogSink {
  appendLine(line: string): void;
}

/**
 * 输出面板日志。
 *
 * 只记录模型名、耗时这类元信息 —— 不记录完整 diff、完整 prompt 或响应体。
 */
export class Logger {
  constructor(private readonly channel: LogSink) {}

  log(message: string): void {
    this.channel.appendLine(message);
  }
}
