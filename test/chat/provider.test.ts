import type { ProxyRequestBody } from '@src/chat/requests/request-builder'
import type { StreamCallbacks } from '@src/cliproxy/api/proxy-client'
import type { LanguageModelChatMessageRole, OutputChannel } from 'vscode'
import { fetchCatalog } from '@src/chat/models/catalog'
import { UniversalChatProvider, utilityModelId } from '@src/chat/provider'
import { estimateTokens } from '@src/chat/requests/estimate'
import { reasoningMarkerPart, reasoningThinkingMetadata } from '@src/chat/requests/reasoning-replay'
import { ProxyHttpError } from '@src/cliproxy/api/errors'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CancellationTokenSource,
  LanguageModelChatToolMode,
  LanguageModelDataPart,
  LanguageModelTextPart,
  LanguageModelToolCallPart,
} from 'vscode'
import { createProviderModel, decodeJsonDataPart, singleModelDiscovery, userTextMessage } from '../support/chat'
import { createExtensionContext, LanguageModelThinkingPart, resetVSCodeMock, vscodeMock, window, workspace } from '../support/vscode'

const clientMocks = vi.hoisted(() => ({
  discover: vi.fn(),
  streamResponse: vi.fn(),
}))

vi.mock('../../src/cliproxy/api/proxy-client', () => ({
  CLIProxyClient: class {
    discover = clientMocks.discover
    streamResponse = clientMocks.streamResponse
  },
}))

vi.mock('../../src/chat/models/catalog', () => ({
  fetchCatalog: vi.fn(async () => ({
    router: new Map(),
    modelsDev: new Map(),
  })),
}))

const fastCatalog = {
  router: new Map(),
  modelsDev: new Map([
    [
      'model-a',
      { id: 'model-a', fastCostMultiplier: 2 },
    ],
  ]),
}

beforeEach(() => {
  resetVSCodeMock()
  clientMocks.discover.mockReset()
  clientMocks.streamResponse.mockReset()
  vscodeMock.settings.set('universalChatProvider.baseUrl', 'http://proxy/')
})

