import type { Static } from '@sinclair/typebox'
import type { BeforeErrorHook, KyInstance } from 'ky'
import { Type } from '@sinclair/typebox'
import { asValue } from '@src/shared/json'
import { kyFetch } from '@src/shared/kyFetch'
import { isHTTPError } from 'ky'

export const LOGIN_PROVIDERS = [
  { label: 'OpenAI Codex', detail: 'ChatGPT / Codex account', provider: 'codex' },
  { label: 'Anthropic Claude', detail: 'Claude Code account', provider: 'claude' },
  { label: 'Antigravity', detail: 'Google account, through the Antigravity CLI', provider: 'agy' },
  { label: 'Kimi', detail: 'Moonshot Kimi account', provider: 'kimi' },
  { label: 'xAI Grok', detail: 'Grok Build account', provider: 'xai' },
  { label: 'Devin', detail: 'Devin / Cognition account', provider: 'devin' },
  { label: 'Meta Muse', detail: 'Muse Code account', provider: 'meta' },
]

const OPENAI_COMPATIBILITY_PATH = '/config/api-keys/openai-compatibility'

export interface ManagementEndpoint {
  baseUrl: string
  key: string
}

export interface AuthSession {
  url: string
  state: string
  userCode?: string
}

export type AuthStatus
  = | { status: 'wait' | 'ok' }
    | { status: 'error', error: string }

export interface AuthFile {
  name: string
  type?: string
}

export interface OpenAICompatibilityModel {
  name: string
  alias?: string
  thinking?: { levels: string[] }
}

export interface OpenAICompatibilityProvider {
  'name': string
  'base-url': string
  'headers'?: Record<string, string>
  'keys'?: Array<{ 'api-key': string }>
  'models'?: OpenAICompatibilityModel[]
}

const IdTokenSchema = Type.Object({
  email: Type.Optional(Type.String()),
  chatgpt_account_id: Type.Optional(Type.String()),
})

export const AuthFileRawSchema = Type.Object({
  name: Type.Optional(Type.String()),
  type: Type.Optional(Type.String()),
  provider: Type.Optional(Type.String()),
  email: Type.Optional(Type.String()),
  label: Type.Optional(Type.String()),
  auth_index: Type.Optional(Type.String()),
  chatgpt_account_id: Type.Optional(Type.String()),
  account_id: Type.Optional(Type.String()),
  id_token: Type.Optional(IdTokenSchema),
  requires_sign_in: Type.Optional(Type.Boolean()),
  status_message: Type.Optional(Type.String()),
  quota: Type.Optional(Type.Object({
    observed_at: Type.Optional(Type.String()),
    signals: Type.Optional(Type.Record(Type.String(), Type.String())),
  })),
})

export type AuthFileRaw = Static<typeof AuthFileRawSchema>

const AuthFilesPayloadSchema = Type.Object({
  files: Type.Optional(Type.Array(Type.Unknown())),
})

const ManagementErrorSchema = Type.Object({
  error: Type.Optional(Type.String()),
})

const AuthUrlPayloadSchema = Type.Object({
  url: Type.Optional(Type.Unknown()),
  state: Type.Optional(Type.Unknown()),
  user_code: Type.Optional(Type.Unknown()),
})

const AuthStatusPayloadSchema = Type.Object({
  status: Type.Optional(Type.Unknown()),
  error: Type.Optional(Type.Unknown()),
})

const AuthFileModelsPayloadSchema = Type.Object({
  models: Type.Optional(Type.Array(Type.Object({
    id: Type.String(),
  }, { additionalProperties: true }))),
})

const ApiCallResponseSchema = Type.Object({
  status_code: Type.Optional(Type.Number()),
  statusCode: Type.Optional(Type.Number()),
  header: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String()))),
  body: Type.Optional(Type.Unknown()),
})

const OpenAICompatibilityProviderSchema = Type.Object({
  'name': Type.String(),
  'base-url': Type.String(),
}, { additionalProperties: true })

