import type { ProxyRequestBody } from '@src/chat/requests/request-builder'
import type { StreamCallbacks } from '@src/cliproxy/api/proxy-client'
import type { CredentialStore } from '@src/cliproxy/configuration/credentials'
import type { ProxyConnection } from '@src/cliproxy/connection'
import type { CancellationToken } from 'vscode'
import { ContextOverflowError, isContextOverflow, isProxyCredentialRejection, isUpstreamSignInRequired, ProxyHttpError } from '@src/cliproxy/api/errors'
import { CLIProxyClient } from '@src/cliproxy/api/proxy-client'
import { LanguageModelError } from 'vscode'

export interface CompletionDeps {
  connection: ProxyConnection
  credentials: CredentialStore
  onCredentialsRejected: () => void
  onSignInRequired: () => void
}

// Neither CLIProxyAPI model list advertises /responses/compact. The agy plugin is not the built-in Antigravity executor.
const COMPACT_OWNERS = new Set([
  'openai',
  'anthropic',
  'antigravity',
  'xai',
])

export async function streamCompletion(
  deps: CompletionDeps,
  body: ProxyRequestBody,
  callbacks: StreamCallbacks,
  token?: CancellationToken,
  foregroundOwner?: string,
): Promise<void> {
  await deps.connection.ensureReady()
  const apiKey = await deps.credentials.get()
  if (apiKey === undefined)
    throw LanguageModelError.NoPermissions('Configure a CLIProxyAPI API key first.')

  const controller = new AbortController()
  const cancellation = token?.onCancellationRequested(() => controller.abort())

  try {
    const client = new CLIProxyClient(deps.connection.baseUrl(), apiKey)
    const { signal } = controller
    try {
      await client.streamResponse(body, callbacks, signal)
    }
    catch (error) {
      if (signal.aborted || !canCompact(foregroundOwner, error))
        throw error
      const input = await compactHistory(client, body, signal)
      if (!input || signal.aborted)
        throw error
      await client.streamResponse({ ...body, input }, callbacks, signal)
    }
  }
  catch (error) {
    if (token?.isCancellationRequested)
      return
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

function canCompact(owner: string | undefined, error: unknown): boolean {
  if (owner === undefined || !COMPACT_OWNERS.has(owner.toLowerCase()))
    return false
  return error instanceof ContextOverflowError
    || (error instanceof ProxyHttpError && [400, 413, 422].includes(error.status) && isContextOverflow(error.code, error.message))
}

async function compactHistory(client: CLIProxyClient, { model, input }: ProxyRequestBody, signal: AbortSignal): Promise<ProxyRequestBody['input'] | undefined> {
  // The full prompt already overflowed. Leave instructions and the active turn out of the compact request.
  const start = input.findLastIndex(item => item['role'] === 'system') + 1
  const end = input.findLastIndex(item => item['role'] === 'user')
  if (end <= start)
    return undefined
  const history = input.slice(start, end)
  if (!history.some(item => item['role'] === 'assistant' || item['type'] === 'function_call'))
    return undefined
  const turn = input.slice(end)
  const calls = new Set(history.filter(item => item['type'] === 'function_call').map(item => item['call_id']))
  if (turn.some(item => item['type'] === 'function_call_output' && calls.has(item['call_id'])))
    return undefined

  const compacted = await client.compact(model, history, signal).catch(() => undefined)
  return compacted && [
    ...input.slice(0, start),
    ...compacted,
    ...turn,
  ]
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
