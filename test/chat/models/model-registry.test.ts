import { ModelRegistry } from '@src/chat/models/model-registry'
import { ProxyHttpError } from '@src/cliproxy/api/errors'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { singleModelDiscovery } from '../../support/chat'
import { resetVSCodeMock, vscodeMock, window } from '../../support/vscode'

const clientMocks = vi.hoisted(() => ({
  discover: vi.fn(),
}))

const catalogMocks = vi.hoisted(() => ({
  fetchCatalog: vi.fn(),
}))

vi.mock('../../../src/cliproxy/api/proxy-client', () => ({
  CLIProxyClient: class {
    discover = clientMocks.discover
  },
}))

vi.mock('../../../src/chat/models/catalog', () => ({
  fetchCatalog: catalogMocks.fetchCatalog,
}))

beforeEach(() => {
  resetVSCodeMock()
  clientMocks.discover.mockReset()
  catalogMocks.fetchCatalog.mockReset().mockResolvedValue({
    router: new Map(),
    modelsDev: new Map(),
  })
})

describe('model registry', () => {
  it('deduplicates refreshes, caches models, and fires only when data changes', async () => {
    const registry = createRegistry('secret')
    let resolveDiscovery!: (value: ReturnType<typeof discovery>) => void
    clientMocks.discover.mockReturnValueOnce(new Promise(resolve => resolveDiscovery = resolve))
    const changes = vi.fn()
    registry.onDidChange(changes)

    const first = registry.refresh(true)
    const second = registry.refresh(false)
    await vi.waitFor(() => expect(clientMocks.discover).toHaveBeenCalledTimes(1))
    resolveDiscovery(discovery())

    await expect(first).resolves.toHaveLength(1)
    await expect(second).resolves.toHaveLength(1)
    expect(changes).toHaveBeenCalledTimes(1)

    await registry.refresh(false)
    expect(clientMocks.discover).toHaveBeenCalledTimes(1)

    clientMocks.discover.mockResolvedValueOnce(discovery())
    await registry.forceRefresh(false)
    expect(changes).toHaveBeenCalledTimes(1)
  })

  it('keeps image endpoints out of chat and refreshes them even when chat models stay the same', async () => {
    const registry = createRegistry('secret')
    const first = discovery()
    const withImages = {
      ...first,
      available: [
        ...first.available,
        { id: 'codex/gpt-image-2.6', owned_by: 'openai' },
        { id: 'codex/gpt-image-2.6', owned_by: 'openai' },
        { id: 'grok/grok-imagine-image', owned_by: 'xai' },
        { id: 'grok/grok-imagine-video', owned_by: 'xai' },
        { id: 'external/paint', type: 'openai-image' },
      ],
    }
    clientMocks.discover.mockResolvedValueOnce(withImages)
    await expect(registry.refresh(true)).resolves.toHaveLength(1)
    expect(registry.imageModels.get('codex/gpt-image-2.6')).toBe('codex/gpt-image-2.6')
    clientMocks.discover.mockResolvedValueOnce({
      ...withImages,
      metadata: [
        ...first.metadata,
        { slug: 'codex/gpt-image-2.6', display_name: 'GPT Image 2.6' },
      ],
    })
    await registry.forceRefresh()
    expect([...registry.imageModels]).toEqual([
      ['codex/gpt-image-2.6', 'GPT Image 2.6'],
      ['external/paint', 'external/paint'],
      ['grok/grok-imagine-image', 'grok/grok-imagine-image'],
    ])
    const changed = vi.fn()
    registry.onDidChange(changed)
    clientMocks.discover.mockResolvedValueOnce(first)
    await registry.forceRefresh()
    expect(registry.imageModels.size).toBe(0)
    expect(changed).toHaveBeenCalledOnce()
  })

  it('asks the proxy for models without waiting for the catalog download', async () => {
    const registry = createRegistry('secret')
    const catalog = Promise.withResolvers()
    catalogMocks.fetchCatalog.mockReturnValueOnce(catalog.promise)
    clientMocks.discover.mockResolvedValueOnce(discovery())

    const refresh = registry.refresh(false)
    await vi.waitFor(() => expect(clientMocks.discover).toHaveBeenCalledTimes(1))
    catalog.resolve({
      router: new Map(),
      modelsDev: new Map(),
    })

    await expect(refresh).resolves.toHaveLength(1)
  })

  it('runs one follow-up when forced refreshes arrive during discovery', async () => {
    const registry = createRegistry('secret')
    const firstDiscovery = deferredDiscovery()
    const secondDiscovery = deferredDiscovery()
    clientMocks.discover
      .mockReturnValueOnce(firstDiscovery.promise)
      .mockReturnValueOnce(secondDiscovery.promise)

    const first = registry.forceRefresh(false)
    await vi.waitFor(() => expect(clientMocks.discover).toHaveBeenCalledTimes(1))
    const second = registry.forceRefresh(false)
    const third = registry.forceRefresh(false)

    firstDiscovery.resolve(discovery())
    await vi.waitFor(() => expect(clientMocks.discover).toHaveBeenCalledTimes(2))
    secondDiscovery.resolve(discovery())

    await expect(Promise.all([first, second, third])).resolves.toEqual([
      expect.any(Array),
      expect.any(Array),
      expect.any(Array),
    ])
    expect(clientMocks.discover).toHaveBeenCalledTimes(2)
  })

  it('does not let an active passive refresh absorb a forced invalidation', async () => {
    const registry = createRegistry('secret')
    const firstDiscovery = deferredDiscovery()
    clientMocks.discover
      .mockReturnValueOnce(firstDiscovery.promise)
      .mockResolvedValueOnce(discovery())

    const passive = registry.refresh(false)
    await vi.waitFor(() => expect(clientMocks.discover).toHaveBeenCalledTimes(1))
    const forced = registry.forceRefresh(false)
    firstDiscovery.resolve(discovery())

    await expect(passive).resolves.toHaveLength(1)
    await expect(forced).resolves.toHaveLength(1)
    expect(clientMocks.discover).toHaveBeenCalledTimes(2)
  })

  it('retries discovery until expected proxy models are visible', async () => {
    const registry = createRegistry('secret')
    clientMocks.discover
      .mockResolvedValueOnce(discovery())
      .mockResolvedValueOnce(singleModelDiscovery({
        id: 'codegate/gpt-5.6-sol',
        owned_by: 'openai',
      }))

    const models = await registry.forceRefresh(false, {
      added: ['codegate/gpt-5.6-sol'],
      removed: [],
    })

    expect(models.map(model => model.proxyModelId)).toContain('codegate/gpt-5.6-sol')
    expect(clientMocks.discover).toHaveBeenCalledTimes(2)
  })

  it('updates the picker when the proxy stops returning a removed model', async () => {
    const registry = createRegistry('secret')
    const previous = discovery()
    clientMocks.discover.mockResolvedValueOnce(previous).mockResolvedValueOnce(previous).mockResolvedValueOnce({ available: [], metadata: [] })
    await registry.refresh(false)
    const changed = vi.fn()
    registry.onDidChange(changed)

    await registry.forceRefresh(false, {
      added: [],
      removed: [previous.available[0]!.id],
    })

    expect(registry.snapshot()).toEqual([])
    expect(changed).toHaveBeenCalledTimes(1)
    expect(clientMocks.discover).toHaveBeenCalledTimes(3)
  })

  it('does not retry a new model that is present but hidden from the picker', async () => {
    const registry = createRegistry('secret')
    const result = discovery()
    const id = result.available[0]!.id
    clientMocks.discover.mockResolvedValueOnce({
      ...result,
      metadata: [
        { slug: id, visibility: 'hide' },
      ],
    })

    await expect(registry.forceRefresh(false, {
      added: [id],
      removed: [],
    })).resolves.toEqual([])
    expect(clientMocks.discover).toHaveBeenCalledTimes(1)
  })

  it('logs collisions only when they enter the current collision set', async () => {
    const registry = createRegistry('secret')
    const message = 'Model display collision for Codex "Model": model-a, model-b; showing full IDs.'

    clientMocks.discover.mockResolvedValue(collidingDiscovery())
    await registry.forceRefresh(false)
    expect(outputMessages(message)).toHaveLength(1)

    await registry.forceRefresh(false)
    expect(outputMessages(message)).toHaveLength(1)

    registry.reset()
    await registry.forceRefresh(false)
    expect(outputMessages(message)).toHaveLength(2)

    clientMocks.discover.mockResolvedValueOnce(discovery())
    await registry.forceRefresh(false)
    expect(outputMessages(message)).toHaveLength(2)

    await registry.forceRefresh(false)
    expect(outputMessages(message)).toHaveLength(3)
  })

  it('logs skipped models as one line per reason, only once', async () => {
    const registry = createRegistry('secret')
    const message = 'Skipped 2 models (model is hidden upstream): codex-auto-review, codex-internal.'

    clientMocks.discover.mockResolvedValue({
      available: ['codex-internal', 'codex-auto-review']
        .map(id => ({
          id,
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 20,
        })),
      metadata: ['codex-internal', 'codex-auto-review']
        .map(slug => ({ slug, visibility: 'hide', supported_in_api: true })),
    })
    await registry.forceRefresh(false)
    await registry.forceRefresh(false)
    registry.reset()
    await registry.forceRefresh(false)

    expect(outputMessages(message)).toHaveLength(1)
  })

  it('hides superseded releases when models.showLatestOnly is enabled', async () => {
    vscodeMock.settings.set('universalChatProvider.models.showLatestOnly', true)
    catalogMocks.fetchCatalog.mockResolvedValue({
      router: new Map(),
      modelsDev: new Map([
        [
          'gpt-5.6-sol',
          { id: 'gpt-5.6-sol', release_date: '2026-07-09' },
        ],
        [
          'gpt-6.1-sol',
          { id: 'gpt-6.1-sol', release_date: '2026-10-01' },
        ],
      ]),
    })
    clientMocks.discover.mockResolvedValueOnce({
      available: ['gpt-5.6-sol', 'gpt-6.1-sol']
        .map(id => ({
          id,
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 20,
        })),
      metadata: [],
    })

    const models = await createRegistry('secret').forceRefresh(false)

    expect(models.map(model => model.id)).toEqual(['gpt-6.1-sol'])
  })

  it('retains cached models on discovery failure and reports interactive errors', async () => {
    const registry = createRegistry('secret')
    clientMocks.discover.mockResolvedValueOnce(discovery())
    await registry.forceRefresh(false)
    clientMocks.discover.mockRejectedValueOnce(new Error('offline'))

    await expect(registry.forceRefresh(true)).resolves.toHaveLength(1)
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      'CLIProxyAPI model discovery failed: offline',
    )
    expect(vscodeMock.output.appendLine).toHaveBeenCalledWith('Model discovery failed: offline')
  })

  it('handles rejected credentials without a generic error prompt', async () => {
    const rejected = vi.fn()
    const registry = createRegistry('secret', { onCredentialsRejected: rejected })
    clientMocks.discover.mockRejectedValueOnce(new ProxyHttpError('bad key', 401))

    await expect(registry.forceRefresh(true)).resolves.toEqual([])
    expect(rejected).toHaveBeenCalledTimes(1)
    expect(window.showErrorMessage).not.toHaveBeenCalled()
  })

  it('reports regional restrictions without starting credential recovery', async () => {
    const rejected = vi.fn()
    const registry = createRegistry('secret', { onCredentialsRejected: rejected })
    const message = 'The model grok-4.5 is not available in your region.'
    clientMocks.discover.mockRejectedValueOnce(new ProxyHttpError(message, 403))

    await expect(registry.forceRefresh(true)).resolves.toEqual([])
    expect(rejected).not.toHaveBeenCalled()
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      `CLIProxyAPI model discovery failed: ${message}`,
    )
  })
})

