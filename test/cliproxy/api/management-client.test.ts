import { LOGIN_PROVIDERS, ManagementClient } from '@src/cliproxy/api/management-client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const MANAGEMENT_URL = 'http://127.0.0.1:8317'
const MANAGEMENT_KEY = 'mgmt-key'

function createClient(): ManagementClient {
  return new ManagementClient(MANAGEMENT_URL, MANAGEMENT_KEY)
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('management client', () => {
  it.each(['codex', 'devin', 'meta'])('requests the %s auth URL with the management bearer key', async (provider) => {
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>(async () => Response.json({ status: 'ok', url: 'https://login', state: 'oauth-state' }))
    vi.stubGlobal('fetch', fetchMock)
    const client = createClient()

    await expect(client.requestAuthUrl(provider, false)).resolves.toEqual({ url: 'https://login', state: 'oauth-state' })
    const request = fetchMock.mock.calls[0]![0]
    expect(request.url).toBe(`http://127.0.0.1:8317/v8/management/oauth/auth-url?provider=${provider}&is_webui=true`)
    expect(request.method).toBe('GET')
    expect(request.headers.get('authorization')).toBe('Bearer mgmt-key')
  })

  it.each([
    [' ABCD-EFGH ', 'ABCD-EFGH'],
    ['', undefined],
    [42, undefined],
  ])('handles optional device code %s', async (userCode, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ url: 'https://login', state: 'meta-state', user_code: userCode })))
    const session = await createClient().requestAuthUrl('meta', false)
    expect(session.userCode).toBe(expected)
  })

  it('re-authenticates a named credential through the relay callback', async () => {
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>(async () => Response.json({ url: 'https://login', state: 's' }))
    vi.stubGlobal('fetch', fetchMock)

    await createClient().requestAuthUrl('claude', true, 'claude user.json')

    expect(fetchMock.mock.calls[0]![0].url).toBe('http://127.0.0.1:8317/v8/management/oauth/auth-url?provider=claude&name=claude%20user.json')
  })

  it('rejects auth URL responses without state', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok', url: 'https://login' })))
    const client = createClient()

    await expect(client.requestAuthUrl('codex', false)).rejects.toThrow('CLIProxyAPI returned an invalid auth URL response.')
  })

  it.each([
    [
      'wait',
      { status: 'wait' },
      { status: 'wait' },
    ],
    [
      'ok',
      { status: 'ok' },
      { status: 'ok' },
    ],
    [
      'error',
      { status: 'error', error: 'access denied' },
      { status: 'error', error: 'access denied' },
    ],
    [
      'unexplained error',
      { status: 'error', error: ' ' },
      { status: 'error', error: 'Authentication failed.' },
    ],
  ] as const)('reads %s auth status', async (_name, response, expected) => {
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>(async () => Response.json(response))
    vi.stubGlobal('fetch', fetchMock)
    const client = createClient()

    await expect(client.getAuthStatus('state value')).resolves.toEqual(expected)
    expect(fetchMock.mock.calls[0]![0].url).toBe('http://127.0.0.1:8317/v8/management/oauth/status?state=state%20value')
  })

  it('rejects malformed auth status responses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'done' })))
    const client = createClient()

    await expect(client.getAuthStatus('state')).rejects.toThrow('CLIProxyAPI returned an invalid auth status response.')
  })

  it('cancels an auth session and lists registered auth models', async () => {
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>(async (request) => {
      if (request.method === 'DELETE')
        return Response.json({ status: 'ok' })
      return Response.json({
        models: [
          { id: 'gpt-5.5' },
          { id: 'claude-opus-4-8' },
        ],
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const client = createClient()

    await client.cancelAuthSession('state value')
    await expect(client.listAuthFileModels('codex user.json')).resolves.toEqual(['gpt-5.5', 'claude-opus-4-8'])
    expect(fetchMock.mock.calls[0]![0].url).toBe('http://127.0.0.1:8317/v8/management/oauth/session?state=state%20value')
    expect(fetchMock.mock.calls[1]![0].url).toBe('http://127.0.0.1:8317/v8/management/credentials/models?name=codex%20user.json')
  })

  it('lists auth files defensively and skips malformed entries', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      files: [
        { name: 'a.json', type: 'codex' },
        { size: 1 },
        { name: 42 },
        { name: 'b.json' },
      ],
    })))
    const client = createClient()

    await expect(client.listAuthFiles()).resolves.toEqual([
      { name: 'a.json', type: 'codex' },
      { name: 'b.json' },
    ])
  })

  it.each([
    [
      'reads the exposed server version',
      { 'X-CPA-VERSION': '8.0.3' },
      '8.0.3',
    ],
    ['returns undefined without a version header', undefined, undefined],
  ] as const)('%s', async (_name, headers, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ files: [] }, headers === undefined
      ? {}
      : { headers })))
    const client = createClient()

    await expect(client.serverVersion()).resolves.toBe(expected)
  })

  it('encodes the account name when deleting', async () => {
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = createClient()

    await client.deleteAuthFile('my account.json')
    const request = fetchMock.mock.calls[0]![0]
    expect(request.url).toBe('http://127.0.0.1:8317/v8/management/credentials?name=my%20account.json')
    expect(request.method).toBe('DELETE')
  })

  it('surfaces management errors with their message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'invalid key' }, { status: 401 })))
    const client = createClient()

    await expect(client.listAuthFiles()).rejects.toMatchObject({ message: 'invalid key' })
  })

  it.each([
    ['a plain-text body', 'upstream exploded\n', 'upstream exploded'],
    ['an empty body', '', 'Management request failed with HTTP 500.'],
  ])('surfaces management errors with %s', async (_name, body, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 500 })))

    await expect(createClient().refreshAuthFile('codex.json')).rejects.toMatchObject({ message })
  })

  it('sends OAuth callbacks, prefix changes, and token refreshes as JSON', async () => {
    const requests: Array<{ method: string, url: string, body: unknown }> = []
    vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
      requests.push({ method: request.method, url: request.url, body: await request.json() })
      return Response.json({ status: 'ok' })
    }))
    const client = createClient()

    await client.submitAuthCallback('http://localhost:1455/auth/callback?code=c')
    await client.setAuthFilePrefix('codex.json', 'work')
    await client.refreshAuthFile('codex.json')

    expect(requests).toEqual([
      {
        method: 'POST',
        url: 'http://127.0.0.1:8317/v8/management/oauth/callback',
        body: { redirect_url: 'http://localhost:1455/auth/callback?code=c' },
      },
      {
        method: 'PATCH',
        url: 'http://127.0.0.1:8317/v8/management/credentials/fields',
        body: { name: 'codex.json', prefix: 'work' },
      },
      {
        method: 'POST',
        url: 'http://127.0.0.1:8317/v8/management/credentials/refresh',
        body: { name: 'codex.json' },
      },
    ])
  })

  it('returns no models for a credential the server lists none for', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({})))

    await expect(createClient().listAuthFileModels('codex.json')).resolves.toEqual([])
  })

  it('returns plugin quota text and throws the plugin status on failure', async () => {
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>()
      .mockResolvedValueOnce(new Response('{"groups":[]}'))
      .mockResolvedValueOnce(new Response('agy not signed in', { status: 502 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = createClient()

    await expect(client.pluginQuota('cliproxy-antigravity', 'g 1')).resolves.toBe('{"groups":[]}')
    await expect(client.pluginQuota('cliproxy-antigravity', 'g 1')).rejects.toMatchObject({
      status: 502,
      message: 'HTTP 502 — agy not signed in',
    })
    expect(fetchMock.mock.calls[0]![0].url).toBe('http://127.0.0.1:8317/v8/management/plugins/cliproxy-antigravity/quota?auth_index=g%201')
  })

  it('retries transient local api-call failures with ky', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const fetchMock = vi.fn(async (request: Request) => {
      expect(request.url).toBe('http://127.0.0.1:8317/v8/management/requests/api-call')
      attempts++
      return attempts < 3
        ? Response.json({ error: 'busy' }, { status: 503 })
        : Response.json({ status_code: 200, body: '{}' })
    })
    vi.stubGlobal('fetch', fetchMock)
    const client = createClient()

    const call = client.callAs('a1', { url: 'https://example.com' })
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(call).resolves.toBe('{}')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('throws the upstream status, headers, and body for a non-2xx reply', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      status_code: 429,
      header: {
        'Retry-After': ['30'],
      },
      body: 'slow down',
    })))

    await expect(createClient().callAs('a1', { url: 'https://example.com' })).rejects.toMatchObject({
      status: 429,
      headers: {
        'Retry-After': ['30'],
      },
      message: 'HTTP 429 — slow down',
    })
  })

  it.each([
    [
      'a JSON body',
      {
        statusCode: 403,
        body: { error: 'forbidden' },
      },
      'HTTP 403 — {"error":"forbidden"}',
    ],
    [
      'an empty body',
      { statusCode: 500, body: ' ' },
      'HTTP 500 — empty body',
    ],
    [
      'no status',
      { body: 'ok?' },
      'HTTP 0 — ok?',
    ],
  ])('reports an upstream failure with %s', async (_name, reply, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(reply)))

    await expect(createClient().callAs('a1', { url: 'https://example.com' })).rejects.toMatchObject({ message, headers: {} })
  })

  it('accepts the camelCase upstream status field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ statusCode: 204 })))

    await expect(createClient().callAs('a1', { url: 'https://example.com' })).resolves.toBeUndefined()
  })

  it('exposes the supported login providers in picker order', () => {
    expect(LOGIN_PROVIDERS.map(provider => provider.provider)).toEqual([
      'codex',
      'claude',
      'agy',
      'kimi',
      'xai',
      'devin',
      'meta',
    ])
  })

  it.each([200, 404])('refreshes the server model catalog (HTTP %i)', async (status) => {
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>(async () => Response.json({}, { status }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createClient().refreshModels()).resolves.toBeUndefined()
    const request = fetchMock.mock.calls[0]![0]
    expect(request.url).toBe('http://127.0.0.1:8317/v8/management/models/refresh')
    expect(request.method).toBe('POST')
  })

  it('treats a missing openai-compatibility section as empty', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'not_found' }, { status: 404 })))

    await expect(createClient().listOpenAICompatibility()).resolves.toEqual([])
  })

  it('lists and replaces openai-compatibility providers', async () => {
    let putBody: unknown
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>(async (request) => {
      if (request.method === 'GET') {
        return Response.json([
          {
            'name': 'opencode.ai',
            'base-url': 'https://opencode.ai/v1',
            'models': [
              { name: 'gpt-5.5' },
            ],
          },
          { broken: true },
        ])
      }
      if (request.method === 'PUT')
        putBody = await request.json()
      return Response.json({ status: 'ok' })
    })
    vi.stubGlobal('fetch', fetchMock)
    const client = createClient()

    await expect(client.listOpenAICompatibility()).resolves.toEqual([
      {
        'name': 'opencode.ai',
        'base-url': 'https://opencode.ai/v1',
        'models': [
          { name: 'gpt-5.5' },
        ],
      },
    ])

    const providers = [
      {
        'name': 'opencode.ai',
        'base-url': 'https://opencode.ai/v1',
        'keys': [
          { 'api-key': 'sk' },
        ],
        'models': [
          { name: 'gpt-5.5' },
        ],
      },
    ]
    await client.putOpenAICompatibility(providers)
    expect(fetchMock.mock.calls[0]![0].url).toBe('http://127.0.0.1:8317/v8/management/config/api-keys/openai-compatibility')
    const put = fetchMock.mock.calls[1]![0]
    expect(put.url).toBe('http://127.0.0.1:8317/v8/management/config/api-keys/openai-compatibility')
    expect(put.method).toBe('PUT')
    expect(putBody).toEqual(providers)
  })
})
