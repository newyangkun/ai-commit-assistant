import { promises as fs } from 'node:fs';
import { posix } from 'node:path';
import type { Uri as VscodeUri } from 'vscode';

/**
 * 手写的 `vscode` 模块 mock。
 *
 * vitest.config.ts 里把 `vscode` 别名指向本文件，因此 `import * as vscode from 'vscode'`
 * 在测试运行时解析到这里；类型检查仍走 @types/vscode。
 */

export class Uri {
  private constructor(
    readonly fsPath: string,
    readonly scheme: string = 'file',
  ) {}

  static file(p: string): Uri {
    return new Uri(p);
  }

  static parse(value: string): Uri {
    return new Uri(value.replace(/^file:\/\//, ''));
  }

  static joinPath(base: Uri, ...segments: string[]): Uri {
    // 与真实 Uri.joinPath 一致：会归一化 '..'
    return new Uri(posix.join(base.fsPath, ...segments));
  }

  get path(): string {
    return this.fsPath;
  }

  toString(): string {
    return `${this.scheme}://${this.fsPath}`;
  }
}

export class Disposable {
  constructor(private readonly onDispose: () => void = () => undefined) {}

  dispose(): void {
    this.onDispose();
  }

  static from(...items: Array<{ dispose(): unknown }>): Disposable {
    return new Disposable(() => items.forEach((item) => item.dispose()));
  }
}

export class EventEmitter<T> {
  private listeners: Array<(e: T) => void> = [];

  readonly event = (listener: (e: T) => void): Disposable => {
    this.listeners.push(listener);
    return new Disposable(() => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    });
  };

  fire(e: T): void {
    for (const listener of [...this.listeners]) {
      listener(e);
    }
  }

  dispose(): void {
    this.listeners = [];
  }
}

export class ThemeIcon {
  constructor(readonly id: string) {}
}

export const version = '1.82.0';

/** 与真实 API 数值一致 */
export const ProgressLocation = {
  SourceControl: 1,
  Window: 10,
  Notification: 15,
};

export interface MockRepository {
  rootUri: VscodeUri;
  inputBox: { value: string };
}

interface MockState {
  configuration: Record<string, Record<string, unknown>>;
  secrets: Map<string, string>;
  globalState: Map<string, unknown>;
  repositories: MockRepository[];
  commands: Map<string, (...args: unknown[]) => unknown>;
  activeEditor: { document: { uri: VscodeUri } } | undefined;
  outputChannels: Map<string, string[]>;
  shownErrors: string[];
  shownInfos: string[];
  extensions: Map<string, unknown>;
  activatedExtensions: Set<string>;
  files: Map<string, string | Error>;
  quickPickResult: unknown;
  inputBoxResult: string | undefined;
  inputBoxResults: Array<string | undefined>;
}

const state: MockState = {
  configuration: {},
  secrets: new Map(),
  globalState: new Map(),
  repositories: [],
  commands: new Map(),
  activeEditor: undefined,
  outputChannels: new Map(),
  shownErrors: [],
  shownInfos: [],
  extensions: new Map(),
  activatedExtensions: new Set(),
  files: new Map(),
  quickPickResult: undefined,
  inputBoxResult: undefined,
  inputBoxResults: [],
};

const configurationChanged = new EventEmitter<{ affectsConfiguration(section: string): boolean }>();
const secretStorageChanged = new EventEmitter<{ key: string }>();

export const workspace = {
  getConfiguration(section: string) {
    return {
      get<T>(key: string, defaultValue?: T): T | undefined {
        const bag = state.configuration[section] ?? {};
        return (key in bag ? bag[key] : defaultValue) as T | undefined;
      },
      async update(key: string, value: unknown): Promise<void> {
        state.configuration[section] = { ...(state.configuration[section] ?? {}), [key]: value };
      },
    };
  },
  fs: {
    async readFile(uri: Uri): Promise<Uint8Array> {
      const preset = state.files.get(uri.fsPath);
      if (preset !== undefined) {
        if (preset instanceof Error) {
          throw preset;
        }
        return Buffer.from(preset, 'utf8');
      }
      return fs.readFile(uri.fsPath);
    },
  },
  onDidChangeConfiguration: configurationChanged.event,
};

export const window = {
  get activeTextEditor(): { document: { uri: VscodeUri } } | undefined {
    return state.activeEditor;
  },
  async showErrorMessage(message: string): Promise<undefined> {
    state.shownErrors.push(message);
    return undefined;
  },
  async showInformationMessage(message: string): Promise<undefined> {
    state.shownInfos.push(message);
    return undefined;
  },
  async showInputBox(options?: { prompt?: string; value?: string; password?: boolean }): Promise<string | undefined> {
    void options;
    if (state.inputBoxResults.length > 0) {
      return state.inputBoxResults.shift();
    }
    return state.inputBoxResult;
  },
  async showQuickPick(items?: unknown): Promise<unknown> {
    if (typeof state.quickPickResult === 'function') {
      return (state.quickPickResult as (i: unknown) => unknown)(items);
    }
    return state.quickPickResult;
  },
  async withProgress<T>(
    options: { title?: string; location?: number },
    task: (progress: { report(value: unknown): void }, token: unknown) => Promise<T>,
  ): Promise<T> {
    void options;
    return task({ report: () => undefined }, { isCancellationRequested: false });
  },
  createOutputChannel(name: string) {
    const lines: string[] = [];
    state.outputChannels.set(name, lines);
    return {
      name,
      appendLine(line: string): void {
        lines.push(line);
      },
      append(text: string): void {
        lines.push(text);
      },
      clear(): void {
        lines.length = 0;
      },
      show(): void {},
      hide(): void {},
      dispose(): void {},
    };
  },
};

/**
 * SecretStorage 的测试替身。
 *
 * 注意：真实的 VS Code API **没有**全局 `vscode.secrets` —— SecretStorage 只能从
 * `context.secrets` 取得。因此这里导出的是给测试注入用的替身，而不是 vscode API 的一部分。
 */
export const mockSecretStorage = {
  onDidChange: secretStorageChanged.event,
  async keys(): Promise<string[]> {
    return [...state.secrets.keys()];
  },
  async get(key: string): Promise<string | undefined> {
    return state.secrets.get(key);
  },
  async store(key: string, value: string): Promise<void> {
    state.secrets.set(key, value);
  },
  async delete(key: string): Promise<void> {
    state.secrets.delete(key);
  },
};

/**
 * `context.globalState`（Memento）的测试替身 —— 扩展宿主里拿到的就是它。
 */
export const mockGlobalState = {
  keys(): readonly string[] {
    return [...state.globalState.keys()];
  },
  get(key: string): unknown {
    return state.globalState.get(key);
  },
  async update(key: string, value: unknown): Promise<void> {
    if (value === undefined) {
      state.globalState.delete(key);
    } else {
      state.globalState.set(key, value);
    }
  },
};

export const commands = {
  registerCommand(id: string, callback: (...args: unknown[]) => unknown): Disposable {
    state.commands.set(id, callback);
    return new Disposable(() => state.commands.delete(id));
  },
  async executeCommand(id: string, ...args: unknown[]): Promise<unknown> {
    const callback = state.commands.get(id);
    if (!callback) {
      throw new Error(`命令未注册: ${id}`);
    }
    return callback(...args);
  },
};

export const extensions = {
  /**
   * 返回 `{ exports, activate }` 形态 —— 与真实 API 的 Extension<T> 一致。
   *
   * 真实扩展在激活前 `exports` 是 undefined，必须先 `await activate()` 才能拿到，
   * 这里照此模拟。
   */
  getExtension(id: string): { exports: unknown; activate(): Promise<unknown> } | undefined {
    if (!state.extensions.has(id)) {
      return undefined;
    }
    const value = state.extensions.get(id);
    return {
      get exports(): unknown {
        return state.activatedExtensions.has(id) ? value : undefined;
      },
      activate: async (): Promise<unknown> => {
        state.activatedExtensions.add(id);
        return value;
      },
    };
  },
};

// ---------------------------------------------------------------------------
// 测试钩子
// ---------------------------------------------------------------------------

export function __resetMocks(): void {
  state.configuration = {};
  state.secrets.clear();
  state.globalState.clear();
  state.repositories = [];
  state.commands.clear();
  state.activeEditor = undefined;
  state.outputChannels.clear();
  state.shownErrors = [];
  state.shownInfos = [];
  state.extensions.clear();
  state.activatedExtensions.clear();
  state.files.clear();
  state.quickPickResult = undefined;
  state.inputBoxResult = undefined;
  state.inputBoxResults = [];
}

/** 设置某个 section 的配置项（键名相对 section，如 `ai.baseUrl`） */
export function __setConfiguration(values: Record<string, unknown>, section = 'gitCommitHelper'): void {
  state.configuration[section] = { ...(state.configuration[section] ?? {}), ...values };
}

export function __setRepositories(repositories: MockRepository[]): void {
  state.repositories = repositories;
}

/**
 * 造一个类型正确的 Uri。
 *
 * mock 里的 Uri 类只是 @types/vscode 那个 Uri 的运行时子集，结构上并不完全兼容，
 * 因此对外一律通过这个函数返回 `vscode.Uri`。
 */
export function mockUri(fsPath: string): VscodeUri {
  return Uri.file(fsPath) as unknown as VscodeUri;
}

export function __setSecret(key: string, value: string): void {
  state.secrets.set(key, value);
}

export function __getRegisteredCommands(): string[] {
  return [...state.commands.keys()];
}

export function __setActiveEditor(uri: VscodeUri | undefined): void {
  state.activeEditor = uri ? { document: { uri } } : undefined;
}

export function __getShownErrors(): string[] {
  return [...state.shownErrors];
}

export function __getShownInfos(): string[] {
  return [...state.shownInfos];
}

export function __getOutputLines(name: string): string[] {
  return [...(state.outputChannels.get(name) ?? [])];
}

export function __setExtension(id: string, exports: unknown): void {
  state.extensions.set(id, exports);
}

/** 某个扩展是否已被激活过 */
export function __isExtensionActivated(id: string): boolean {
  return state.activatedExtensions.has(id);
}

/** 预设 showQuickPick 的返回结果；传函数则用候选项调用它 */
export function __setQuickPickResult(value: unknown): void {
  state.quickPickResult = value;
}

/** 预设 showInputBox 依次返回的值 */
export function __setInputBoxResults(values: Array<string | undefined>): void {
  state.inputBoxResults = [...values];
}

/** 触发一次配置变更事件 */
export function __fireConfigurationChange(): void {
  configurationChanged.fire({ affectsConfiguration: () => true });
}

/**
 * 预设某个文件的内容 —— 传 Error 表示读取该文件时失败。
 * 未预设的文件会真的从磁盘读取。
 */
export function __setFileContent(path: string, content: string | Error): void {
  state.files.set(path, content);
}