const OpenAICompatibilityPayloadSchema = Type.Array(Type.Unknown())

// A non-2xx reply from a provider's API, reached through a signed-in account.
export class UpstreamError extends Error {
  constructor(readonly status: number, readonly headers: Record<string, string[]>, readonly body: string) {
    super(`HTTP ${status} — ${body.trim() === ''
      ? 'empty body'
      : body}`)
  }
}

const toManagementError: BeforeErrorHook = ({ error }) => {
  if (!isHTTPError(error))
    return error
  return new Error(
    managementErrorMessage(error.data) ?? `Management request failed with HTTP ${error.response.status}.`,
  )
}

export class ManagementClient {
  private readonly http: KyInstance

  constructor(baseUrl: string, key: string) {
    // ponytail: retry:0/timeout:false preserve the old raw-fetch behavior; ky just folds
    // away the bearer header, base path, and !ok error parsing (the beforeError hook).
    this.http = kyFetch.extend({
      prefix: `${baseUrl}/v8/management`,
      headers: { Authorization: `Bearer ${key}` },
      retry: 0,
      timeout: false,
      hooks: {
        beforeError: [toManagementError],
      },
    })
  }

  // `name` re-authenticates that existing credential in place instead of adding a new one.
  async requestAuthUrl(provider: string, relayCallback: boolean, name?: string): Promise<AuthSession> {
    const target = name === undefined
      ? ''
      : `&name=${encodeURIComponent(name)}`
    const payload = asValue(
      AuthUrlPayloadSchema,
      await this.http.get(`/oauth/auth-url?provider=${encodeURIComponent(provider)}${relayCallback ? '' : '&is_webui=true'}${target}`).json(),
    )
    if (typeof payload?.url !== 'string' || typeof payload.state !== 'string' || payload.state.trim() === '')
      throw new Error('CLIProxyAPI returned an invalid auth URL response.')
    const userCode = typeof payload.user_code === 'string'
      ? payload.user_code.trim()
      : ''
    return {
      url: payload.url,
      state: payload.state,
      ...(userCode
        ? { userCode }
        : {}),
    }
  }

  async getAuthStatus(state: string, signal?: AbortSignal): Promise<AuthStatus> {
    const payload = asValue(
      AuthStatusPayloadSchema,
      await this.http.get(`/oauth/status?state=${encodeURIComponent(state)}`, { signal: signal ?? null }).json(),
    )
    if (payload?.status === 'wait' || payload?.status === 'ok')
      return { status: payload.status }
    if (payload?.status === 'error') {
      return {
        status: 'error',
        error: typeof payload.error === 'string' && payload.error.trim() !== ''
          ? payload.error
          : 'Authentication failed.',
      }
    }
    throw new Error('CLIProxyAPI returned an invalid auth status response.')
  }

  async submitAuthCallback(redirectUrl: string): Promise<void> {
    await this.http.post('/oauth/callback', {
      json: { redirect_url: redirectUrl },
    })
  }

  async cancelAuthSession(state: string, signal?: AbortSignal): Promise<void> {
    await this.http.delete(`/oauth/session?state=${encodeURIComponent(state)}`, { signal: signal ?? null })
  }

  async listAuthFileModels(name: string, signal?: AbortSignal): Promise<string[]> {
    const payload = asValue(
      AuthFileModelsPayloadSchema,
      await this.http.get(`/credentials/models?name=${encodeURIComponent(name)}`, { signal: signal ?? null }).json(),
    )
    return (payload?.models ?? []).map(model => model.id)
  }

  async listAuthFiles(signal?: AbortSignal): Promise<AuthFile[]> {
    return (await this.listAuthFilesRaw(signal))
      .filter((file): file is AuthFileRaw & { name: string } => file.name !== undefined)
      .map(file => (file.type === undefined
        ? { name: file.name }
        : { name: file.name, type: file.type }))
  }

  async deleteAuthFile(name: string, signal?: AbortSignal): Promise<void> {
    await this.http.delete(`/credentials?name=${encodeURIComponent(name)}`, { signal: signal ?? null })
  }