describe('language model provider', () => {
  it('distinguishes foreground activity from utility and compaction requests', async () => {
    const provider = createProvider('secret')
    const activity = vi.fn()
    provider.onActivity = activity
    clientMocks.streamResponse.mockResolvedValue(undefined)
    for (const [selected, messages, foreground] of [
      [
        model(),
        [
          userTextMessage('hello'),
        ],
        true,
      ],
      [
        {
          ...model(),
          id: utilityModelId(model().id, 'low'),
        },
        [
          userTextMessage('title'),
        ],
        false,
      ],
      [
        model(),
        compactionMessages(),
        false,
      ],
    ] as const) {
      await provider.provideLanguageModelChatResponse(selected, messages, options(), {
        report: vi.fn(),
      }, new CancellationTokenSource().token)
      expect(activity).toHaveBeenLastCalledWith(expect.objectContaining({ proxyModelId: selected.proxyModelId }), foreground)
    }
  })

  it('requires credentials and returns zero for cancelled token counting', async () => {
    const provider = createProvider()
    const token = new CancellationTokenSource()

    await expect(provider.provideLanguageModelChatResponse(
      model(),
      [],
      options(),
      {
        report: vi.fn(),
      },
      token.token,
    )).rejects.toMatchObject({ code: 'NoPermissions' })

    await expect(provider.provideLanguageModelChatResponse(
      model(),
      [],
      {
        ...options(),
        requestInitiator: 'github.copilot-chat',
      } as ReturnType<typeof options>,
      {
        report: vi.fn(),
      },
      token.token,
    )).rejects.toMatchObject({ message: 'Configure a CLIProxyAPI API key first.', stack: '' })

    token.cancel()
    await expect(provider.provideTokenCount(model(), 'hello', token.token)).resolves.toBe(0)
    await expect(provider.provideLanguageModelChatInformation({ silent: true }, token.token)).resolves.toEqual([])
  })

  it('translates streaming callbacks into VS Code response parts and usage logs', async () => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockImplementation(async (_body: unknown, callbacks: StreamCallbacks) => {
      callbacks.onThinking?.('thinking', 'rs_1:0')
      callbacks.onReasoning?.([
        { type: 'reasoning', id: 'rs_1', encrypted_content: 'blob' },
      ], 'rs_1:0')
      callbacks.onText('text')
      callbacks.onToolCall('call', 'lookup', { q: 'x' })
      callbacks.onUsage?.({ output_tokens: 3 })
      callbacks.onResponseReasoning?.([
        { type: 'reasoning', id: 'rs_1', encrypted_content: 'blob' },
      ])
    })
    const report = vi.fn()

    await provider.provideLanguageModelChatResponse(
      {
        ...model(),
        reasoningEffort: 'high',
      },
      [
        userTextMessage('hello'),
      ],
      options(),
      { report },
      new CancellationTokenSource().token,
    )

    expect(clientMocks.streamResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'model-a',
        reasoning: { effort: 'high', summary: 'concise' },
      }),
      expect.any(Object),
      expect.any(AbortSignal),
    )
    const thinkingPart = report.mock.calls[0]?.[0] as LanguageModelThinkingPart
    expect(thinkingPart).toBeInstanceOf(LanguageModelThinkingPart)
    expect(thinkingPart.value).toBe('thinking')
    expect(thinkingPart.id).toBe('rs_1:0')
    const reasoning = [
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'blob' },
    ]
    expect(report.mock.calls[1]?.[0]).toEqual(new LanguageModelThinkingPart('', 'rs_1:0', reasoningThinkingMetadata('model-a', reasoning)))
    expect(report.mock.calls[2]?.[0]).toEqual(new LanguageModelTextPart('text'))
    expect(report.mock.calls[3]?.[0]).toEqual(new LanguageModelToolCallPart('call', 'lookup', { q: 'x' }))
    expect(report.mock.calls[5]?.[0]).toEqual(reasoningMarkerPart('model-a', reasoning))
    const usagePart = report.mock.calls[4]?.[0] as LanguageModelDataPart
    expect(usagePart).toBeInstanceOf(LanguageModelDataPart)
    expect(usagePart.mimeType).toBe('usage')
    expect(decodeJsonDataPart(usagePart)).toEqual({
      prompt_tokens: 0,
      completion_tokens: 3,
      total_tokens: 3,
    })
    expect(vscodeMock.output.appendLine).toHaveBeenCalledWith(
      '[usage] model-a: effort=high input=0 cached=n/a write=0 output=3 hit=n/a raw={"output_tokens":3}',
    )
  })

  it('refuses a session the Agent Host cut down to a previous_response_id instead of sending it on', async () => {
    const provider = createProvider('secret')
    const cut = [
      {
        role: 2 as LanguageModelChatMessageRole,
        content: [
          LanguageModelDataPart.text('model-a\\resp_1', 'stateful_marker'),
        ],
        name: undefined,
      },
      userTextMessage('tool output'),
    ]

    await expect(provider.provideLanguageModelChatResponse(model(), cut, options(), {
      report: vi.fn(),
    }, new CancellationTokenSource().token))
      .rejects
      .toThrow('Start a new session.')
    expect(clientMocks.streamResponse).not.toHaveBeenCalled()
  })

  it('restores Claude tool names garbled from CLIProxyAPI aliases only when one declared tool matches', async () => {
    const provider = createProvider('secret')
    const names = [
      'mirror_bash',
      'mcp__crouch_elder__web_search',
      'wealth_session_store_sql',
      'bash_shutdown',
      'mirror_shell',
      'delete_file',
      'mcp__a_b__delete_file',
    ]
    clientMocks.streamResponse.mockImplementation(async (_body: unknown, callbacks: StreamCallbacks) => {
      for (const name of names)
        callbacks.onToolCall(name, name, {})
    })
    const tools = [
      'bash',
      'bash_shutdown',
      'web_search',
      'session_store_sql',
      'file',
      'delete_file',
    ].map(name => ({ name, description: name }))
    const toolNames = async (selected: ReturnType<typeof model>): Promise<string[]> => {
      const report = vi.fn()
      await provider.provideLanguageModelChatResponse(selected, [
        userTextMessage('hello'),
      ], {
        ...options(),
        tools,
      }, { report }, new CancellationTokenSource().token)
      return report.mock.calls.map(([part]) => (part as LanguageModelToolCallPart).name)
    }

    await expect(toolNames({
      ...model(),
      proxyOwner: 'anthropic',
    }))
      .resolves
      .toEqual([
        'bash',
        'web_search',
        'session_store_sql',
        'bash_shutdown',
        'mirror_shell',
        'delete_file',
        'mcp__a_b__delete_file',
      ])
    expect(vscodeMock.output.appendLine).toHaveBeenCalledWith('[tools] repaired model=model-a from=mirror_bash to=bash')
    expect(vscodeMock.output.appendLine).toHaveBeenCalledWith('[tools] undeclared model=model-a name=mirror_shell')
    await expect(toolNames(model())).resolves.toEqual(names)
  })

  it('forwards model-scoped body cache keys across model switches and compaction', async () => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockResolvedValue(undefined)

    for (const [proxyModelId, messages] of [
      [
        'model-a',
        [
          userTextMessage('hello'),
        ],
      ],
      [
        'model-b',
        compactionMessages(),
      ],
    ] as const) {
      await provider.provideLanguageModelChatResponse(
        {
          ...model(),
          id: proxyModelId,
          proxyModelId,
        },
        messages,
        {
          ...options(),
          modelOptions: { _conversationId: 'copilot-session-123' },
        },
        {
          report: vi.fn(),
        },
        new CancellationTokenSource().token,
      )
    }

    const calls = clientMocks.streamResponse.mock.calls
    const sessionIds = calls.map(call => (call[0] as ProxyRequestBody).prompt_cache_key)
    expect(sessionIds).toEqual([
      expect.any(String),
      expect.any(String),
    ])
    expect(new Set(sessionIds).size).toBe(2)
    expect(clientMocks.streamResponse.mock.calls[1]?.[0]).toHaveProperty('model', 'model-b')
  })

  it('keeps identical prompts in separate Copilot conversations distinct', async () => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockResolvedValue(undefined)

    for (const conversationId of ['chat-1', 'chat-2']) {
      await provider.provideLanguageModelChatResponse(
        model(),
        [
          userTextMessage('hello'),
        ],
        {
          ...options(),
          modelOptions: { _conversationId: conversationId },
        },
        {
          report: vi.fn(),
        },
        new CancellationTokenSource().token,
      )
    }

    const sessionIds = clientMocks.streamResponse.mock.calls.map(call => (call[0] as ProxyRequestBody).prompt_cache_key)
    expect(sessionIds).toEqual([
      expect.any(String),
      expect.any(String),
    ])
    expect(new Set(sessionIds).size).toBe(2)
  })

  it('does not invent a session id when neither conversation id nor prompt cache key exists', async () => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockResolvedValue(undefined)

    await provider.provideLanguageModelChatResponse(
      model(),
      [],
      options(),
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    expect(requestBody().prompt_cache_key).toBeUndefined()
    expect(clientMocks.streamResponse.mock.calls[0]).toHaveLength(3)
  })

  it('offers hosted search by default without appending sources, and honors disabling it', async () => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockImplementation(async (_body: unknown, callbacks: StreamCallbacks) => {
      callbacks.onText('Current answer')
    })
    const report = vi.fn()
    const send = async () => provider.provideLanguageModelChatResponse(
      {
        ...model(),
        supportsWebSearch: true,
      },
      [
        userTextMessage('What changed?'),
      ],
      options(),
      { report },
      new CancellationTokenSource().token,
    )

    await send()

    expect(requestBody()).toMatchObject({
      tools: [
        { type: 'web_search' },
      ],
      tool_choice: 'auto',
    })
    expect(report).toHaveBeenCalledExactlyOnceWith(new LanguageModelTextPart('Current answer'))

    clientMocks.streamResponse.mockClear()
    report.mockClear()
    vscodeMock.settings.set('universalChatProvider.codex.webSearch', false)
    await send()

    expect(requestBody()).not.toHaveProperty('tools')
  })

  it.each([
    ['Claude', 'anthropic', 'claude'],
    ['Antigravity', 'google-antigravity-cli', 'antigravity'],
  ] as const)('controls hosted search for %s through its own setting', async (_name, proxyOwner, setting) => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockResolvedValue(undefined)
    const send = async () => provider.provideLanguageModelChatResponse(
      {
        ...model(),
        proxyOwner,
      },
      [
        userTextMessage('What changed?'),
      ],
      options(),
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    vscodeMock.settings.set('universalChatProvider.codex.webSearch', false)
    await send()
    expect(requestBody()).toMatchObject({
      tools: [
        { type: 'web_search' },
      ],
    })

    clientMocks.streamResponse.mockClear()
    vscodeMock.settings.set(`universalChatProvider.${setting}.webSearch`, false)
    await send()
    expect(requestBody()).not.toHaveProperty('tools')
  })

  it.each([
    ['unsupported model', false, 'model-a'],
    [
      'utility alias',
      true,
      utilityModelId('model-a', 'low'),
    ],
  ] as const)('does not offer hosted search for %s', async (_name, supportsWebSearch, modelId) => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockResolvedValue(undefined)

    await provider.provideLanguageModelChatResponse(
      {
        ...model(),
        id: modelId,
        supportsWebSearch,
        reasoningEffort: 'low',
      },
      [
        userTextMessage('hello'),
      ],
      options(),
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    expect(requestBody()).not.toHaveProperty('tools')
    expect(requestBody()).not.toHaveProperty('tool_choice')
  })

  it('keeps the tool list stable when Copilot adds tools mid-conversation', async () => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockResolvedValue(undefined)
    const send = async (messages: ReturnType<typeof userTextMessage>[], tools: string[]) => provider.provideLanguageModelChatResponse(
      model(),
      messages,
      {
        ...options(),
        tools: tools.map(name => ({ name, description: name })),
        modelOptions: { _conversationId: 'chat' },
      },
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    await send([
      userTextMessage('task'),
    ], ['tool_search'])
    await send([
      userTextMessage('task'),
      userTextMessage('more'),
    ], ['tool_search', 'semantic_search'])

    const second = clientMocks.streamResponse.mock.calls[1]?.[0] as ProxyRequestBody
    expect(second.tools).toEqual([
      expect.objectContaining({ name: 'tool_search' }),
    ])
    expect(second.input.at(-1)).toEqual({
      type: 'additional_tools',
      role: 'developer',
      tools: [
        expect.objectContaining({ name: 'semantic_search' }),
      ],
    })
  })

  it('sends the effort picked from the model-config dropdown and logs it', async () => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockImplementation(async (_body: unknown, callbacks: StreamCallbacks) => {
      callbacks.onUsage?.({ output_tokens: 1 })
    })

    await provider.provideLanguageModelChatResponse(
      {
        ...model(),
        reasoningLevels: ['low', 'high', 'xhigh'],
        reasoningEffort: 'low',
      },
      [
        userTextMessage('hello'),
      ],
      {
        ...options(),
        modelConfiguration: { reasoningEffort: 'xhigh' },
      } as ReturnType<typeof options>,
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    expect(clientMocks.streamResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        reasoning: { effort: 'xhigh', summary: 'concise' },
      }),
      expect.any(Object),
      expect.any(AbortSignal),
    )
    expect(vscodeMock.output.appendLine).toHaveBeenCalledWith(
      '[usage] model-a: effort=xhigh input=0 cached=n/a write=0 output=1 hit=n/a raw={"output_tokens":1}',
    )
  })

  it('reports missing Codex usage as unavailable without emitting a usage part', async () => {
    const provider = createProvider('secret')
    clientMocks.streamResponse.mockImplementation(async (_body: unknown, callbacks: StreamCallbacks) => {
      callbacks.onText('text')
      callbacks.onUsage?.(undefined)
    })
    const report = vi.fn()

    await provider.provideLanguageModelChatResponse(
      {
        ...model(),
        reasoningEffort: 'xhigh',
      },
      [
        userTextMessage('hello'),
      ],
      options(),
      { report },
      new CancellationTokenSource().token,
    )

    expect(report).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith(new LanguageModelTextPart('text'))
    expect(vscodeMock.output.appendLine).toHaveBeenCalledWith(
      '[usage] model-a: effort=xhigh input=n/a cached=n/a write=n/a output=n/a hit=n/a (unavailable)',
    )
  })

  it('publishes a hidden utility alias that pins effort and reports failures', async () => {
    const provider = createProvider('secret')
    vscodeMock.settings.set('chat.utilityModel', `universal-chat-provider/${utilityModelId('model-a', 'low')}`)
    clientMocks.discover.mockResolvedValueOnce({
      available: [
        {
          id: 'model-a',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 20,
        },
      ],
      metadata: [
        {
          slug: 'model-a',
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'medium' },
          ],
          default_reasoning_level: 'medium',
        },
      ],
    })
    clientMocks.streamResponse.mockResolvedValue(undefined)
    const models = await provider.provideLanguageModelChatInformation(
      { silent: true },
      new CancellationTokenSource().token,
    )
    const alias = models.find(model => model.id === utilityModelId('model-a', 'low'))!

    await provider.provideLanguageModelChatResponse(
      alias,
      [
        userTextMessage('hello'),
      ],
      {
        ...options(),
        modelConfiguration: { reasoningEffort: 'medium' },
      } as ReturnType<typeof options>,
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    expect(clientMocks.streamResponse.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        reasoning: { effort: 'low', summary: 'concise' },
      }),
    )
    expect(models.map(model => ({
      id: model.id,
      name: model.name,
      selectable: model.isUserSelectable,
      levels: model.reasoningLevels,
    }))).toEqual([
      {
        id: 'model-a',
        name: 'Model A',
        selectable: undefined,
        levels: ['low', 'medium'],
      },
      {
        id: 'model-a:utility-low',
        name: 'Model A (Selected Utility Model)',
        selectable: false,
        levels: ['low'],
      },
    ])

    const failure = new Error('provider unavailable')
    clientMocks.streamResponse.mockRejectedValueOnce(failure)
    await expect(provider.provideLanguageModelChatResponse(
      alias,
      [
        userTextMessage('hello'),
      ],
      options(),
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )).rejects.toBe(failure)
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      'Utility model request failed: provider unavailable',
    )
  })

  it('republishes models when a utility setting changes', async () => {
    const provider = createProvider('secret')
    const changed = vi.fn()
    provider.onDidChangeLanguageModelChatInformation(changed)
    const listener = workspace.onDidChangeConfiguration.mock.calls.at(-1)?.[0]

    listener?.({
      affectsConfiguration: section => section === 'chat.utilitySmallModel',
    })
    expect(changed).toHaveBeenCalledTimes(1)

    listener?.({
      affectsConfiguration: () => false,
    })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('routes a restored hidden Fast session to its original release, not the latest', async () => {
    const provider = createProvider('secret')
    const old = 'claude/claude-opus-5-5'
    const latest = 'claude/claude-opus-5-6'
    vscodeMock.settings.set('universalChatProvider.models.showLatestOnly', true)
    vi.mocked(fetchCatalog).mockResolvedValueOnce({
      router: new Map(),
      modelsDev: new Map([
        [
          old,
          { id: old, release_date: '2026-10-01', fastCostMultiplier: 2 },
        ],
        [
          latest,
          { id: latest, release_date: '2026-11-01' },
        ],
      ]),
    })
    clientMocks.discover.mockResolvedValueOnce({
      available: [old, latest].flatMap(id => singleModelDiscovery({ id, owned_by: 'anthropic' }).available),
      metadata: [],
    })
    clientMocks.streamResponse.mockResolvedValue(undefined)
    const token = new CancellationTokenSource().token
    const models = await provider.provideLanguageModelChatInformation({ silent: true }, token)
    const restored = models.find(model => model.id === `${old}:fast`)!
    expect(restored).toMatchObject({ isUserSelectable: false })
    expect((await provider.getModels(false)).map(model => model.id)).toEqual([latest])
    expect(await provider.getModels(false, 'all')).toContain(restored)
    expect(provider.fastModel(models.find(model => model.id === old)!)).toBeUndefined()

    await provider.provideLanguageModelChatResponse(restored, [
      userTextMessage('continue'),
    ], options(), {
      report: vi.fn(),
    }, token)
    expect(clientMocks.streamResponse.mock.calls[0]?.[0]).toMatchObject({ model: old, service_tier: 'priority' })
  })

  it('re-discovers models when the latest-only filter changes', async () => {
    createProvider('secret')
    clientMocks.discover.mockResolvedValueOnce(discovery())
    const listener = workspace.onDidChangeConfiguration.mock.calls.at(-1)?.[0]

    listener?.({
      affectsConfiguration: section => section === 'universalChatProvider.models.showLatestOnly',
    })

    await vi.waitFor(() => expect(clientMocks.discover).toHaveBeenCalledTimes(1))
  })

  it('hides Fast variants without removing standard models when Show Fast Mode is turned off', async () => {
    const provider = createProvider('secret')
    vi.mocked(fetchCatalog).mockResolvedValueOnce(fastCatalog).mockResolvedValueOnce(fastCatalog)
    clientMocks.discover.mockResolvedValue(discovery())
    const [standard] = await provider.getModels(false)
    expect(provider.fastModel(standard!)).toBeDefined()

    const setting = 'universalChatProvider.models.showFastMode'
    vscodeMock.settings.set(setting, false)
    const listener = workspace.onDidChangeConfiguration.mock.calls.at(-1)?.[0]
    listener?.({
      affectsConfiguration: section => section === setting,
    })

    await vi.waitFor(() => expect(provider.fastModel(standard!)).toBeUndefined())
    await expect(provider.getModels(false)).resolves.toEqual([standard])
  })

  it('stops publishing model changes once disposed', () => {
    const provider = createProvider()
    const changed = vi.fn()
    provider.onDidChangeLanguageModelChatInformation(changed)
    const listener = workspace.onDidChangeConfiguration.mock.calls.at(-1)?.[0]

    provider.dispose()
    listener?.({
      affectsConfiguration: section => section === 'chat.utilityModel',
    })

    expect(changed).not.toHaveBeenCalled()
  })

  it('offers onboarding once when no API key is stored', async () => {
    const provider = createProvider()

    await provider.initialize()
    await expect(provider.getModels(true)).resolves.toEqual([])

    expect(window.showInformationMessage).toHaveBeenCalledExactlyOnceWith(
      'CLIProxyAPI setup is incomplete. Configure a connection to load local models.',
      'Configure Connection',
    )
    expect(clientMocks.discover).not.toHaveBeenCalled()
  })

  it('offers credential recovery once when the proxy rejects the stored key', async () => {
    const provider = createProvider('stale')
    clientMocks.discover.mockRejectedValueOnce(new ProxyHttpError('invalid api key', 401))
    clientMocks.streamResponse.mockRejectedValueOnce(new ProxyHttpError('invalid api key', 401))

    await expect(provider.getModels(false)).resolves.toEqual([])
    await expect(provider.provideLanguageModelChatResponse(model(), [
      userTextMessage('hello'),
    ], options(), {
      report: vi.fn(),
    }, new CancellationTokenSource().token))
      .rejects
      .toMatchObject({ code: 'NoPermissions' })

    expect(window.showWarningMessage).toHaveBeenCalledExactlyOnceWith(
      'CLIProxyAPI rejected the stored API key. Enter a new API key or configure the connection.',
      'Enter API Key',
      'Configure',
    )
  })

  it('reconfigures the connection, then clears the key and asks to set it up again', async () => {
    const provider = createProvider('secret')
    const changed = vi.fn()
    provider.onDidChangeLanguageModelChatInformation(changed)
    window.showInputBox.mockResolvedValueOnce('http://proxy-2/')
    clientMocks.discover.mockResolvedValueOnce(discovery())

    await provider.configure()

    expect(vscodeMock.settings.get('universalChatProvider.baseUrl')).toBe('http://proxy-2')
    expect(clientMocks.discover).toHaveBeenCalledTimes(1)

    changed.mockClear()
    await provider.clearCredentials()

    expect(vscodeMock.secrets.has('universalChatProvider.apiKey')).toBe(false)
    expect(changed).toHaveBeenCalled()
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      'CLIProxyAPI setup is incomplete. Configure a connection to load local models.',
      'Configure Connection',
    )
    await expect(provider.forceRefresh()).resolves.toEqual([])
  })

  it('reports the last used model quota and finds its Fast variant', async () => {
    const provider = createProvider('secret')
    vi.mocked(fetchCatalog).mockResolvedValueOnce(fastCatalog)
    clientMocks.discover.mockResolvedValueOnce(discovery())
    clientMocks.streamResponse.mockResolvedValue(undefined)
    provider.setQuotas([
      {
        provider: 'codex',
        windows: [
          { label: '5h Quota', remainingPercent: 40 },
        ],
      },
    ])
    const [standard, fast] = await provider.getModels(false)

    expect(provider.currentModelQuota()).toBeUndefined()
    expect(provider.fastModel(standard!)).toBe(fast)
    expect(fast).toMatchObject({ id: 'model-a:fast', serviceTier: 'priority' })
    expect(provider.fastModel(fast!)).toBeUndefined()

    await provider.provideLanguageModelChatResponse(standard!, [
      userTextMessage('hello'),
    ], options(), {
      report: vi.fn(),
    }, new CancellationTokenSource().token)
    expect(provider.currentModelQuota()).toEqual({ name: standard!.name, remainingPercent: 40 })

    provider.setQuotas([])
    expect(provider.currentModelQuota()).toBeUndefined()
  })

  it('asks the user to sign in again when an upstream account expired', async () => {
    const provider = createProvider('secret')
    const onSignInRequired = vi.fn()
    provider.onSignInRequired = onSignInRequired
    clientMocks.streamResponse.mockRejectedValueOnce(new ProxyHttpError('OAuth access token has expired.', 401, undefined, 'upstream_authentication_required'))

    await expect(provider.provideLanguageModelChatResponse(model(), [
      userTextMessage('hello'),
    ], options(), {
      report: vi.fn(),
    }, new CancellationTokenSource().token))
      .rejects
      .toMatchObject({ code: 'NoPermissions' })

    expect(onSignInRequired).toHaveBeenCalledOnce()
    expect(window.showWarningMessage).not.toHaveBeenCalled()
  })

  it('refreshes models on startup when credentials are stored', async () => {
    const provider = createProvider('secret')
    clientMocks.discover.mockResolvedValueOnce(discovery())

    await provider.initialize()

    expect(clientMocks.discover).toHaveBeenCalledTimes(1)
  })

  it('opens sign-in on an interactive resolve, then resolves models', async () => {
    const onSignIn = vi.fn(async () => {})
    const provider = createProvider('secret', onSignIn)
    clientMocks.discover.mockResolvedValueOnce(discovery())

    const models = await provider.provideLanguageModelChatInformation(
      { silent: false },
      new CancellationTokenSource().token,
    )

    expect(onSignIn).toHaveBeenCalledTimes(1)
    expect(models).toHaveLength(1)
  })

  it('does not prompt sign-in for a silent resolve', async () => {
    const onSignIn = vi.fn(async () => {})
    const provider = createProvider('secret', onSignIn)
    clientMocks.discover.mockResolvedValueOnce({ available: [], metadata: [] })

    await provider.provideLanguageModelChatInformation(
      { silent: true },
      new CancellationTokenSource().token,
    )

    expect(onSignIn).not.toHaveBeenCalled()
  })

  it('counts tokens locally without querying the proxy', async () => {
    const provider = createProvider('secret')

    await expect(provider.provideTokenCount(
      model(),
      'hello',
      new CancellationTokenSource().token,
    )).resolves.toBe(estimateTokens('hello'))
    expect(clientMocks.streamResponse).not.toHaveBeenCalled()
  })

  it('keeps a pending row for an account whose quota has not loaded yet', () => {
    const provider = createProvider()
    provider.setQuotas([
      { provider: 'claude', windows: [] },
    ])

    expect(provider.quotaSections()).toEqual([
      {
        title: 'Claude',
        entries: [
          { name: 'Quota', remainingPercent: undefined },
        ],
      },
    ])
  })

  it('threads resetsAt through quotaSections for account-window providers', () => {
    const provider = createProvider()
    provider.setQuotas([
      {
        provider: 'grok',
        windows: [
          { label: 'Credits', remainingPercent: 75 },
        ],
      },
    ])
    expect(provider.quotaSections()).toEqual([
      {
        title: 'Grok',
        entries: [
          { name: 'Credits', remainingPercent: 75 },
        ],
      },
    ])

    provider.setQuotas([
      {
        provider: 'grok',
        windows: [
          { label: 'Credits', remainingPercent: 60, resetsAt: 1_800_000_000_000 },
        ],
      },
      {
        provider: 'claude',
        windows: [
          { key: 'five_hour', label: '5h Quota', remainingPercent: 80 },
        ],
      },
    ])

    expect(provider.quotaSections()).toEqual([
      {
        title: 'Claude',
        entries: [
          { name: '5h Quota', remainingPercent: 80 },
        ],
      },
      {
        title: 'Grok',
        entries: [
          { name: 'Credits', remainingPercent: 60, resetsAt: 1_800_000_000_000 },
        ],
      },
    ])
  })

  it('threads the remaining Claude extra-usage balance through quotaSections', () => {
    const provider = createProvider()
    provider.setQuotas([
      {
        provider: 'claude',
        windows: [
          {
            key: 'extra_usage',
            label: 'Extra Usage',
            remainingPercent: 75,
            balance: { amount: 15, currency: 'EUR', suffix: 'left' },
          },
        ],
      },
    ])

    expect(provider.quotaSections()).toEqual([
      {
        title: 'Claude',
        entries: [
          {
            name: 'Extra Usage',
            remainingPercent: 75,
            balance: { amount: 15, currency: 'EUR', suffix: 'left' },
          },
        ],
      },
    ])
  })

  it('shows windows for every account when a provider has more than one', () => {
    const provider = createProvider()
    provider.setQuotas([
      {
        provider: 'codex',
        account: { authIndex: '0', label: 'a@example.com' },
        windows: [
          { label: '5h Quota', remainingPercent: 90 },
          { label: '7d Quota', remainingPercent: 50 },
        ],
      },
      {
        provider: 'codex',
        account: { authIndex: '1', label: 'b@example.com' },
        windows: [
          { label: '5h Quota', remainingPercent: 30 },
          { label: '7d Quota', remainingPercent: 10 },
        ],
      },
    ])

    expect(provider.quotaSections()).toEqual([
      {
        title: 'Codex (a@example.com)',
        entries: [
          { name: '5h Quota', remainingPercent: 90 },
          { name: '7d Quota', remainingPercent: 50 },
        ],
      },
      {
        title: 'Codex (b@example.com)',
        entries: [
          { name: '5h Quota', remainingPercent: 30 },
          { name: '7d Quota', remainingPercent: 10 },
        ],
      },
    ])
  })

  it('omits the account label when a provider has a single account', () => {
    const provider = createProvider()
    provider.setQuotas([
      {
        provider: 'codex',
        account: { authIndex: '0', label: 'a@example.com' },
        windows: [
          { label: '5h Quota', remainingPercent: 90 },
        ],
      },
    ])

    expect(provider.quotaSections()).toEqual([
      {
        title: 'Codex',
        entries: [
          { name: '5h Quota', remainingPercent: 90 },
        ],
      },
    ])
  })
})

