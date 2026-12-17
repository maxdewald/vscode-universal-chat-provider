import type { UniversalChatProvider } from '@src/chat/provider'
import type { ServerController, ServerMode, ServerStatusSnapshot } from '@src/cliproxy/controller'
import type { QuotaSection } from '@src/extension/ui/quota-menu'
import type { QuickPickItem } from 'vscode'
import { readFileSync } from 'node:fs'
import { registerCommands } from '@src/extension/commands'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  commands,
  createOutputChannelMock,
  resetVSCodeMock,
  vscodeMock,
  window,
} from '../support/vscode'

beforeEach(() => {
  resetVSCodeMock()
})

describe('registerCommands', () => {
  it('matches every command contributed by the extension manifest', () => {
    createCommandHarness()
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      contributes: { commands: Array<{ command: string }> }
    }

    expect([
      ...vscodeMock.commandHandlers.keys(),
    ].sort()).toEqual(
      manifest.contributes.commands.map(entry => entry.command).sort(),
    )
  })

  it.each([
    [
      'login',
      (harness: CommandHarness) => harness.controller.login,
    ],
    [
      'manageAccounts',
      (harness: CommandHarness) => harness.controller.manageAccounts,
    ],
    [
      'configure',
      (harness: CommandHarness) => harness.provider.configure,
    ],
    [
      'restartServer',
      (harness: CommandHarness) => harness.controller.restartServer,
    ],
    [
      'updateBinary',
      (harness: CommandHarness) => harness.controller.updateBinary,
    ],
    [
      'resetServer',
      (harness: CommandHarness) => harness.controller.resetServer,
    ],
  ] as const)('forwards %s to its owner', async (command, getMethod) => {
    const harness = createCommandHarness()

    await commands.executeCommand(`universalChatProvider.${command}`)

    expect(getMethod(harness)).toHaveBeenCalledTimes(1)
  })

  it('refreshes the server catalog, then models, and reports the discovered count', async () => {
    const { provider, controller } = createCommandHarness()
    provider.forceRefresh.mockResolvedValueOnce([
      { id: 'a' },
      { id: 'b' },
    ])

    await commands.executeCommand('universalChatProvider.refresh')

    expect(provider.forceRefresh).toHaveBeenCalledWith(true)
    expect(controller.refreshModelCatalog).toHaveBeenCalledBefore(provider.forceRefresh)
    expect(window.showInformationMessage).toHaveBeenCalledWith('CLIProxyAPI exposed 2 chat models.')
  })

  it('opens the quota picker with provider data and controller reset actions', async () => {
    const { provider, controller } = createCommandHarness()
    provider.quotaSections.mockReturnValueOnce([
      {
        title: 'Codex',
        entries: [
          { name: '5h Quota', remainingPercent: 75 },
        ],
      },
    ])

    await commands.executeCommand('universalChatProvider.showQuota')

    expect(controller.refreshQuotas).toHaveBeenCalledTimes(1)
    expect(controller.listCodexResets).toHaveBeenCalledTimes(1)
    expect(controller.listClaudeResets).toHaveBeenCalledTimes(1)
    expect(window.showQuickPick.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ label: 'Codex · 5h Quota — 75% left' }),
    ])
  })

  it('delegates utility-model selection', async () => {
    const { provider } = createCommandHarness()

    await commands.executeCommand('universalChatProvider.setUtilityModel')

    expect(provider.getModels).toHaveBeenCalledWith(true)
    expect(window.showWarningMessage).toHaveBeenCalledWith(
      'No Universal Chat Provider models are available. Configure the provider and refresh its models first.',
    )
  })

  it('clears credentials only after confirmation', async () => {
    const { provider } = createCommandHarness()

    window.showWarningMessage.mockResolvedValueOnce(undefined)
    await commands.executeCommand('universalChatProvider.clearCredentials')
    expect(provider.clearCredentials).not.toHaveBeenCalled()

    window.showWarningMessage.mockResolvedValueOnce('Remove')
    await commands.executeCommand('universalChatProvider.clearCredentials')
    expect(provider.clearCredentials).toHaveBeenCalledTimes(1)
  })

  it('shows the extension and server output channels independently', async () => {
    const { output, serverOutput } = createCommandHarness()

    await commands.executeCommand('universalChatProvider.showLogs')
    await commands.executeCommand('universalChatProvider.showServerLogs')

    expect(output.show).toHaveBeenCalledWith(true)
    expect(serverOutput.show).toHaveBeenCalledWith(true)
  })

  it('opens settings scoped to this extension', async () => {
    createCommandHarness()

    await commands.executeCommand('universalChatProvider.openSettings')

    expect(commands.executeCommand).toHaveBeenCalledWith(
      'workbench.action.openSettings',
      '@ext:maxdewald.universal-chat-provider',
    )
  })
})

