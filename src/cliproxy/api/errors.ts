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

export class ContextOverflowError extends Error {}

export function isContextOverflow(code: unknown, message: string): boolean {
  return code === 'context_length_exceeded' || code === 'context_too_large' || /^prompt is too long\b/i.test(message)
}

export function isUpstreamSignInRequired(error: unknown): error is ProxyHttpError {
  return error instanceof ProxyHttpError && error.code === 'upstream_authentication_required'
}

export function isProxyCredentialRejection(error: unknown): error is ProxyHttpError {
  return error instanceof ProxyHttpError && error.status === 401 && !isUpstreamSignInRequired(error)
}
