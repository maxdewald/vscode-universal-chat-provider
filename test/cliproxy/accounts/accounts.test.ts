import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { AccountsService } from '@src/cliproxy/accounts/accounts'
import { ManagementClient } from '@src/cliproxy/api/management-client'
import getPort from 'get-port'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env, resetVSCodeMock, window } from '../../support/vscode'

describe('accounts login completion', () => {
  beforeEach(() => {
    resetVSCodeMock()
    vi.useFakeTimers()
    window.showQuickPick.mockResolvedValue({
      label: 'OpenAI Codex',
      detail: 'ChatGPT / Codex account',
      account: 'oauth',
      provider: { label: 'OpenAI Codex', detail: 'ChatGPT / Codex account', provider: 'codex' },
    })
    vi.spyOn(ManagementClient.prototype, 'requestAuthUrl').mockResolvedValue({ url: 'https://example.com/auth', state: 'oauth-state' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    {
      name: 'a same-email auth overwrite',
      label: 'OpenAI Codex',
      endpoint: 'codex',
      before: [
        {
          name: 'codex-user.json',
          provider: 'codex',
          email: 'same@example.com',
          expires_at: '2026-01-01T00:00:00Z',
        },
      ],
      after: [
        {
          name: 'codex-user.json',
          provider: 'codex',
          email: 'same@example.com',
          expires_at: '2026-07-20T00:00:00Z',
        },
      ],
    },
    {
      name: 'a new auth file',
      label: 'OpenAI Codex',
      endpoint: 'codex',
      before: [],
      after: [
        { name: 'codex-new.json', provider: 'codex' },
      ],
    },
    {
      name: 'a new Devin auth file',
      label: 'Devin',
      endpoint: 'devin',
      before: [],
      after: [
        { name: 'devin-user.json', provider: 'devin' },
      ],
    },
    {
      name: 'a new Meta auth file',
      label: 'Meta Muse',
      endpoint: 'meta',
      before: [],
      after: [
        { name: 'meta-user.json', provider: 'meta' },
      ],
    },
  ])('completes login after $name appears', async ({ before, after, label, endpoint }) => {
    window.showQuickPick.mockImplementationOnce(async items => (items as Array<{ label: string }>).find(item => item.label === label))
    const requestAuthUrl = vi.spyOn(ManagementClient.prototype, 'requestAuthUrl')
    const list = vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw')
      .mockResolvedValueOnce(before)
      .mockResolvedValue(after)
    vi.spyOn(ManagementClient.prototype, 'getAuthStatus').mockResolvedValue({ status: 'ok' })
    vi.spyOn(ManagementClient.prototype, 'listAuthFileModels').mockResolvedValue(['gpt-5.5'])
    const onAccountsChanged = vi.fn()
    const service = new AccountsService({
      resolveManagement: async () => ({ baseUrl: 'http://127.0.0.1:8317', key: 'k' }),
      currentManagement: () => undefined,
      onAccountsChanged,
      onEndpointModelsChanged: vi.fn(),
    })

    const done = service.login()
    await vi.advanceTimersByTimeAsync(1_500)
    await done

    expect(list).toHaveBeenCalled()
    expect(requestAuthUrl).toHaveBeenCalledWith(endpoint, false, undefined)
    expect(env.openExternal.mock.calls[0]?.[0].toString()).toBe('https://example.com/auth')
    expect(window.showInformationMessage).toHaveBeenCalledWith(`${label} account connected.`)
    expect(onAccountsChanged).toHaveBeenCalledTimes(1)
    expect(window.showWarningMessage).not.toHaveBeenCalled()
  })

  it('delegates the connected toast to beginAccountConnection when provided', async () => {
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw')
      .mockResolvedValueOnce([])
      .mockResolvedValue([
        { name: 'codex-new.json', provider: 'codex' },
      ])
    vi.spyOn(ManagementClient.prototype, 'getAuthStatus').mockResolvedValue({ status: 'ok' })
    vi.spyOn(ManagementClient.prototype, 'listAuthFileModels').mockResolvedValue(['gpt-5.5'])
    const notify = vi.fn(async () => {})
    const beginAccountConnection = vi.fn(async () => notify)
    const { service } = serviceWith({ beginAccountConnection })

    const done = service.login()
    await vi.advanceTimersByTimeAsync(1_500)
    await done

    expect(beginAccountConnection).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith('OpenAI Codex account connected.')
    expect(window.showInformationMessage).not.toHaveBeenCalled()
  })

  it('displays the device code while waiting for authorization', async () => {
    vi.spyOn(ManagementClient.prototype, 'requestAuthUrl').mockResolvedValue({ url: 'https://example.com/auth', state: 'meta-state', userCode: 'ABCD-EFGH' })
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'getAuthStatus').mockResolvedValue({ status: 'error', error: 'expired' })
    const report = vi.fn()
    window.withProgress.mockImplementationOnce(async (_options, task) => task({ report }, { isCancellationRequested: false }))
    const { service } = serviceWith()

    const done = service.login()
    await vi.advanceTimersByTimeAsync(1_500)
    await done

    expect(report).toHaveBeenCalledWith({ message: 'Enter code ABCD-EFGH in your browser.' })
  })

  it('relays the OAuth callback through a forwarded port in remote sessions', async () => {
    vi.useRealTimers()
    env.remoteName = 'ssh-remote'
    const port = await getPort()
    const requestAuthUrl = vi.spyOn(ManagementClient.prototype, 'requestAuthUrl').mockResolvedValue({
      url: `https://example.com/auth?redirect_uri=${encodeURIComponent(`http://localhost:${port}/callback`)}`,
      state: 'oauth-state',
    })
    const submit = vi.spyOn(ManagementClient.prototype, 'submitAuthCallback').mockRejectedValueOnce(new Error('state expired')).mockResolvedValue()
    const relayed = Promise.withResolvers<void>()
    const browser: Array<[number, string]> = []
    env.openExternal.mockImplementation(async () => {
      for (const target of ['/other', '/callback?code=c&state=oauth-state', '/callback?code=c&state=oauth-state']) {
        const response = await fetch(`http://127.0.0.1:${port}${target}`)
        browser.push([response.status, await response.text()])
      }
      vi.useFakeTimers()
      relayed.resolve()
      return true
    })
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'getAuthStatus').mockResolvedValue({ status: 'error', error: 'expired' })
    const { service } = serviceWith()

    const done = service.login()
    await relayed.promise
    await vi.advanceTimersByTimeAsync(1_500)
    await done
    vi.useRealTimers()

    expect(requestAuthUrl).toHaveBeenCalledWith('codex', true, undefined)
    expect(env.asExternalUri.mock.calls[0]?.[0].toString()).toBe(`http://localhost:${port}/`)
    expect(browser).toEqual([
      [404, ''],
      [502, 'Sign-in failed: state expired'],
      [200, 'Sign-in received. You can close this tab.'],
    ])
    expect(submit).toHaveBeenCalledWith(`http://localhost:${port}/callback?code=c&state=oauth-state`)
    await expect(fetch(`http://127.0.0.1:${port}/callback`)).rejects.toThrow()
  })

  it('forwards the callback port without relaying when CLIProxyAPI already listens on it', async () => {
    vi.useRealTimers()
    env.remoteName = 'ssh-remote'
    const occupied = createServer().listen(0, '127.0.0.1')
    await once(occupied, 'listening')
    const { port } = occupied.address() as AddressInfo
    vi.spyOn(ManagementClient.prototype, 'requestAuthUrl').mockResolvedValue({
      url: `https://example.com/auth?redirect_uri=${encodeURIComponent(`http://localhost:${port}/callback`)}`,
      state: 'oauth-state',
    })
    env.openExternal.mockResolvedValue(false)
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([])
    const { service } = serviceWith()

    await service.login()
    occupied.close()

    expect(env.asExternalUri.mock.calls[0]?.[0].toString()).toBe(`http://localhost:${port}/`)
    expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringMatching(/^Open this URL to finish signing in/))
  })

  it('submits a pasted redirect URL for the current login only', async () => {
    window.showInputBox.mockResolvedValueOnce('http://localhost:1455/auth/callback?code=c&state=oauth-state')
    const submit = vi.spyOn(ManagementClient.prototype, 'submitAuthCallback').mockResolvedValue()
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'getAuthStatus').mockResolvedValue({ status: 'error', error: 'expired' })
    const { service } = serviceWith()

    const done = service.login()
    await vi.advanceTimersByTimeAsync(1_500)
    await done

    const validate = window.showInputBox.mock.calls[0]?.[0]?.validateInput
    expect(validate?.('http://localhost:1455/auth/callback?state=other')).toBeTypeOf('string')
    expect(submit).toHaveBeenCalledWith('http://localhost:1455/auth/callback?code=c&state=oauth-state')
  })

  it('reports server-declared login errors without refreshing models', async () => {
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'getAuthStatus').mockResolvedValue({ status: 'error', error: 'access denied' })
    const { service, onAccountsChanged } = serviceWith()

    const done = service.login()
    await vi.advanceTimersByTimeAsync(1_500)
    await done

    expect(window.showErrorMessage).toHaveBeenCalledWith('OpenAI Codex sign-in failed: access denied')
    expect(onAccountsChanged).not.toHaveBeenCalled()
  })

  it('waits for the new account to serve models before reporting success', async () => {
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValue([
        { auth_index: 'codex-0', type: 'codex' },
      ])
    vi.spyOn(ManagementClient.prototype, 'getAuthStatus').mockRejectedValueOnce(new Error('busy')).mockResolvedValue({ status: 'ok' })
    const models = vi.spyOn(ManagementClient.prototype, 'listAuthFileModels').mockResolvedValueOnce([]).mockResolvedValue(['gpt-5.5'])
    const { service } = serviceWith()

    const done = service.login()
    await vi.advanceTimersByTimeAsync(7_500)
    await done

    expect(models.mock.calls).toEqual([
      ['codex-0'],
      ['codex-0'],
    ])
    expect(window.showInformationMessage).toHaveBeenCalledWith('OpenAI Codex account connected.')
  })

  it('cancels the server login session when the user cancels waiting', async () => {
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([])
    const cancel = vi.spyOn(ManagementClient.prototype, 'cancelAuthSession').mockResolvedValue()
    window.withProgress.mockImplementationOnce(async (_options, task) => task({
      report: vi.fn(),
    }, { isCancellationRequested: true }))
    const { service, onAccountsChanged } = serviceWith()

    await service.login()

    expect(cancel).toHaveBeenCalledWith('oauth-state')
    expect(window.showWarningMessage).toHaveBeenCalledWith('OpenAI Codex sign-in did not complete. Check Show Logs and try again.')
    expect(onAccountsChanged).not.toHaveBeenCalled()
  })

  it('shows the sign-in URL when no browser opens', async () => {
    env.remoteName = 'ssh-remote'
    env.openExternal.mockResolvedValue(false)
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([])
    const { service } = serviceWith()

    await service.login()

    expect(env.asExternalUri).not.toHaveBeenCalled()
    expect(window.showWarningMessage).toHaveBeenCalledWith('Open this URL to finish signing in: https://example.com/auth')
  })

  it('reports a login that cannot start', async () => {
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockRejectedValue(new Error('server down'))
    const { service } = serviceWith()

    await service.login()

    expect(window.showErrorMessage).toHaveBeenCalledWith('Could not start OpenAI Codex login: server down')
    expect(env.openExternal).not.toHaveBeenCalled()
  })

  it('reports a pasted redirect URL the server rejects', async () => {
    window.showInputBox.mockResolvedValueOnce('http://localhost:1455/auth/callback?code=c&state=oauth-state')
    vi.spyOn(ManagementClient.prototype, 'submitAuthCallback').mockRejectedValue(new Error('state expired'))
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'getAuthStatus').mockResolvedValue({ status: 'error', error: 'expired' })
    const { service } = serviceWith()

    const done = service.login()
    await vi.advanceTimersByTimeAsync(1_500)
    await done

    expect(window.showErrorMessage).toHaveBeenCalledWith('Could not submit sign-in callback: state expired')
  })

  it('shares one account picker across concurrent login requests', async () => {
    let resolvePick!: (value: undefined) => void
    window.showQuickPick.mockReturnValue(new Promise(resolve => resolvePick = resolve))
    const { service } = serviceWith()

    const first = service.login()
    const second = service.login()
    await vi.waitFor(() => expect(window.showQuickPick).toHaveBeenCalledTimes(1))
    resolvePick(undefined)

    await Promise.all([first, second])
  })
})

