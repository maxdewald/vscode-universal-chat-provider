import type { ExtensionContext } from 'vscode'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { ManagementClient } from '@src/cliproxy/api/management-client'
import { ServerController } from '@src/cliproxy/controller'
import { resolveAsset } from '@src/cliproxy/managed/binary'
import { managedPaths } from '@src/cliproxy/managed/config'
import { claimLease } from '@src/cliproxy/managed/leases'
import { OPENAI_COMPATIBILITY_SECRET } from '@src/cliproxy/managed/openai-compatibility-store'
import { ManagedServer } from '@src/cliproxy/managed/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import { useChildProcesses } from '../support/process'
import { useTempDirectories } from '../support/temp'
import { createExtensionContext, resetVSCodeMock, vscodeMock, window, workspace } from '../support/vscode'

const makeTempDirectory = useTempDirectories()
const { spawnPersistentNodeProcess } = useChildProcesses()

function publishedRelease(version: string): object {
  return {
    tag_name: `v${version}`,
    assets: [{ name: 'checksums.txt' }, { name: resolveAsset(process.platform, process.arch, version).assetName }],
  }
}

describe('server controller lifecycle', () => {
  let root: string

  beforeEach(async () => {
    resetVSCodeMock()
    vscodeMock.settings.set('universalChatProvider.server.updatePolicy', 'manual')
    root = await makeTempDirectory('ucp-controller-')
    vi.spyOn(ManagedServer.prototype, 'ensureRunning').mockResolvedValue()
    vi.spyOn(ManagedServer.prototype, 'restart').mockResolvedValue()
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('claims a lease on start and stops the sidecar when the last window closes', async () => {
    const shutdown = vi.spyOn(ManagedServer.prototype, 'shutdown').mockReturnValue()
    const dispose = vi.spyOn(ManagedServer.prototype, 'dispose').mockReturnValue()
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.ensureReady()
    expect(await readdir(managedPaths(root).leaseDir)).toEqual([String(process.pid)])

    controller.dispose()
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(dispose).not.toHaveBeenCalled()
  })

  it('leaves the sidecar running when another window still holds a lease', async () => {
    const shutdown = vi.spyOn(ManagedServer.prototype, 'shutdown').mockReturnValue()
    const dispose = vi.spyOn(ManagedServer.prototype, 'dispose').mockReturnValue()
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    await controller.ensureReady()

    claimLease(managedPaths(root).leaseDir, spawnPersistentNodeProcess().pid)

    controller.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(shutdown).not.toHaveBeenCalled()
  })

  it('prompts before a startup update when suggestUpdates is selected', async () => {
    vscodeMock.settings.set('universalChatProvider.server.updatePolicy', 'suggestUpdates')
    vi.spyOn(ManagedServer.prototype, 'installedVersion').mockReturnValue('8.0.3')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json([publishedRelease('8.0.9')])))
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.ensureReady()
    await vi.waitFor(() => {
      expect(vscodeMock.output.appendLine).not.toHaveBeenCalledWith(expect.stringContaining('update check failed'))
      expect(vscodeMock.settings.get('universalChatProvider.server.updatePolicy')).toBe('suggestUpdates')
    })

    const { window } = await import('../support/vscode')
    await vi.waitFor(() => expect(window.showInformationMessage).toHaveBeenCalledWith(
      'CLIProxyAPI 8.0.9 is available (you\'re on 8.0.3).',
      'Update',
      'Not Now',
    ))
  })

  it('offers an installed Antigravity plugin update and shows the plugin version', async () => {
    vscodeMock.settings.set('universalChatProvider.server.updatePolicy', 'suggestUpdates')
    window.showInformationMessage.mockImplementation(async message => message === 'Antigravity plugin 0.7.1-acp.2 is available (you\'re on 0.7.1-acp.1).' ? 'Update' : undefined)
    await mkdir(join(root, 'plugins'), { recursive: true })
    await writeFile(join(root, 'plugins', 'version'), '0.7.1-acp.1')
    vi.spyOn(ManagedServer.prototype, 'installedVersion').mockReturnValue('99.0.0')
    vi.stubGlobal('fetch', vi.fn(async (request: Request) => Response.json(request.url.endsWith('/releases/latest') ? { tag_name: 'v0.7.1-acp.2' } : [])))
    const downloadAgyPlugin = vi.spyOn(ManagedServer.prototype, 'downloadAgyPlugin').mockResolvedValue()
    const restart = vi.spyOn(ManagedServer.prototype, 'restart').mockResolvedValue()
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.ensureReady()

    await vi.waitFor(() => expect(window.showInformationMessage).toHaveBeenCalledWith(
      'Antigravity plugin updated to 0.7.1-acp.2.',
    ))
    expect(downloadAgyPlugin).toHaveBeenCalledWith('0.7.1-acp.2')
    expect(restart).toHaveBeenCalledWith('plugin update', undefined)
    expect(await controller.statusSnapshot()).toMatchObject({ pluginVersion: '0.7.1-acp.1' })
    controller.dispose()
  })

  it('updates automatically when updates are automatic', async () => {
    vscodeMock.settings.set('universalChatProvider.server.updatePolicy', 'automatic')
    vi.spyOn(ManagedServer.prototype, 'installedVersion').mockReturnValue('8.0.3')
    const downloadBinary = vi.spyOn(ManagedServer.prototype, 'downloadBinary').mockResolvedValue('8.1.0')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json([publishedRelease('8.1.0')])))
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.ensureReady()

    await vi.waitFor(() => expect(downloadBinary).toHaveBeenCalledWith('8.1.0'))
    expect(window.showWarningMessage).not.toHaveBeenCalled()
    controller.dispose()
  })

  it.each(['manual', 'suggestUpdates'])('replaces an unsupported installed version without asking under %s', async (policy) => {
    vscodeMock.settings.set('universalChatProvider.server.updatePolicy', policy)
    vi.spyOn(ManagedServer.prototype, 'installedVersion').mockReturnValue('7.3.20')
    const downloadBinary = vi.spyOn(ManagedServer.prototype, 'downloadBinary').mockResolvedValue('8.0.3')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.ensureReady()

    await vi.waitFor(() => expect(downloadBinary).toHaveBeenCalledOnce())
    expect(window.showInformationMessage).not.toHaveBeenCalledWith(expect.stringContaining('is available'), 'Update', 'Not Now')
    controller.dispose()
  })

  it('keeps a manually configured version', async () => {
    vscodeMock.settings.set('universalChatProvider.server.version', '8.1.0')
    const downloadBinary = vi.spyOn(ManagedServer.prototype, 'downloadBinary').mockResolvedValue('8.1.0')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.updateBinary()

    expect(downloadBinary).toHaveBeenCalledWith('8.1.0')
    controller.dispose()
  })

  it.each([
    ['7.3.20', 'manual', true],
    ['8.0.3', 'manual', false],
    ['latest', 'manual', false],
    ['7.3.20', 'automatic', false],
  ])('warns when pinning %s under %s: %s', async (version, policy, warns) => {
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    vscodeMock.settings.set('universalChatProvider.server.updatePolicy', policy)
    vscodeMock.settings.set('universalChatProvider.server.version', version)
    const configurationListener = workspace.onDidChangeConfiguration.mock.calls.at(-1)?.[0]

    configurationListener?.({ affectsConfiguration: section => section === 'universalChatProvider.server.version' })

    expect(window.showWarningMessage).toHaveBeenCalledTimes(warns ? 1 : 0)
    if (warns) {
      expect(window.showWarningMessage).toHaveBeenCalledWith(
        'CLIProxyAPI 7.3.20 is not supported. This extension requires CLIProxyAPI 8.0.3 or newer; pin a newer version or use latest.',
      )
    }
    controller.dispose()
  })

  it('uses latest when manual mode has no pinned version', async () => {
    vscodeMock.settings.set('universalChatProvider.server.version', '')
    const downloadBinary = vi.spyOn(ManagedServer.prototype, 'downloadBinary').mockResolvedValue('8.0.0')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.updateBinary()

    expect(downloadBinary).toHaveBeenCalledWith('latest')
    controller.dispose()
  })

  it('requests the latest version from the update command', async () => {
    vscodeMock.settings.set('universalChatProvider.server.updatePolicy', 'automatic')
    const downloadBinary = vi.spyOn(ManagedServer.prototype, 'downloadBinary').mockResolvedValue('8.0.0')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.updateBinary()

    expect(downloadBinary).toHaveBeenCalledWith('latest')
    controller.dispose()
  })

  it('restarts on a downloaded binary update right away', async () => {
    vscodeMock.settings.set('universalChatProvider.server.version', '8.1.0')
    const downloadBinary = vi.spyOn(ManagedServer.prototype, 'downloadBinary').mockResolvedValue('8.1.0')
    const restart = vi.spyOn(ManagedServer.prototype, 'restart')
    vi.spyOn(ManagedServer.prototype, 'installedVersion').mockReturnValue('8.0.3')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.updateBinary()

    expect(downloadBinary).toHaveBeenCalledWith('8.1.0')
    expect(restart).toHaveBeenCalledWith('binary update', '8.1.0')
    expect(window.showInformationMessage).toHaveBeenCalledWith('CLIProxyAPI updated to 8.1.0.')
    controller.dispose()
  })

  it('writes the upstream proxy from extra YAML to managed config', async () => {
    vscodeMock.settings.set('universalChatProvider.server.extraConfig', 'requests:\n  proxy-url: http://127.0.0.1:7890')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.ensureReady()

    const config = parse(await readFile(managedPaths(root).configPath, 'utf8')) as Record<string, unknown>
    expect(config['requests']).toEqual({ 'proxy-url': 'http://127.0.0.1:7890' })
    controller.dispose()
  })

  it('writes full request logging to managed config at the highest debug level', async () => {
    vscodeMock.settings.set('universalChatProvider.debugLevel', 'requestLogging')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.ensureReady()

    const config = parse(await readFile(managedPaths(root).configPath, 'utf8')) as Record<string, unknown>
    expect(config['observability']).toMatchObject({ logs: { 'debug': true, 'request-log': true } })
    controller.dispose()
  })

  it('removes expired request logs while debug logging is off', async () => {
    const logDir = join(managedPaths(root).authDir, 'logs')
    const expired = 'v1-responses-2000-01-01T000000-expired.log'
    await mkdir(logDir, { recursive: true })
    await writeFile(join(logDir, expired), 'expired payload')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.ensureReady()

    await vi.waitFor(async () => expect(await readdir(logDir)).not.toContain(expired))
    controller.dispose()
  })

  it('generates managed config from persisted openai-compatible providers', async () => {
    const providers = [{
      'name': 'openrouter.ai',
      'base-url': 'https://openrouter.ai/api/v1',
      'keys': [{ 'api-key': 'sk-or' }],
      'models': [{ name: 'gpt-5.5', alias: 'openrouter.ai/gpt-5.5' }],
    }]
    const secrets = new Map([[OPENAI_COMPATIBILITY_SECRET, JSON.stringify(providers)]])
    const controller = new ServerController(
      createExtensionContext({ globalStoragePath: root, secrets }),
      vscodeMock.output as never,
      vscodeMock.output as never,
    )

    await controller.ensureReady()

    const config = parse(await readFile(managedPaths(root).configPath, 'utf8')) as Record<string, unknown>
    expect(config['api-keys']).toEqual({
      'openai-compatibility': [{ ...providers[0], headers: { 'x-session-id': '$CPA-SESSION-ID' } }],
    })
    controller.dispose()
  })

  it.each([
    ['universalChatProvider.server.extraConfig', 'routing:\n  strategy: fill-first', (config: Record<string, unknown>) => expect(config['routing']).toMatchObject({ strategy: 'fill-first' })],
    ['universalChatProvider.debugLevel', 'requestLogging', (config: Record<string, unknown>) => expect(config['observability']).toMatchObject({ logs: { 'request-log': true } })],
  ] as const)('hot-reloads the managed config without restarting after a change to %s', async (changedSetting, value, check) => {
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    await controller.ensureReady()
    vi.spyOn(ManagedServer.prototype, 'baseUrl').mockReturnValue('http://127.0.0.1:8317')
    Object.assign((controller as unknown as { server: ManagedServer }).server, { port: 8317 })
    const restart = vi.spyOn(ManagedServer.prototype, 'restart')
    vscodeMock.settings.set(changedSetting, value)
    const configurationListener = workspace.onDidChangeConfiguration.mock.calls.at(-1)?.[0]

    configurationListener?.({ affectsConfiguration: section => section === changedSetting })

    await vi.waitFor(async () => check(parse(await readFile(managedPaths(root).configPath, 'utf8')) as Record<string, unknown>))
    expect(restart).not.toHaveBeenCalled()
    expect(window.showWarningMessage).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('does not manually restart with invalid extra YAML', async () => {
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    await controller.ensureReady()
    const restart = vi.spyOn(ManagedServer.prototype, 'restart')
    vscodeMock.settings.set('universalChatProvider.server.extraConfig', '- invalid')
    window.showWarningMessage.mockResolvedValueOnce('Restart')

    await controller.restartServer()

    expect(restart).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('keeps the running config when changed extra YAML is invalid', async () => {
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    await controller.ensureReady()
    vi.spyOn(ManagedServer.prototype, 'baseUrl').mockReturnValue('http://127.0.0.1:8317')
    Object.assign((controller as unknown as { server: ManagedServer }).server, { port: 8317 })
    const before = await readFile(managedPaths(root).configPath, 'utf8')
    vscodeMock.settings.set('universalChatProvider.server.extraConfig', '- invalid')
    const configurationListener = workspace.onDidChangeConfiguration.mock.calls.at(-1)?.[0]

    configurationListener?.({ affectsConfiguration: section => section === 'universalChatProvider.server.extraConfig' })

    await vi.waitFor(() => expect(window.showErrorMessage).toHaveBeenCalled())
    await expect(readFile(managedPaths(root).configPath, 'utf8')).resolves.toBe(before)
    controller.dispose()
  })

  it('refreshes models once after restart completes', async () => {
    const restart = vi.spyOn(ManagedServer.prototype, 'restart').mockResolvedValue()
    const refresh = vi.fn(async () => {})
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    controller.setRefreshListener(refresh)
    window.showWarningMessage.mockResolvedValueOnce('Restart')

    await controller.restartServer()
    expect(restart).toHaveBeenCalledWith('manual command', undefined)
    expect(refresh).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('does not restart the shared server without confirmation', async () => {
    const restart = vi.spyOn(ManagedServer.prototype, 'restart')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    await controller.restartServer()

    expect(window.showWarningMessage).toHaveBeenCalledWith(
      'Restart the shared managed CLIProxyAPI server? Active requests in any VS Code window will be interrupted.',
      { modal: true },
      'Restart',
    )
    expect(restart).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('awaits one model refresh after an account change', async () => {
    let releaseRefresh!: () => void
    const refresh = vi.fn(async () => new Promise<void>(resolve => releaseRefresh = resolve))
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    controller.setRefreshListener(refresh)
    const accounts = (controller as unknown as { accounts: { deps: { onAccountsChanged: () => Promise<void> } } }).accounts

    const changed = accounts.deps.onAccountsChanged()
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    let completed = false
    void changed.then(() => completed = true)
    await Promise.resolve()
    expect(completed).toBe(false)

    releaseRefresh()
    await changed
    expect(completed).toBe(true)
    controller.dispose()
  })

  it.each(['startup', 'restart'])('refreshes again when Antigravity models load after %s', async (operation) => {
    vi.useFakeTimers()
    const refresh = vi.fn(async () => {})
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    controller.setRefreshListener(refresh)
    vi.spyOn(ManagedServer.prototype, 'baseUrl').mockReturnValue('http://127.0.0.1:1')
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([{ name: 'antigravity.json', type: 'agy' }])
    const models = vi.spyOn(ManagementClient.prototype, 'listAuthFileModels')
      .mockResolvedValueOnce([])
      .mockResolvedValue(['gemini-4-neon'])

    if (operation === 'restart') {
      window.showWarningMessage.mockResolvedValueOnce('Restart')
      await controller.restartServer()
    }
    else {
      await controller.ensureReady()
    }
    const immediateRefreshes = operation === 'restart' ? 1 : 0
    expect(refresh).toHaveBeenCalledTimes(immediateRefreshes)
    await vi.advanceTimersByTimeAsync(500)
    expect(refresh).toHaveBeenCalledTimes(immediateRefreshes + 1)
    expect(models).toHaveBeenCalledWith('antigravity.json')
    controller.dispose()
  })

  it('l', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-30T12:00:00Z') })
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    controller.setQuotaListener(vi.fn())
    vi.spyOn(controller as unknown as { managementForStatus: () => Promise<{ baseUrl: string, key: string }> }, 'managementForStatus')
      .mockResolvedValue({ baseUrl: 'http://127.0.0.1:1', key: 'secret' })
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([
      { name: 'codex.json', provider: 'codex', auth_index: 'c1' },
      { name: 'claude.json', provider: 'claude', auth_index: 'a1' },
    ])
    const callAs = vi.spyOn(ManagementClient.prototype, 'callAs').mockResolvedValue(JSON.stringify({ rate_limit: {} }))

    await controller.refreshQuotas()
    expect(callAs).toHaveBeenCalledTimes(2)

    await controller.refreshQuotas()
    expect(callAs).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(15 * 60_000)
    await controller.refreshQuotas()
    expect(callAs).toHaveBeenCalledTimes(4)
    controller.dispose()
  })

  it('skips quota refreshes inside minIntervalMs, including overlapping ones', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-30T12:00:00Z') })
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    controller.setQuotaListener(vi.fn())
    vi.spyOn(controller as unknown as { managementForStatus: () => Promise<{ baseUrl: string, key: string }> }, 'managementForStatus')
      .mockResolvedValue({ baseUrl: 'http://127.0.0.1:1', key: 'secret' })
    const listAuthFilesRaw = vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([])

    await Promise.all([controller.refreshQuotas(60_000), controller.refreshQuotas(60_000)])
    expect(listAuthFilesRaw).toHaveBeenCalledTimes(1)

    await controller.refreshQuotas(60_000)
    expect(listAuthFilesRaw).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(60_000)
    await controller.refreshQuotas(60_000)
    expect(listAuthFilesRaw).toHaveBeenCalledTimes(2)

    await controller.refreshQuotas()
    expect(listAuthFilesRaw).toHaveBeenCalledTimes(3)
    controller.dispose()
  })

  it('checks for legacy Antigravity accounts once even when none exist', async () => {
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    vi.spyOn(controller as unknown as { currentManagement: () => { baseUrl: string, key: string } }, 'currentManagement')
      .mockReturnValue({ baseUrl: 'http://127.0.0.1:1', key: 'secret' })
    const listAuthFilesRaw = vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([
      { name: 'codex.json', provider: 'codex' },
    ])
    const accounts = (controller as unknown as { accounts: { maybeWarnLegacyAntigravity: () => Promise<void> } }).accounts

    await Promise.all([accounts.maybeWarnLegacyAntigravity(), accounts.maybeWarnLegacyAntigravity()])
    await accounts.maybeWarnLegacyAntigravity()

    expect(listAuthFilesRaw).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('force-refreshes only Codex credentials', async () => {
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    vi.spyOn(controller as unknown as { managementForStatus: () => Promise<{ baseUrl: string, key: string }> }, 'managementForStatus')
      .mockResolvedValue({ baseUrl: 'http://127.0.0.1:1', key: 'secret' })
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([
      { name: 'codex.json', provider: 'codex' },
      { name: 'claude.json', provider: 'claude' },
    ])
    const refresh = vi.spyOn(ManagementClient.prototype, 'refreshAuthFile').mockResolvedValue()

    await expect(controller.refreshCodexCredentials()).resolves.toBe(true)
    expect(refresh).toHaveBeenCalledExactlyOnceWith('codex.json')
    controller.dispose()
  })

  it('asks an account that must sign in again to re-authenticate in place, once per dismissal', async () => {
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    vi.spyOn(controller as unknown as { managementForStatus: () => Promise<{ baseUrl: string, key: string }> }, 'managementForStatus')
      .mockResolvedValue({ baseUrl: 'http://127.0.0.1:1', key: 'secret' })
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([
      { name: 'codex.json', provider: 'codex' },
      { name: 'claude.json', provider: 'claude', email: 'me@example.com', requires_sign_in: true },
    ])
    const accounts = (controller as unknown as { accounts: { login: (provider?: string, name?: string) => Promise<void> } }).accounts
    const login = vi.spyOn(accounts, 'login').mockResolvedValue()

    window.showWarningMessage.mockResolvedValueOnce(undefined)
    await controller.promptExpiredSignIns()
    await controller.promptExpiredSignIns()
    expect(window.showWarningMessage).toHaveBeenCalledTimes(1)
    expect(window.showWarningMessage).toHaveBeenCalledWith(
      'Your Anthropic Claude account me@example.com needs to sign in again.',
      expect.objectContaining({ modal: true }),
      'Sign In Again',
    )

    window.showWarningMessage.mockResolvedValueOnce('Sign In Again')
    await controller.promptExpiredSignIns(true)
    expect(login).toHaveBeenCalledExactlyOnceWith('claude', 'claude.json')
    controller.dispose()
  })

  it('refreshes all quota providers before a model becomes active', async () => {
    const listener = vi.fn()
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    controller.setQuotaListener(listener)
    vi.spyOn(controller as unknown as { managementForStatus: () => Promise<{ baseUrl: string, key: string }> }, 'managementForStatus')
      .mockResolvedValue({ baseUrl: 'http://127.0.0.1:1', key: 'secret' })
    vi.spyOn(ManagementClient.prototype, 'listAuthFilesRaw').mockResolvedValue([
      { name: 'codex.json', provider: 'codex', auth_index: 'c1' },
      { name: 'claude.json', provider: 'claude', auth_index: 'a1' },
    ])
    vi.spyOn(ManagementClient.prototype, 'callAs').mockResolvedValue(JSON.stringify({ rate_limit: {} }))

    await controller.refreshQuotas()

    expect(listener).toHaveBeenCalledWith([
      expect.objectContaining({ provider: 'codex' }),
      expect.objectContaining({ provider: 'claude' }),
    ])
    controller.dispose()
  })

  it('logs restart failures and offers both server log channels', async () => {
    const error = new Error('process ID is unavailable')
    vi.spyOn(ManagedServer.prototype, 'restart').mockRejectedValue(error)
    const { window } = await import('../support/vscode')
    window.showWarningMessage.mockResolvedValueOnce('Restart')
    window.showErrorMessage.mockResolvedValueOnce('Show Server Output')
    const providerOutput = { ...vscodeMock.output, appendLine: vi.fn(), show: vi.fn() }
    const serverOutput = { ...vscodeMock.output, show: vi.fn() }
    const controller = new ServerController(context(root), providerOutput as never, serverOutput as never)

    await controller.restartServer()
    await vi.waitFor(() => expect(serverOutput.show).toHaveBeenCalledWith(true))

    expect(providerOutput.appendLine).toHaveBeenCalledWith('Could not restart CLIProxyAPI: process ID is unavailable')
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      'Could not restart CLIProxyAPI: process ID is unavailable',
      'Show Logs',
      'Show Server Output',
    )
    expect(await controller.statusSnapshot()).toMatchObject({ status: 'error' })
  })
})

describe('server controller status snapshot', () => {
  let root: string

  beforeEach(async () => {
    resetVSCodeMock()
    root = await makeTempDirectory('ucp-status-')
    vi.spyOn(ManagedServer.prototype, 'ensureRunning').mockResolvedValue()
    vi.spyOn(ManagedServer.prototype, 'shutdown').mockReturnValue()
    vi.spyOn(ManagedServer.prototype, 'dispose').mockReturnValue()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
  })

  it('reports the managed server as running once it has started', async () => {
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    await controller.ensureReady()

    const snapshot = await controller.statusSnapshot()

    expect(snapshot).toMatchObject({ mode: 'managed', status: 'running' })
    expect(snapshot.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  })

  it('reports an unexpected managed server exit', async () => {
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)
    await controller.ensureReady()
    const server = (controller as unknown as { server: ManagedServer }).server
    const onUnexpectedExit = (server as unknown as { deps: { onUnexpectedExit: () => void } }).deps.onUnexpectedExit

    onUnexpectedExit()

    expect(await controller.statusSnapshot()).toMatchObject({ mode: 'managed', status: 'error' })
  })

  it('reports external mode and skips the account probe when no server answers', async () => {
    vscodeMock.settings.set('universalChatProvider.server.mode', 'external')
    vscodeMock.settings.set('universalChatProvider.baseUrl', 'http://127.0.0.1:9')
    vscodeMock.settings.set('universalChatProvider.server.managementKey', 'mgmt-secret')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    const snapshot = await controller.statusSnapshot()

    expect(snapshot).toMatchObject({ mode: 'external', status: 'external', baseUrl: 'http://127.0.0.1:9' })
    expect(snapshot.accounts).toBeUndefined()
  })

  it.each([
    { configured: ' external-secret ', expected: 'external-secret' },
    { configured: ' ', expected: undefined },
    { configured: '', expected: undefined },
  ])('resolves the external management key with $configured', async ({ configured, expected }) => {
    vscodeMock.settings.set('universalChatProvider.server.mode', 'external')
    vscodeMock.settings.set('universalChatProvider.server.managementKey', configured)
    vscodeMock.secrets.set('universalChatProvider.managementKey', 'managed-secret')
    const controller = new ServerController(context(root), vscodeMock.output as never, vscodeMock.output as never)

    const key = (controller as unknown as { externalManagementKey: () => string | undefined }).externalManagementKey()

    expect(key).toBe(expected)
    expect(vscodeMock.secrets.get('universalChatProvider.managementKey')).toBe('managed-secret')
    controller.dispose()
  })
})

function context(root: string): ExtensionContext {
  return createExtensionContext({ globalStoragePath: root })
}
