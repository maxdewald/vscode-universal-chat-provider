export interface ModelListChange {
  added: readonly string[]
  removed: readonly string[]
}

export interface ProxyConnection {
  ensureReady: () => Promise<void>
  baseUrl: () => string
  acquireRequest: () => Promise<() => void>
}