describe('openai-compatible endpoint', () => {
  beforeEach(() => {
    resetVSCodeMock()
    vi.unstubAllGlobals()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('remembers only the last base URL', async () => {
    window.showQuickPick.mockResolvedValue({
      label: 'OpenAI-compatible endpoint',
      account: 'openai-compatibility',
    })
    window.showInputBox
      .mockResolvedValueOnce(' https://new.example/v1 ')
      .mockResolvedValueOnce(undefined)
    const values = new Map<string, unknown>([
      ['universalChatProvider.lastOpenAIBaseUrl', 'https://old.example/v1'],
    ])
    const { service } = serviceWith({
      state: {
        get: <T>(key: string): T | undefined => values.get(key) as T | undefined,
        update: async (key: string, value: unknown) => void values.set(key, value),
      },
    })

    await service.login()

    expect(window.showInputBox.mock.calls[0]?.[0]).toMatchObject({ value: 'https://old.example/v1' })
    expect(window.showInputBox.mock.calls[1]?.[0]).not.toHaveProperty('value')
    expect(values.get('universalChatProvider.lastOpenAIBaseUrl')).toBe('https://new.example/v1')
  })

  it('falls back to manual models when /v1/models is unavailable', async () => {
    window.showQuickPick.mockResolvedValue({
      label: 'OpenAI-compatible endpoint',
      account: 'openai-compatibility',
    })
    window.showInputBox
      .mockResolvedValueOnce('https://opencode.ai/v1/')
      .mockResolvedValueOnce('sk-test')
      .mockResolvedValueOnce('claude-opus-4-8, gpt-5.5')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })))

    const put = vi.spyOn(ManagementClient.prototype, 'putOpenAICompatibility').mockResolvedValue()
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([
      {
        'name': 'openrouter',
        'base-url': 'https://openrouter.ai/api/v1',
        'keys': [
          { 'api-key': 'old' },
        ],
        'models': [
          { name: 'x' },
        ],
      },
    ])
    const persistOpenAICompatibility = vi.fn<() => Promise<void>>().mockResolvedValue()
    const { service, onAccountsChanged } = serviceWith({ persistOpenAICompatibility })

    await service.login()

    expect(put).toHaveBeenCalledWith([
      {
        'name': 'openrouter',
        'base-url': 'https://openrouter.ai/api/v1',
        'keys': [
          { 'api-key': 'old' },
        ],
        'models': [
          { name: 'x' },
        ],
      },
      {
        'name': 'opencode.ai',
        'base-url': 'https://opencode.ai/v1',
        'headers': { 'x-opencode-session': '$CPA-SESSION-ID' },
        'keys': [
          { 'api-key': 'sk-test' },
        ],
        'models': [
          { name: 'claude-opus-4-8', alias: 'opencode.ai/claude-opus-4-8' },
          { name: 'gpt-5.5', alias: 'opencode.ai/gpt-5.5' },
        ],
      },
    ])
    expect(persistOpenAICompatibility).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ name: 'opencode.ai' }),
    ]))
    expect(window.showInformationMessage).toHaveBeenCalledWith('OpenAI-compatible endpoint “opencode.ai” added (2 models).')
    expect(onAccountsChanged).toHaveBeenCalledTimes(1)
  })

  it('exposes every model discovered from /v1/models', async () => {
    window.showQuickPick.mockResolvedValue({
      label: 'OpenAI-compatible endpoint',
      account: 'openai-compatibility',
    })
    window.showInputBox
      .mockResolvedValueOnce('https://openrouter.ai/api/v1')
      .mockResolvedValueOnce('sk-or')
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      expect(input instanceof Request
        ? input.url
        : input.toString()).toBe('https://openrouter.ai/api/v1/models')
      return Response.json({
        data: [
          { id: 'gpt-5.5' },
          { id: 'claude-opus-4-8' },
        ],
      })
    }))

    const put = vi.spyOn(ManagementClient.prototype, 'putOpenAICompatibility').mockResolvedValue()
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([])
    const { service, onAccountsChanged } = serviceWith()

    await service.login()

    expect(put).toHaveBeenCalledWith([
      {
        'name': 'openrouter.ai',
        'base-url': 'https://openrouter.ai/api/v1',
        'headers': { 'x-session-id': '$CPA-SESSION-ID' },
        'keys': [
          { 'api-key': 'sk-or' },
        ],
        'models': [
          { name: 'gpt-5.5', alias: 'openrouter.ai/gpt-5.5' },
          { name: 'claude-opus-4-8', alias: 'openrouter.ai/claude-opus-4-8' },
        ],
      },
    ])
    expect(window.showInputBox).toHaveBeenCalledTimes(2)
    expect(onAccountsChanged).toHaveBeenCalledWith({
      added: ['openrouter.ai/gpt-5.5', 'openrouter.ai/claude-opus-4-8'],
      removed: [],
    })
  })

  it('normalizes discovered model ids while preserving their order', async () => {
    window.showQuickPick.mockResolvedValue({
      label: 'OpenAI-compatible endpoint',
      account: 'openai-compatibility',
    })
    window.showInputBox
      .mockResolvedValueOnce('https://openrouter.ai/api/v1')
      .mockResolvedValueOnce('sk-or')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      data: [
        { id: ' gpt-5.5 ' },
        { id: '' },
        { id: 'claude-opus-4-8' },
        { id: 'gpt-5.5' },
      ],
    })))

    const put = vi.spyOn(ManagementClient.prototype, 'putOpenAICompatibility').mockResolvedValue()
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([])
    const { service, onAccountsChanged } = serviceWith()

    await service.login()

    expect(put.mock.calls[0]?.[0]?.[0]?.models?.map(model => model.name)).toEqual([
      'gpt-5.5',
      'claude-opus-4-8',
    ])
    expect(onAccountsChanged).toHaveBeenCalledWith({
      added: ['openrouter.ai/gpt-5.5', 'openrouter.ai/claude-opus-4-8'],
      removed: [],
    })
  })

  it('refreshes models when persistence fails after the live endpoint update', async () => {
    window.showQuickPick.mockResolvedValue({
      label: 'OpenAI-compatible endpoint',
      account: 'openai-compatibility',
    })
    window.showInputBox
      .mockResolvedValueOnce('https://openrouter.ai/api/v1')
      .mockResolvedValueOnce('sk-or')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      data: [
        { id: 'gpt-5.5' },
      ],
    })))
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'putOpenAICompatibility').mockResolvedValue()
    const persistOpenAICompatibility = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('storage full'))
    const { service, onAccountsChanged } = serviceWith({ persistOpenAICompatibility })

    await service.login()

    expect(onAccountsChanged).toHaveBeenCalledTimes(1)
    expect(window.showErrorMessage).toHaveBeenCalledWith('Could not add OpenAI-compatible endpoint: storage full')
  })

  it('does not persist or refresh when the live endpoint update fails', async () => {
    window.showQuickPick.mockResolvedValue({
      label: 'OpenAI-compatible endpoint',
      account: 'openai-compatibility',
    })
    window.showInputBox
      .mockResolvedValueOnce('https://openrouter.ai/api/v1')
      .mockResolvedValueOnce('sk-or')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      data: [
        { id: 'gpt-5.5' },
      ],
    })))
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'putOpenAICompatibility').mockRejectedValue(new Error('write failed'))
    const persistOpenAICompatibility = vi.fn<() => Promise<void>>().mockResolvedValue()
    const { service, onAccountsChanged } = serviceWith({ persistOpenAICompatibility })

    await service.login()

    expect(persistOpenAICompatibility).not.toHaveBeenCalled()
    expect(onAccountsChanged).not.toHaveBeenCalled()
    expect(window.showErrorMessage).toHaveBeenCalledWith('Could not add OpenAI-compatible endpoint: write failed')
  })

  it('keeps same-url endpoints with different tokens under unique names', async () => {
    window.showQuickPick.mockResolvedValue({
      label: 'OpenAI-compatible endpoint',
      account: 'openai-compatibility',
    })
    window.showInputBox
      .mockResolvedValueOnce('https://codegate.dev/v1')
      .mockResolvedValueOnce('sk-second')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      data: [
        { id: 'claude-opus-4-8' },
      ],
    })))

    const put = vi.spyOn(ManagementClient.prototype, 'putOpenAICompatibility').mockResolvedValue()
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([
      {
        'name': 'codegate.dev',
        'base-url': 'https://codegate.dev/v1',
        'keys': [
          { 'api-key': 'sk-first' },
        ],
        'models': [
          { name: 'claude-opus-4-8', alias: 'codegate.dev/claude-opus-4-8' },
        ],
      },
    ])
    const { service, onAccountsChanged } = serviceWith()

    await service.login()

    expect(put).toHaveBeenCalledWith([
      {
        'name': 'codegate.dev',
        'base-url': 'https://codegate.dev/v1',
        'keys': [
          { 'api-key': 'sk-first' },
        ],
        'models': [
          { name: 'claude-opus-4-8', alias: 'codegate.dev/claude-opus-4-8' },
        ],
      },
      {
        'name': 'codegate.dev-2',
        'base-url': 'https://codegate.dev/v1',
        'keys': [
          { 'api-key': 'sk-second' },
        ],
        'models': [
          { name: 'claude-opus-4-8', alias: 'codegate.dev-2/claude-opus-4-8' },
        ],
      },
    ])
    expect(window.showInformationMessage).toHaveBeenCalledWith('OpenAI-compatible endpoint “codegate.dev-2” added (1 models).')
    expect(onAccountsChanged).toHaveBeenCalledTimes(1)
  })

  it('removes an endpoint without waiting for models another endpoint still serves', async () => {
    const retained = {
      'name': 'other',
      'base-url': 'https://other.example',
      'models': [
        { name: 'shared' },
      ],
    }
    vi.spyOn(ManagementClient.prototype, 'listAuthFiles').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([
      retained,
      {
        'name': 'opencode.ai',
        'base-url': 'https://opencode.ai/v1',
        'models': [
          { name: 'a', alias: 'shared' },
          { name: 'b', alias: 'private/b' },
        ],
      },
    ])
    const put = vi.spyOn(ManagementClient.prototype, 'putOpenAICompatibility').mockResolvedValue()
    window.showQuickPick.mockResolvedValue({
      label: 'opencode.ai',
      description: 'openai-compatibility',
      account: 'openai-compatibility',
    })
    window.showWarningMessage.mockResolvedValue('Remove')
    const persistOpenAICompatibility = vi.fn<() => Promise<void>>().mockResolvedValue()
    const refresh = vi.fn()
    const { service, onAccountsChanged } = serviceWith({ persistOpenAICompatibility, onEndpointModelsChanged: refresh })

    await service.manageAccounts()

    expect(put).toHaveBeenCalledWith([retained])
    expect(persistOpenAICompatibility).toHaveBeenCalledWith([retained])
    expect(refresh).toHaveBeenCalledExactlyOnceWith({
      added: [],
      removed: ['private/b'],
    })
    expect(onAccountsChanged).not.toHaveBeenCalled()
  })
})

