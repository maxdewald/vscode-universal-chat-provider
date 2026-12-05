export class ProxyHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs?: number,
    readonly code?: string,
  ) {
    super(message)
  }
}

// CLIProxyAPI tags a signed-in account whose sign-in expired; the proxy API key itself is fine.
export function isUpstreamSignInRequired(error: unknown): error is ProxyHttpError {
  return error instanceof ProxyHttpError && error.code === 'upstream_authentication_required'
}

export function isProxyCredentialRejection(error: unknown): error is ProxyHttpError {
  return error instanceof ProxyHttpError && error.status === 401 && !isUpstreamSignInRequired(error)
}