describe('manageProvider', () => {
  it.each([
    {
      mode: 'managed',
      snapshot: { mode: 'managed', status: 'running', baseUrl: 'http://127.0.0.1:8317' },
      present: ['$(debug-restart) Restart Server', '$(cloud-download) Update Proxy Binary'],
      absent: '$(settings-gear) Configure Connection',
    },
    {
      mode: 'external',
      snapshot: { mode: 'external', status: 'external', baseUrl: 'http://127.0.0.1:8317' },
      present: ['$(settings-gear) Configure Connection'],
      absent: '$(debug-restart) Restart Server',
    },
  ] as const)('shows $mode actions', async ({ mode, snapshot, present, absent }) => {
    const { controller } = createCommandHarness()
    controller.mode.mockReturnValue(mode)
    controller.statusSnapshot.mockResolvedValue(snapshot)
    window.showQuickPick.mockResolvedValueOnce(undefined)

    await commands.executeCommand('universalChatProvider.manage')

    const labels = quickPickLabels()
    expect(labels).toEqual(expect.arrayContaining([...present]))
    expect(labels).not.toContain(absent)
    expect(labels).not.toContain('$(key) Import API Key from Config')
  })

  it('shows the current models on each open and lets the user disable a missing image model', async () => {
    const { provider } = createCommandHarness()
    await commands.executeCommand('universalChatProvider.manage')
    expect(quickPickLabels()).toEqual(expect.arrayContaining(['$(sparkle) Utility Model: Default', '$(file-media) Image Model: Off']))

    const id = 'codex/gpt-image-2.6'
    provider.imageModels.set(id, 'GPT Image 2.6')
    window.showQuickPick.mockImplementationOnce(async (items) => {
      const item = (items as QuickPickItem[])[1]
      expect(item).toMatchObject({ label: 'GPT Image 2.6', description: id })
      return item
    })
    await commands.executeCommand('universalChatProvider.selectImageModel')
    provider.cachedModel.mockImplementation(modelId => modelId === 'codex/gpt-6-luna:fast'
      ? { name: 'GPT 6.0 Luna (Fast Mode)' }
      : undefined)
    vscodeMock.settings.set('chat.utilityModel', 'universal-chat-provider/codex/gpt-6-luna:fast:utility-low')
    window.showQuickPick.mockClear()
    await commands.executeCommand('universalChatProvider.manage')
    const labels = quickPickLabels()
    const start = labels.findIndex(label => label.includes('Utility Model:'))
    expect(labels.slice(start, start + 3)).toEqual([
      '$(sparkle) Utility Model: GPT 6.0 Luna (Fast Mode) · Low',
      '$(file-media) Image Model: GPT Image 2.6',
      '$(refresh) Refresh Models',
    ])

    provider.imageModels.clear()
    window.showQuickPick.mockClear()
    await commands.executeCommand('universalChatProvider.manage')
    expect(window.showQuickPick.mock.calls[0]?.[0]).toContainEqual(expect.objectContaining({
      label: `$(file-media) Image Model: ${id}`,
      description: 'Unavailable — change model or turn off',
    }))
    await commands.executeCommand('universalChatProvider.selectImageModel')
    expect(vscodeMock.settings.get('universalChatProvider.imageGeneration.model')).toBe(id)
    window.showQuickPick.mockImplementationOnce(async items => (items as QuickPickItem[])[0])
    await commands.executeCommand('universalChatProvider.selectImageModel')
    expect(vscodeMock.settings.get('universalChatProvider.imageGeneration.model')).toBe('')
    expect(vscodeMock.settings.has('chat.copilot.imageGeneration.model')).toBe(false)
  })

  it('uses the utility picker name without a default effort and falls back to the ID before discovery', async () => {
    const { provider } = createCommandHarness()
    vscodeMock.settings.set('chat.utilityModel', 'universal-chat-provider/codex/gpt-6-luna')
    await commands.executeCommand('universalChatProvider.manage')
    expect(quickPickLabels()).toContain('$(sparkle) Utility Model: codex/gpt-6-luna')

    provider.cachedModel.mockReturnValue({ name: 'GPT 6.0 Luna' })
    window.showQuickPick.mockClear()
    await commands.executeCommand('universalChatProvider.manage')
    expect(quickPickLabels()).toContain('$(sparkle) Utility Model: GPT 6.0 Luna')
    expect(provider.getModels).not.toHaveBeenCalled()
  })

  it('shows dictation settings only while an engine is on', async () => {
    createCommandHarness()

    await commands.executeCommand('universalChatProvider.manage')
    expect(window.showQuickPick.mock.calls[0]?.[0]).toContainEqual(expect.objectContaining({ label: '$(mic) Dictation: Off', description: 'Unofficial speech-to-text' }))
    expect(quickPickLabels()).not.toContain('$(record) Microphone: System Default')

    vscodeMock.settings.set('universalChatProvider.dictation.engine', 'gpt-transcribe')
    vscodeMock.settings.set('universalChatProvider.dictation.language', 'auto')
    window.showQuickPick.mockClear()
    await commands.executeCommand('universalChatProvider.manage')

    expect(window.showQuickPick.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: '$(mic-filled) Dictation: gpt-transcribe', description: 'Change engine or turn off' }),
      expect.objectContaining({ label: '$(record) Microphone: System Default' }),
      expect.objectContaining({ label: '$(globe) Languages: Automatic' }),
      expect.objectContaining({ label: '$(book) Edit Vocabulary…' }),
    ]))
    await commands.executeCommand('universalChatProvider.editDictationVocabulary')
    expect(commands.executeCommand).toHaveBeenCalledWith('workbench.action.openSettings', '@id:universalChatProvider.dictation.vocabulary')
  })

  it('opens the dictation engine and language pickers', async () => {
    const { provider } = createCommandHarness()

    await commands.executeCommand('universalChatProvider.selectDictationEngine')
    await commands.executeCommand('universalChatProvider.selectDictationLanguage')

    expect(provider.getModels).toHaveBeenCalledWith(true)
    expect(window.showQuickPick).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ title: 'Dictation Engine' }))
    expect(window.showQuickPick).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ title: 'Dictation Languages', canPickMany: true }))
  })

  it.each([
    [
      'managed',
      { mode: 'managed', status: 'running', baseUrl: 'http://127.0.0.1:8317' },
      'universalChatProvider.showServerLogs',
    ],
    [
      'external',
      { mode: 'external', status: 'external', baseUrl: 'http://127.0.0.1:8317' },
      'universalChatProvider.showLogs',
    ],
  ] as const)('dispatches the %s status row', async (mode, snapshot, command) => {
    const { controller } = createCommandHarness()
    controller.mode.mockReturnValue(mode)
    controller.statusSnapshot.mockResolvedValue(snapshot)
    window.showQuickPick.mockImplementationOnce(async items => (items as QuickPickItem[])[0])

    await commands.executeCommand('universalChatProvider.manage')

    expect(commands.executeCommand).toHaveBeenCalledWith(command)
  })
})