describe('account management', () => {
  beforeEach(() => {
    resetVSCodeMock()
  })

  const antigravityAccounts = () => ({
    signIn: vi.fn(async () => 'Antigravity account me@example.com connected.'),
    removeAccount: vi.fn(async () => {}),
    maybeWarnLegacy: vi.fn(async (_client: unknown, signInAgain: () => Promise<void>) => signInAgain()),
  })

  it('signs in to Antigravity through its own flow and falls back to a toast when the chat notice fails', async () => {
    const antigravity = antigravityAccounts()
    const { service } = serviceWith({
      antigravity: antigravity as never,
      currentManagement: () => ({ baseUrl: 'http://127.0.0.1:8317', key: 'k' }),
      beginAccountConnection: async () => async () => {
        throw new Error('chat unavailable')
      },
    })

    await service.maybeWarnLegacyAntigravity()

    expect(antigravity.maybeWarnLegacy).toHaveBeenCalledOnce()
    expect(antigravity.signIn).toHaveBeenCalledOnce()
    expect(window.showQuickPick).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(window.showInformationMessage).toHaveBeenCalledWith('Antigravity account me@example.com connected.'))
  })

  it('removes an Antigravity-managed account through its home cleanup', async () => {
    const antigravity = antigravityAccounts()
    vi.spyOn(ManagementClient.prototype, 'listAuthFiles').mockResolvedValue([
      { name: 'agy.json', type: 'agy' },
    ])
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockRejectedValue(new Error('old server'))
    window.showQuickPick.mockImplementation(async items => (items as unknown[])[0])
    window.showWarningMessage.mockResolvedValue('Remove')
    const { service, onAccountsChanged } = serviceWith({ antigravity: antigravity as never })

    await service.manageAccounts()

    expect(window.showQuickPick.mock.calls[0]?.[0]).toEqual([
      { label: 'agy.json', description: 'agy', account: 'oauth' },
    ])
    expect(antigravity.removeAccount).toHaveBeenCalledWith(expect.any(ManagementClient), 'agy.json')
    expect(window.showInformationMessage).toHaveBeenCalledWith('Removed agy.json.')
    expect(onAccountsChanged).toHaveBeenCalledOnce()
  })

  it('reports an account that cannot be removed', async () => {
    vi.spyOn(ManagementClient.prototype, 'listAuthFiles').mockResolvedValue([
      { name: 'codex.json' },
    ])
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'deleteAuthFile').mockRejectedValue(new Error('locked'))
    window.showQuickPick.mockImplementation(async items => (items as unknown[])[0])
    window.showWarningMessage.mockResolvedValue('Remove')
    const { service, onAccountsChanged } = serviceWith()

    await service.manageAccounts()

    expect(window.showQuickPick.mock.calls[0]?.[0]).toEqual([
      { label: 'codex.json', account: 'oauth' },
    ])
    expect(window.showErrorMessage).toHaveBeenCalledWith('Could not remove codex.json: locked')
    expect(onAccountsChanged).not.toHaveBeenCalled()
  })

  it.each([
    ['picking no account', undefined],
    [
      'declining the confirmation',
      { label: 'codex.json', account: 'oauth' },
    ],
  ])('keeps accounts after %s', async (_case, picked) => {
    vi.spyOn(ManagementClient.prototype, 'listAuthFiles').mockResolvedValue([
      { name: 'codex.json' },
    ])
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([])
    const remove = vi.spyOn(ManagementClient.prototype, 'deleteAuthFile')
    window.showQuickPick.mockResolvedValue(picked)
    const { service } = serviceWith()

    await service.manageAccounts()

    expect(remove).not.toHaveBeenCalled()
  })

  it('reports accounts that cannot be listed', async () => {
    vi.spyOn(ManagementClient.prototype, 'listAuthFiles').mockRejectedValue(new Error('server down'))
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([])
    const { service } = serviceWith()

    await service.manageAccounts()

    expect(window.showErrorMessage).toHaveBeenCalledWith('Could not list accounts: server down')
    expect(window.showQuickPick).not.toHaveBeenCalled()
  })

  it('offers to add an account when none are connected', async () => {
    vi.spyOn(ManagementClient.prototype, 'listAuthFiles').mockResolvedValue([])
    vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([])
    window.showInformationMessage.mockResolvedValue('Add Account')
    const { service } = serviceWith()

    await service.manageAccounts()

    expect(window.showInformationMessage).toHaveBeenCalledWith('No accounts are connected.', 'Add Account')
    expect(window.showQuickPick).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ title: 'Connect a CLIProxyAPI Account' }))
  })

  it('does nothing without a management endpoint', async () => {
    const { service } = serviceWith({
      resolveManagement: async () => undefined,
    })

    await service.login()
    await service.manageAccounts()
    await service.maybeWarnLegacyAntigravity()
    await service.maybePromptLogin()

    expect(window.showQuickPick).not.toHaveBeenCalled()
    expect(window.showInformationMessage).not.toHaveBeenCalled()
  })

  describe('first-run prompt', () => {
    const running = {
      currentManagement: () => ({ baseUrl: 'http://127.0.0.1:8317', key: 'k' }),
    }

    it('asks once to add an account while none are connected, and again after a reset', async () => {
      const list = vi.spyOn(ManagementClient.prototype, 'listAuthFiles').mockResolvedValue([])
      vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockRejectedValue(new Error('old server'))
      window.showInformationMessage.mockResolvedValue('Add Account')
      const { service } = serviceWith(running)

      await service.maybePromptLogin()
      await service.maybePromptLogin()
      service.reset()
      await service.maybePromptLogin()

      expect(list).toHaveBeenCalledTimes(2)
      expect(window.showInformationMessage).toHaveBeenCalledWith('CLIProxyAPI is running but no model accounts are connected yet.', 'Add Account', 'Later')
      expect(window.showQuickPick).toHaveBeenCalledTimes(2)
    })

    it.each([
      [
        'an account is connected',
        () => vi.spyOn(ManagementClient.prototype, 'listAuthFiles').mockResolvedValue([
          { name: 'codex.json' },
        ]),
      ],
      [
        'the accounts cannot be listed',
        () => vi.spyOn(ManagementClient.prototype, 'listAuthFiles').mockRejectedValue(new Error('server down')),
      ],
    ])('stays silent when %s', async (_case, setup) => {
      setup()
      vi.spyOn(ManagementClient.prototype, 'listOpenAICompatibility').mockResolvedValue([])
      const { service } = serviceWith(running)

      await service.maybePromptLogin()

      expect(window.showInformationMessage).not.toHaveBeenCalled()
    })
  })
})

function serviceWith(
  overrides: Partial<ConstructorParameters<typeof AccountsService>[0]> = {},
): { service: AccountsService, onAccountsChanged: ReturnType<typeof vi.fn> } {
  const onAccountsChanged = vi.fn()
  return {
    onAccountsChanged,
    service: new AccountsService({
      resolveManagement: async () => ({ baseUrl: 'http://127.0.0.1:8317', key: 'k' }),
      currentManagement: () => undefined,
      onAccountsChanged,
      onEndpointModelsChanged: onAccountsChanged,
      ...overrides,
    }),
  }
}
