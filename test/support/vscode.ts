import type * as vscode from 'vscode'
import type { ExtensionContext } from 'vscode'
import { createVSCodeMock } from 'jest-mock-vscode'
import { vi } from 'vitest'

// Value-types/enums come from jest-mock-vscode; the LM provider API, env, extensions,
// CancellationTokenSource and the behavioral fakes below are hand-written (jmv omits them).
const base = createVSCodeMock(vi) as unknown as typeof vscode

export const { Uri, EventEmitter, MarkdownString, ThemeColor, ConfigurationTarget, StatusBarAlignment, ProgressLocation, LanguageModelDataPart } = base

class MockDisposable {
  disposed = false

  constructor(private readonly callback: () => void = () => {}) {}

  dispose(): void {
    if (this.disposed)
      return
    this.disposed = true
    this.callback()
  }
}

export class CancellationTokenSource {
  private readonly emitter = new EventEmitter<void>()
  token = {
    isCancellationRequested: false,
    onCancellationRequested: this.emitter.event,
  }

  cancel(): void {
    this.token.isCancellationRequested = true
    this.emitter.fire()
  }

  dispose(): void {
    this.emitter.dispose()
  }
}

export enum LanguageModelChatMessageRole {
  User = 1,
  Assistant = 2,
  System = 3,
}

export enum LanguageModelChatToolMode {
  Auto = 1,
  Required = 2,
}

export enum QuickPickItemKind {
  Separator = -1,
  Default = 0,
}

export class ThemeIcon {
  constructor(readonly id: string) {}
}

export class RelativePattern {
  constructor(
    readonly base: unknown,
    readonly pattern: string,
  ) {}
}

export class LanguageModelTextPart {
  constructor(readonly value: string) {}
}

export class LanguageModelThinkingPart {
  constructor(
    readonly value: string,
    readonly id?: string,
    readonly metadata?: Record<string, unknown>,
  ) {}
}

export class LanguageModelToolCallPart {
  constructor(
    readonly callId: string,
    readonly name: string,
    readonly input: object,
  ) {}
}

export class LanguageModelToolResultPart {
  constructor(
    readonly callId: string,
    readonly content: unknown[],
  ) {}
}

export class LanguageModelError extends Error {
  static NoPermissions(message = 'No permissions'): LanguageModelError {
    return new LanguageModelError(message, 'NoPermissions')
  }

  static Blocked(message = 'Blocked'): LanguageModelError {
    return new LanguageModelError(message, 'Blocked')
  }

  static NotFound(message = 'Not found'): LanguageModelError {
    return new LanguageModelError(message, 'NotFound')
  }

  static RateLimited(message = 'Rate limited', retryAfter?: number): LanguageModelError {
    return new LanguageModelError(message, 'RateLimited', retryAfter)
  }

  private constructor(message: string, readonly code: string, readonly retryAfter?: number) {
    super(message)
  }
}

const settings = new Map<string, unknown>()
const secrets = new Map<string, string>()
const commandHandlers = new Map<string, (...args: unknown[]) => unknown>()

export interface MockOutputChannel {
  name: string
  append: ReturnType<typeof vi.fn>
  appendLine: ReturnType<typeof vi.fn>
  show: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
}

export interface MockStatusBarItem {
  text: string
  tooltip: string | vscode.MarkdownString | undefined
  command: string | undefined
  backgroundColor: vscode.ThemeColor | undefined
  show: ReturnType<typeof vi.fn>
  hide: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
}

export function createOutputChannelMock(name = 'Test Output'): MockOutputChannel {
  return {
    name,
    append: vi.fn(),
    appendLine: vi.fn(),
    show: vi.fn(),
    dispose: vi.fn(),
  }
}

export function createStatusBarItemMock(): MockStatusBarItem {
  return {
    text: '',
    tooltip: '',
    command: undefined,
    backgroundColor: undefined,
    show: vi.fn(),
    hide: vi.fn(),
    dispose: vi.fn(),
  }
}

const outputChannels: MockOutputChannel[] = []
const statusBarItems: Array<{ alignment: number | undefined, priority: number | undefined, item: MockStatusBarItem }> = []

export const vscodeMock = {
  settings,
  secrets,
  commandHandlers,
  registeredProviders: [] as Array<{ vendor: string, provider: unknown }>,
  output: createOutputChannelMock(),
  outputChannels,
  statusBarItems,
}

export const statusBarItem = createStatusBarItemMock()

export function outputChannelByName(name: string): MockOutputChannel | undefined {
  return outputChannels.find(channel => channel.name === name)
}

export function statusBarItemByPriority(priority: number): MockStatusBarItem | undefined {
  return statusBarItems.find(entry => entry.priority === priority)?.item
}

function createWatcher(): { onDidCreate: () => MockDisposable, onDidChange: () => MockDisposable, onDidDelete: () => MockDisposable, dispose: () => void } {
  return {
    onDidCreate: () => new MockDisposable(),
    onDidChange: () => new MockDisposable(),
    onDidDelete: () => new MockDisposable(),
    dispose: () => {},
  }
}