describe('conversation compaction', () => {
  it('logs the real utility model error when compaction fails', async () => {
    const provider = createProvider('secret')
    const message = 'Thinking level MINIMAL is not supported for this model. Please retry with other thinking level.'
    const failure = new Error(message)
    clientMocks.streamResponse.mockRejectedValueOnce(failure)

    await expect(provider.provideLanguageModelChatResponse(
      {
        ...model(),
        reasoningLevels: ['minimal', 'high'],
        reasoningEffort: 'high',
      },
      compactionMessages(),
      options(),
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )).rejects.toBe(failure)

    expect(vscodeMock.output.appendLine).toHaveBeenCalledWith(
      `[request] failed model=model-a effort=minimal error=${message}`,
    )
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      `Utility model request failed: ${message}`,
    )
  })

  it('runs compaction on the utility model at the lowest effort without tools', async () => {
    const provider = createProvider('secret')
    clientMocks.discover.mockResolvedValue({
      available: [
        {
          id: 'model-a',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 20,
        },
        {
          id: 'cheap',
          owned_by: 'openai',
          context_length: 200_000,
          max_completion_tokens: 20,
        },
      ],
      metadata: [
        {
          slug: 'cheap',
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'high' },
          ],
          default_reasoning_level: 'high',
        },
      ],
    })
    await provider.getModels(false)
    vscodeMock.settings.set('chat.utilityModel', 'universal-chat-provider/cheap')
    clientMocks.streamResponse.mockImplementation(async (_body: unknown, callbacks: StreamCallbacks) => {
      callbacks.onUsage?.({ output_tokens: 1 })
    })

    const expandableModel = createProviderModel({
      maxInputTokens: 500_000,
      reasoningLevels: ['low', 'high'],
      reasoningEffort: 'high',
      configurationSchema: {
        properties: {
          contextSize: {
            type: 'number',
            enum: [100_000, 500_000],
            enumItemLabels: ['100K', '500K'],
            default: 100_000,
            description: 'Context Size',
            group: 'tokens',
          },
        },
      },
    })

    await provider.provideLanguageModelChatResponse(
      expandableModel,
      compactionMessages(),
      {
        ...options(),
        tools: [
          { name: 'lookup', description: 'Look up' },
        ],
      },
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    expect(clientMocks.streamResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'cheap',
        reasoning: { effort: 'low', summary: 'concise' },
      }),
      expect.any(Object),
      expect.any(AbortSignal),
    )
    expect(requestBody()).not.toHaveProperty('tools')
    expect(requestBody()).not.toHaveProperty('tool_choice')

    clientMocks.streamResponse.mockClear()
    await provider.provideLanguageModelChatResponse(
      expandableModel,
      compactionMessages(),
      {
        ...options(),
        modelConfiguration: { contextSize: 500_000 },
      } as ReturnType<typeof options>,
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    expect(requestBody().model).toBe('cheap')

    clientMocks.streamResponse.mockClear()
    await provider.provideLanguageModelChatResponse(
      expandableModel,
      [
        userTextMessage('word '.repeat(250_000)),
        ...compactionMessages(),
      ],
      {
        ...options(),
        modelConfiguration: { contextSize: 500_000 },
      } as ReturnType<typeof options>,
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    expect(clientMocks.streamResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'model-a',
        reasoning: { effort: 'low', summary: 'concise' },
      }),
      expect.any(Object),
      expect.any(AbortSignal),
    )
  })

  it.each(['', 'universal-chat-provider/not-discovered'])('keeps the current model at the lowest effort when the utility model is "%s"', async (utilityModel) => {
    const provider = createProvider('secret')
    vscodeMock.settings.set('chat.utilityModel', utilityModel)
    clientMocks.streamResponse.mockImplementation(async (_body: unknown, callbacks: StreamCallbacks) => {
      callbacks.onUsage?.({ output_tokens: 1 })
    })

    await provider.provideLanguageModelChatResponse(
      {
        ...model(),
        reasoningLevels: ['low', 'high'],
        reasoningEffort: 'high',
      },
      compactionMessages(),
      {
        ...options(),
        tools: [
          { name: 'lookup', description: 'Look up' },
        ],
      },
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    expect(clientMocks.streamResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'model-a',
        reasoning: { effort: 'low', summary: 'concise' },
      }),
      expect.any(Object),
      expect.any(AbortSignal),
    )
    expect(requestBody()).not.toHaveProperty('tools')
  })

  it('leaves ordinary requests on the selected model with tools intact', async () => {
    const provider = createProvider('secret')
    vscodeMock.settings.set('chat.utilityModel', 'universal-chat-provider/cheap')
    clientMocks.streamResponse.mockImplementation(async (_body: unknown, callbacks: StreamCallbacks) => {
      callbacks.onUsage?.({ output_tokens: 1 })
    })

    await provider.provideLanguageModelChatResponse(
      {
        ...model(),
        reasoningLevels: ['low', 'high'],
        reasoningEffort: 'high',
      },
      [
        userTextMessage('hello'),
      ],
      {
        ...options(),
        tools: [
          { name: 'lookup', description: 'Look up' },
        ],
      },
      {
        report: vi.fn(),
      },
      new CancellationTokenSource().token,
    )

    expect(clientMocks.streamResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'model-a',
        reasoning: { effort: 'high', summary: 'concise' },
      }),
      expect.any(Object),
      expect.any(AbortSignal),
    )
    expect(requestBody()).toHaveProperty('tools')
  })
})

function requestBody(): ProxyRequestBody {
  return clientMocks.streamResponse.mock.calls[0]?.[0] as ProxyRequestBody
}

function compactionMessages() {
  return [
    {
      role: 3 as LanguageModelChatMessageRole,
      content: [
        new LanguageModelTextPart('Your task is to create a comprehensive, detailed summary of the entire conversation'),
      ],
      name: undefined,
    },
    userTextMessage('Summarize the conversation history so far, paying special attention to the most recent agent commands and tool results.'),
  ]
}

function createProvider(apiKey?: string, onSignIn?: () => Promise<void>): UniversalChatProvider {
  if (apiKey !== undefined)
    vscodeMock.secrets.set('universalChatProvider.apiKey', apiKey)
  return new UniversalChatProvider(
    createExtensionContext({ globalState: vscodeMock.settings }),
    vscodeMock.output as unknown as OutputChannel,
    {
      ensureReady: async () => {},
      baseUrl: () => 'http://127.0.0.1:8317',
    },
    onSignIn,
  )
}

function model() {
  return createProviderModel()
}

function options() {
  return {
    toolMode: LanguageModelChatToolMode.Auto,
  }
}

function discovery() {
  return singleModelDiscovery({ owned_by: 'openai' })
}