function createCommandHarness() {
  const provider = {
    quotaSections: vi.fn((): QuotaSection[] => []),
    forceRefresh: vi.fn(async () => [] as Array<{ id: string }>),
    configure: vi.fn(async () => {}),
    getModels: vi.fn(async () => []),
    cachedModel: vi.fn<(id: string) => { name: string } | undefined>(),
    imageModels: new Map<string, string>(),
    getUtilityEffort: vi.fn(() => undefined),
    updateUtilityEffort: vi.fn(async () => {}),
    clearCredentials: vi.fn(async () => {}),
  }
  const controller = {
    mode: vi.fn<() => ServerMode>(() => 'managed'),
    statusSnapshot: vi.fn<() => Promise<ServerStatusSnapshot>>(async () => ({ mode: 'managed', status: 'running', baseUrl: 'http://127.0.0.1:8317' })),
    login: vi.fn(async () => {}),
    manageAccounts: vi.fn(async () => {}),
    refreshQuotas: vi.fn(async () => {}),
    refreshModelCatalog: vi.fn(async () => {}),
    listCodexResets: vi.fn(async () => []),
    claimCodexReset: vi.fn(async () => 'failed' as const),
    listClaudeResets: vi.fn(async () => []),
    claimClaudeReset: vi.fn(async () => 'failed' as const),
    restartServer: vi.fn(async () => {}),
    updateBinary: vi.fn(async () => {}),
    resetServer: vi.fn(async () => {}),
  }
  const output = createOutputChannelMock('Universal Chat Provider')
  const serverOutput = createOutputChannelMock('CLIProxyAPI Server')
  registerCommands(
    provider as unknown as UniversalChatProvider,
    controller as unknown as ServerController,
    output as never,
    serverOutput as never,
    {} as never,
  )
  return {
    provider,
    controller,
    output,
    serverOutput,
  }
}

type CommandHarness = ReturnType<typeof createCommandHarness>

function quickPickLabels(): string[] {
  return (window.showQuickPick.mock.calls[0]?.[0] as QuickPickItem[]).map(item => item.label)
}