export const window = {
  showOpenDialog: vi.fn(async (): Promise<vscode.Uri[] | undefined> => undefined),
  createOutputChannel: vi.fn((name: string = 'Test Output', _options?: unknown) => {
    const channel = createOutputChannelMock(name)
    outputChannels.push(channel)
    return channel
  }),
  createStatusBarItem: vi.fn((alignment?: number, priority?: number) => {
    const item = createStatusBarItemMock()
    statusBarItems.push({ alignment, priority, item })
    return item
  }),
  showInformationMessage: vi.fn(async (_message?: string, ..._items: unknown[]) => undefined as string | undefined),
  showWarningMessage: vi.fn(async (_message?: string, ..._items: unknown[]) => undefined as string | undefined),
  showErrorMessage: vi.fn(async (_message?: string, ..._items: unknown[]) => undefined as string | undefined),
  showInputBox: vi.fn(async (_options?: { validateInput?: (value: string) => string | undefined }) =>
    undefined as string | undefined),
  showQuickPick: vi.fn(async (_items?: unknown, _options?: unknown): Promise<unknown> =>
    undefined),
  withProgress: vi.fn(async (_options: unknown, task: (progress: unknown, token: unknown) => unknown) =>
    task({
      report: vi.fn(),
    }, {
      isCancellationRequested: false,
      onCancellationRequested: () => new MockDisposable(),
    })),
}

export const workspace = {
  name: undefined as string | undefined,
  isTrusted: true,
  workspaceSettings: new Map<string, unknown>(),
  getConfiguration: vi.fn((section: string) => ({
    inspect(key: string) {
      const id = `${section}.${key}`
      return {
        globalValue: settings.get(id),
        workspaceValue: workspace.workspaceSettings.get(id),
      }
    },
    get<T>(key: string, fallback?: T): T {
      const value = settings.get(`${section}.${key}`)
      return (value === undefined
        ? fallback
        : value) as T
    },
    async update(key: string, value: unknown): Promise<void> {
      settings.set(`${section}.${key}`, value)
    },
  })),
  createFileSystemWatcher: vi.fn((_pattern: unknown) => createWatcher()),
  onDidChangeConfiguration: vi.fn((_listener: (event: { affectsConfiguration: (section: string) => boolean }) => void) => new MockDisposable()),
  fs: {
    stat: vi.fn(async (_uri: vscode.Uri) => ({ size: 0 })),
    readFile: vi.fn(async (_uri: vscode.Uri) => new Uint8Array()),
  },
}

export const env = {
  language: 'en',
  remoteName: undefined as string | undefined,
  openExternal: vi.fn(async (_uri: vscode.Uri) => true),
  asExternalUri: vi.fn(async (uri: vscode.Uri) => uri),
}

export const extensions = {
  getExtension: vi.fn(),
}

export const commands = {
  registerCommand: vi.fn((command: string, handler: (...args: unknown[]) => unknown) => {
    commandHandlers.set(command, handler)
    return new MockDisposable(() => commandHandlers.delete(command))
  }),
  executeCommand: vi.fn(async (command: string, ...args: unknown[]) => {
    return await commandHandlers.get(command)?.(...args)
  }),
}

export const lm = {
  registerTool: vi.fn((_name: string, _tool: vscode.LanguageModelTool<unknown>) => new MockDisposable()),
  registerLanguageModelChatProvider: vi.fn((vendor: string, provider: unknown) => {
    vscodeMock.registeredProviders.push({ vendor, provider })
    return new MockDisposable()
  }),
}

export function createExtensionContext(options: {
  globalStoragePath?: string
  globalState?: Map<string, unknown>
  secrets?: Map<string, string>
} = {}): ExtensionContext {
  const globalState = options.globalState ?? new Map<string, unknown>()
  const contextSecrets = options.secrets ?? secrets
  return {
    subscriptions: [],
    globalStorageUri: options.globalStoragePath === undefined
      ? undefined
      : { fsPath: options.globalStoragePath },
    globalState: {
      get: <T>(key: string, fallback?: T): T => (globalState.get(key) ?? fallback) as T,
      update: async (key: string, value: unknown) => {
        globalState.set(key, value)
      },
    },
    secrets: {
      get: async (key: string) => contextSecrets.get(key),
      store: async (key: string, value: string) => {
        contextSecrets.set(key, value)
      },
      delete: async (key: string) => {
        contextSecrets.delete(key)
      },
      onDidChange: () => new MockDisposable(),
    },
  } as unknown as ExtensionContext
}

export function resetVSCodeMock(): void {
  settings.clear()
  secrets.clear()
  commandHandlers.clear()
  vscodeMock.registeredProviders.length = 0
  outputChannels.length = 0
  statusBarItems.length = 0
  for (const mock of [
    vscodeMock.output.append,
    vscodeMock.output.appendLine,
    vscodeMock.output.show,
    vscodeMock.output.dispose,
  ])
    mock.mockReset()
  for (const value of Object.values(window))
    value.mockReset()
  window.createOutputChannel.mockImplementation((name: string = 'Test Output') => {
    const channel = createOutputChannelMock(name)
    outputChannels.push(channel)
    return channel
  })
  window.createStatusBarItem.mockImplementation((alignment?: number, priority?: number) => {
    const item = createStatusBarItemMock()
    statusBarItems.push({ alignment, priority, item })
    return item
  })
  window.withProgress.mockImplementation(async (_options, task) =>
    task({
      report: vi.fn(),
    }, {
      isCancellationRequested: false,
      onCancellationRequested: () => new MockDisposable(),
    }))
  Object.assign(statusBarItem, createStatusBarItemMock())
  workspace.name = undefined
  workspace.isTrusted = true
  workspace.workspaceSettings.clear()
  workspace.fs.stat.mockReset()
  workspace.fs.readFile.mockReset()
  workspace.fs.stat.mockResolvedValue({ size: 0 })
  workspace.fs.readFile.mockResolvedValue(new Uint8Array())
  env.language = 'en'
  env.remoteName = undefined
  env.openExternal.mockReset()
  env.openExternal.mockResolvedValue(true)
  env.asExternalUri.mockReset()
  env.asExternalUri.mockImplementation(async uri => uri)
  extensions.getExtension.mockReset()
}