  async setAuthFilePrefix(name: string, prefix: string, signal?: AbortSignal): Promise<void> {
    await this.http.patch('/credentials/fields', {
      json: { name, prefix },
      signal: signal ?? null,
    })
  }

  async refreshAuthFile(name: string, signal?: AbortSignal): Promise<void> {
    await this.http.post('/credentials/refresh', {
      json: { name },
      signal: signal ?? null,
    })
  }

  async listAuthFilesRaw(signal?: AbortSignal): Promise<AuthFileRaw[]> {
    const payload = asValue(AuthFilesPayloadSchema, await this.http.get('/credentials', { signal: signal ?? null }).json())
    return (payload?.files ?? []).flatMap((file) => {
      const entry = asValue(AuthFileRawSchema, file)
      return entry === undefined
        ? []
        : [entry]
    })
  }

  async serverVersion(signal?: AbortSignal): Promise<string | undefined> {
    const response = await this.http.get('/credentials', { signal: signal ?? null })
    const version = response.headers.get('x-cpa-version')?.trim()
    return version === undefined || version === ''
      ? undefined
      : version
  }

  // Calls a provider's API as one signed-in account; CLIProxyAPI puts its token in place of "$TOKEN$".
  // Returns the body, or throws UpstreamError on a non-2xx reply.
  async callAs(authIndex: string, request: {
    url: string
    method?: 'GET' | 'POST'
    header?: Record<string, string>
    data?: string
  }, signal?: AbortSignal): Promise<unknown> {
    const json = asValue(ApiCallResponseSchema, await this.http.post('/requests/api-call', {
      json: { auth_index: authIndex, method: 'GET', ...request },
      signal: signal ?? null,
      // 429/408 must reach the caller so it can honor the upstream's backoff instead of re-hitting it.
      retry: {
        limit: 2,
        methods: ['post'],
        statusCodes: [500, 502, 503, 504],
      },
    }).json())
    const status = json?.status_code ?? json?.statusCode ?? 0
    if (status < 200 || status >= 300) {
      throw new UpstreamError(status, json?.header ?? {}, typeof json?.body === 'string'
        ? json.body
        : JSON.stringify(json?.body ?? ''))
    }
    return json?.body
  }

  async pluginQuota(pluginId: string, authIndex: string, signal?: AbortSignal): Promise<unknown> {
    const response = await this.http.get(`/plugins/${encodeURIComponent(pluginId)}/quota?auth_index=${encodeURIComponent(authIndex)}`, {
      signal: signal ?? null,
      throwHttpErrors: false,
    })
    const body = await response.text()
    if (!response.ok)
      throw new UpstreamError(response.status, {}, body)
    return body
  }

  // CPA 8.0.45+ re-fetches its upstream model catalogs; older servers 404 and keep what they have.
  async refreshModels(): Promise<void> {
    await this.http.post('/models/refresh', {
      throwHttpErrors: status => status !== 404,
    })
  }

  async listOpenAICompatibility(signal?: AbortSignal): Promise<OpenAICompatibilityProvider[]> {
    const response = await this.http.get(OPENAI_COMPATIBILITY_PATH, {
      signal: signal ?? null,
      throwHttpErrors: status => status !== 404,
    })
    if (response.status === 404)
      return []
    return (asValue(OpenAICompatibilityPayloadSchema, await response.json()) ?? []).flatMap((entry) => {
      const provider = asValue(OpenAICompatibilityProviderSchema, entry)
      return provider === undefined
        ? []
        : [provider]
    })
  }

  async putOpenAICompatibility(providers: OpenAICompatibilityProvider[], signal?: AbortSignal): Promise<void> {
    await this.http.put(OPENAI_COMPATIBILITY_PATH, { json: providers, signal: signal ?? null })
  }
}

function managementErrorMessage(data: unknown): string | undefined {
  return asValue(ManagementErrorSchema, data)?.error
    ?? (typeof data === 'string' && data.trim()
      ? data.trim()
      : undefined)
}
