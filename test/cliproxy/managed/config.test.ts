import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildManagedConfig, configuredPort, DEFAULT_PORT, generateSecret, managedPaths, parseExtraConfig } from '@src/cliproxy/managed/config'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { useTempDirectories } from '../../support/temp'

const makeTempDirectory = useTempDirectories()

describe('managed config', () => {
  it('derives all managed paths from a root directory', () => {
    const paths = managedPaths('/tmp/store')
    expect(paths).toEqual({
      root: '/tmp/store',
      binDir: join('/tmp/store', 'bin'),
      authDir: join('/tmp/store', 'auth'),
      configPath: join('/tmp/store', 'config.yaml'),
      logPath: join('/tmp/store', 'cliproxy.log'),
      leaseDir: join('/tmp/store', 'leases'),
      operationLockPath: join('/tmp/store', 'operation.lock'),
      pidPath: join('/tmp/store', 'server.pid'),
    })
  })

  it('builds a config the server can parse with localhost-only management', () => {
    const yaml = buildManagedConfig({
      host: '127.0.0.1',
      port: 8317,
      apiKey: 'proxy-key',
      managementKey: 'mgmt-key',
      authDir: '/tmp/store/auth',
    })
    expect(parse(yaml)).toEqual({
      'config-version': 8,
      'server': { host: '127.0.0.1', port: 8317 },
      'management': { 'allow-remote': false, 'secret-key': 'mgmt-key' },
      'access': {
        'api-keys': ['proxy-key'],
      },
      'oauth': { 'auth-dir': '/tmp/store/auth' },
      'multimedia': { 'disable-image-generation': 'passthrough' },
      'routing': {
        'strategy': 'round-robin',
        'session-affinity': true,
        'force-model-prefix': true,
        'retry': { 'request-retry': 3, 'max-retry-interval': 30 },
        'cooldown': { 'transient-error-cooldown-seconds': -1 },
      },
      'upstream': {
        codex: { 'upstream-request-compression': true },
        claude: { 'upstream-request-compression': true },
      },
      'observability': {
        logs: { 'debug': false, 'logging-to-file': false, 'request-log': false },
      },
    })
  })

  it('includes a proxy URL from extra config', () => {
    const yaml = buildManagedConfig({
      host: '127.0.0.1',
      port: 8317,
      apiKey: 'proxy-key',
      managementKey: 'mgmt-key',
      authDir: '/tmp/store/auth',
      extraConfig: 'requests:\n  proxy-url: http://127.0.0.1:7890',
    })

    expect(parse(yaml)).toMatchObject({
      requests: { 'proxy-url': 'http://127.0.0.1:7890' },
    })
  })

  it('applies session defaults to restored providers before extra config overrides', () => {
    const providers = [
      { 'name': 'zen', 'base-url': 'https://opencode.ai/zen/v1' },
      {
        'name': 'router',
        'base-url': 'https://openrouter.ai/api/v1',
        'headers': { 'X-Session-ID': '' },
      },
    ]
    const options = {
      host: '127.0.0.1',
      port: 8317,
      apiKey: 'proxy-key',
      managementKey: 'mgmt-key',
      authDir: '/tmp/store/auth',
      openAICompatibility: providers,
    }
    expect(parse(buildManagedConfig(options))).toMatchObject({
      'api-keys': {
        'openai-compatibility': [
          {
            ...providers[0],
            headers: { 'x-opencode-session': '$CPA-SESSION-ID' },
          },
          providers[1],
        ],
      },
    })
    expect(providers[0]).not.toHaveProperty('headers')
    const extraConfig = 'api-keys:\n  openai-compatibility:\n    - name: manual\n      base-url: https://opencode.ai/zen/v1\n      headers:\n        x-opencode-session: custom-session'
    const config = parse(buildManagedConfig({ ...options, extraConfig })) as Record<string, unknown>
    const extra = parse(extraConfig) as Record<string, unknown>
    expect(config['api-keys']).toEqual(extra['api-keys'])
  })

  it('deep merges extra YAML with unrestricted overrides and array replacement', () => {
    const config = parse(buildManagedConfig({
      host: '127.0.0.1',
      port: 8317,
      apiKey: 'proxy-key',
      managementKey: 'mgmt-key',
      authDir: '/tmp/store/auth',
      extraConfig: 'server:\n  port: 9000\nrouting:\n  strategy: fill-first\n  retry:\n    request-retry: 0\naccess:\n  api-keys: [custom-key]\nmanagement:\n  secret-key: custom-secret\nrequests:\n  proxy-url: null\ncustom: true',
    })) as Record<string, unknown>
    expect(config).toMatchObject({
      server: { host: '127.0.0.1', port: 9000 },
      routing: {
        'strategy': 'fill-first',
        'session-affinity': true,
        'force-model-prefix': true,
        'retry': { 'request-retry': 0, 'max-retry-interval': 30 },
      },
      access: {
        'api-keys': ['custom-key'],
      },
      management: { 'allow-remote': false, 'secret-key': 'custom-secret' },
      requests: { 'proxy-url': null },
      custom: true,
    })
  })

  it('reads the shared server port back from the config the server rewrote', async () => {
    const directory = await makeTempDirectory('ucp-port-')
    const configPath = join(directory, 'config.yaml')
    expect(configuredPort(configPath)).toBe(DEFAULT_PORT)
    await writeFile(configPath, 'server:\n  port: "8317"\n')
    expect(configuredPort(configPath)).toBe(DEFAULT_PORT)
    await writeFile(configPath, 'server:\n  host: 127.0.0.1\n  port: 49234\n  server-id: abc\n')
    expect(configuredPort(configPath)).toBe(49234)
  })

  it.each(['', '  ', '# proxy-url: http://127.0.0.1:7890\n# request-retry: 3'])(
    'treats empty or commented extra config as no overrides: %s',
    source => expect(parseExtraConfig(source)).toEqual({}),
  )

  it.each(['[invalid', '- item', 'null', 'true'])(
    'rejects invalid extra config: %s',
    source => expect(() => parseExtraConfig(source)).toThrow('server.extraConfig'),
  )

  it('generates unique random 32-byte hex secrets', () => {
    const a = generateSecret()
    const b = generateSecret()
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(a).not.toBe(b)
  })
})
