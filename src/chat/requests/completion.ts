import type { ProxyRequestBody } from '@src/chat/requests/request-builder'
import type { StreamCallbacks } from '@src/cliproxy/api/proxy-client'
import type { CredentialStore } from '@src/cliproxy/configuration/credentials'
import type { ProxyConnection } from '@src/cliproxy/connection'
import type { CancellationToken } from 'vscode'
import { isProxyCredentialRejection, isUpstreamSignInRequired, ProxyHttpError } from '@src/cliproxy/api/errors'
import { CLIProxyClient } from '@src/cliproxy/api/proxy-client'
import { LanguageModelError } from 'vscode'

export interface CompletionDeps {
  connection: ProxyConnection
  credentials: CredentialStore
  onCredentialsRejected: () => void
  onSignInRequired: () => void
}

export async function streamCompletion(
  deps: CompletionDeps,
  body: ProxyRequestBody,
  callbacks: StreamCallbacks,
  token?: CancellationToken,
): Promise<void> {
  await withProxyClient(deps, token, async (client, signal) => client.streamResponse(body, callbacks, signal))
}

export async function withProxyClient<T>(
  deps: CompletionDeps,
  token: CancellationToken | undefined,
  request: (client: CLIProxyClient, signal: AbortSignal) => Promise<T>,
): Promise<T | undefined> {
  await deps.connection.ensureReady()
  const apiKey = await deps.credentials.get()
  if (apiKey === undefined)
    throw LanguageModelError.NoPermissions('Configure a CLIProxyAPI API key first.')

  if (token?.isCancellationRequested)
    return undefined
  const controller = new AbortController()
  const cancellation = token?.onCancellationRequested(() => controller.abort())

  try {
    const client = new CLIProxyClient(deps.connection.baseUrl(), apiKey)
    return await request(client, controller.signal)
  }
  catch (error) {
    if (token?.isCancellationRequested)
      return undefined
    if (isProxyCredentialRejection(error))
      deps.onCredentialsRejected()
    if (isUpstreamSignInRequired(error))
      deps.onSignInRequired()
    throw mapProviderError(error)
  }
  finally {
    cancellation?.dispose()
  }
}

function mapProviderError(error: unknown): Error {
  if (error instanceof ProxyHttpError) {
    if (error.status === 401 || error.status === 403)
      return LanguageModelError.NoPermissions(error.message)
    if (error.status === 404)
      return LanguageModelError.NotFound(error.message)
    // Proposed `languageModelRateLimit`, exposed without a proposal check; older VS Code lacks it.
    const proposed = LanguageModelError as { RateLimited?: (message: string, retryAfter?: number) => Error }
    if (error.status === 429)
      return proposed.RateLimited?.(error.message, error.retryAfterMs) ?? LanguageModelError.Blocked(error.message)
  }
  return error instanceof Error
    ? error
    : new Error(String(error))
}
