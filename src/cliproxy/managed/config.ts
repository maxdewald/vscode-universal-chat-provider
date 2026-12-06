import type { OpenAICompatibilityProvider } from '@src/cliproxy/api/management-client'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { withSessionHeaderDefaults } from '@src/cliproxy/accounts/openai-compat-endpoint'
import { merge } from 'moderndash'
import { isMap, parseDocument, stringify } from 'yaml'

export const DEFAULT_PORT = 8317
export const DEFAULT_HOST = '127.0.0.1'

export interface ManagedPaths {
  root: string
  binDir: string
  authDir: string
  configPath: string
  logPath: string
  leaseDir: string
  operationLockPath: string
  pidPath: string
}

export function managedPaths(root: string): ManagedPaths {
  return {
    root,
    binDir: join(root, 'bin'),
    authDir: join(root, 'auth'),
    configPath: join(root, 'config.yaml'),
    logPath: join(root, 'cliproxy.log'),
    leaseDir: join(root, 'leases'),
    operationLockPath: join(root, 'operation.lock'),
    pidPath: join(root, 'server.pid'),
  }
}

export function generateSecret(): string {
  return randomBytes(32).toString('hex')
}

export interface ManagedConfigOptions {
  host: string
  port: number
  apiKey: string
  managementKey: string
  authDir: string
  openAICompatibility?: OpenAICompatibilityProvider[]
  plugins?: Record<string, unknown> | undefined
  requestLogging?: boolean
  extraConfig?: string
}

export function buildManagedConfig(options: ManagedConfigOptions): string {
  const config: Record<string, unknown> = {
    'config-version': 8,
    'server': { host: options.host, port: options.port },
    'management': { 'allow-remote': false, 'secret-key': options.managementKey },
    'access': { 'api-keys': [options.apiKey] },
    'oauth': { 'auth-dir': options.authDir },
    'routing': {
      'strategy': 'round-robin',
      'session-affinity': true,
      'force-model-prefix': true,
      'retry': { 'request-retry': 3, 'max-retry-interval': 30 },
      'cooldown': { 'transient-error-cooldown-seconds': -1 },
    },
    'upstream': {
      codex: { 'upstream-request-compression': true },
    },
    'observability': {
      logs: {
        'debug': options.requestLogging ?? false,
        'logging-to-file': false,
        'request-log': options.requestLogging ?? false,
      },
    },
  }
  if (options.openAICompatibility !== undefined && options.openAICompatibility.length > 0)
    config['api-keys'] = { 'openai-compatibility': options.openAICompatibility.map(withSessionHeaderDefaults) }
  if (options.plugins !== undefined)
    config['plugins'] = options.plugins
  return stringify(merge(config, parseExtraConfig(options.extraConfig ?? '')))
}

// The port lives in the shared config file, not per-profile state, so every profile finds the same server.
export function readConfiguredPort(configPath: string): number | undefined {
  try {
    const port = (parseDocument(readFileSync(configPath, 'utf8')).toJS() as { server?: { port?: unknown } } | null)?.server?.port
    return typeof port === 'number' ? port : undefined
  }
  catch {
    return undefined
  }
}

export function parseExtraConfig(source: string): Record<string, unknown> {
  if (source.trim().length === 0)
    return {}
  const document = parseDocument(source, { stringKeys: true, prettyErrors: false })
  if (document.errors.length > 0)
    throw new Error(`Invalid server.extraConfig YAML: ${document.errors[0]!.message}`)
  if (document.contents === null)
    return {}
  if (!isMap(document.contents))
    throw new Error('server.extraConfig must contain a YAML mapping.')
  return document.toJS() as Record<string, unknown>
}
