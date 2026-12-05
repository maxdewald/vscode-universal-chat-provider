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

export function isUpstreamSignInRequired(error: unknown): error is ProxyHttpError {
  return error instanceof ProxyHttpError && error.code === 'upstream_authentication_required'
}

export function isProxyCredentialRejection(error: unknown): error is ProxyHttpError {
  return error instanceof ProxyHttpError && error.status === 401 && !isUpstreamSignInRequired(error)
}