function createRegistry(
  apiKey?: string,
  hooks: Partial<ConstructorParameters<typeof ModelRegistry>[3]> = {},
  connection: Partial<ConstructorParameters<typeof ModelRegistry>[0]> = {},
): ModelRegistry {
  return new ModelRegistry(
    {
      ensureReady: vi.fn(async () => {}),
      baseUrl: () => 'http://proxy',
      ...connection,
    },
    {
      get: vi.fn(async () => apiKey),
    } as never,
    vscodeMock.output as never,
    {
      acquireApiKey: vi.fn(async () => apiKey),
      onCredentialsRejected: vi.fn(),
      onCredentialsAccepted: vi.fn(),
      ...hooks,
    },
  )
}

function discovery() {
  return singleModelDiscovery({ owned_by: 'openai' })
}

function collidingDiscovery() {
  return {
    available: [
      {
        id: 'model-a',
        owned_by: 'openai',
        context_length: 128_000,
        max_completion_tokens: 20,
      },
      {
        id: 'model-b',
        owned_by: 'openai',
        context_length: 128_000,
        max_completion_tokens: 20,
      },
    ],
    metadata: [
      {
        slug: 'model-a',
        display_name: 'Model (Low)',
        supported_reasoning_levels: [
          { effort: 'low' },
          { effort: 'high' },
        ],
      },
      {
        slug: 'model-b',
        display_name: 'Model (High)',
        supported_reasoning_levels: [
          { effort: 'low' },
          { effort: 'high' },
        ],
      },
    ],
  }
}

function deferredDiscovery() {
  let resolve!: (value: ReturnType<typeof discovery>) => void
  const promise = new Promise<ReturnType<typeof discovery>>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function outputMessages(message: string): unknown[][] {
  return vscodeMock.output.appendLine.mock.calls.filter(call => call[0] === message)
}
