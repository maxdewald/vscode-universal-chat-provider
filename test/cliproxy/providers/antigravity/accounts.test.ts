import type { ManagementClient } from '@src/cliproxy/api/management-client'
import type { Mock } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AntigravityAccounts, waitForStartupModels } from '@src/cliproxy/providers/antigravity/accounts'
import { agyDirectories } from '@src/cliproxy/providers/antigravity/plugin'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTempDirectories } from '../../../support/temp'
import { createOutputChannelMock, resetVSCodeMock, window } from '../../../support/vscode'

const makeTempDirectory = useTempDirectories()

interface TerminalOptions { cwd: string, env: Record<string, string> }
const createTerminal = vi.fn<(options: TerminalOptions) => unknown>()
Object.assign(window, { createTerminal })

function storeAgyLogin(home: string, email: string): void {
  mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true })
  writeFileSync(join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), JSON.stringify({ id_token_email: email }))
}

function fakeTerminal(onOpen: (home: string) => void = () => {}): { dispose: Mock, exitStatus: { code: number } | undefined } {
  const terminal = {
    show: vi.fn(),
    dispose: vi.fn(),
    exitStatus: undefined as { code: number } | undefined,
  }
  createTerminal.mockImplementation((options) => {
    onOpen(options.cwd)
    return terminal
  })
  return terminal
}

describe('antigravity accounts', () => {
  let root: string
  let authDir: string
  let client: { [K in 'listAuthFilesRaw' | 'listAuthFileModels' | 'deleteAuthFile']: Mock<ManagementClient[K]> }
  let onAccountsChanged: Mock<() => Promise<void>>
  let accounts: AntigravityAccounts

  beforeEach(async () => {
    resetVSCodeMock()
    root = await makeTempDirectory('ucp-agy-accounts-')
    authDir = join(root, 'auth')
    await mkdir(authDir)
    await mkdir(agyDirectories(root).pluginDir, { recursive: true })
    await writeFile(join(agyDirectories(root).pluginDir, 'version'), '0.4.0')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ tag_name: 'v0.4.0' })))
    client = {
      listAuthFilesRaw: vi.fn<ManagementClient['listAuthFilesRaw']>().mockResolvedValue([]),
      listAuthFileModels: vi.fn<ManagementClient['listAuthFileModels']>().mockResolvedValue(['gemini-3.1-pro']),
      deleteAuthFile: vi.fn<ManagementClient['deleteAuthFile']>().mockResolvedValue(),
    }
    onAccountsChanged = vi.fn(async () => {})
    accounts = new AntigravityAccounts({
      managed: () => ({ root, authDir }),
      onAccountsChanged,
      output: createOutputChannelMock() as never,
    })
  })

  it('adds accounts only to the managed server', async () => {
    const external = new AntigravityAccounts({
      managed: () => undefined,
      onAccountsChanged,
      output: createOutputChannelMock() as never,
    })

    expect(await external.signIn(client as never)).toBeUndefined()

    expect(window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('can only be added to the managed server'))
    expect(createTerminal).not.toHaveBeenCalled()
  })

  it('registers the account once agy signs in and its models load', async () => {
    vi.useFakeTimers()
    const terminal = fakeTerminal()

    const signedIn = accounts.signIn(client as never)
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1))
    const { cwd: home, env } = createTerminal.mock.calls[0]![0]
    storeAgyLogin(home, 'me@example.com')
    await vi.advanceTimersByTimeAsync(1000)

    expect(await signedIn).toBe('Antigravity account me@example.com connected.')
    expect(env).toMatchObject({ HOME: home, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' })
    const [name] = await readdir(authDir)
    expect(JSON.parse(await readFile(join(authDir, name!), 'utf8'))).toMatchObject({ type: 'agy', email: 'me@example.com', home })
    expect(client.listAuthFileModels).toHaveBeenCalledWith(name)
    expect(onAccountsChanged).toHaveBeenCalledOnce()
    expect(terminal.dispose).toHaveBeenCalledOnce()
    await expect(stat(home)).resolves.toBeDefined()
  })

  it.each([
    [
      'agy exits without signing in',
      () => {
        fakeTerminal().exitStatus = { code: 1 }
      },
    ],
    [
      'the user cancels before agy finishes',
      () => {
        fakeTerminal(home => storeAgyLogin(home, 'me@example.com'))
        window.withProgress.mockImplementation(async (_options, task) => task({
          report: vi.fn(),
        }, { isCancellationRequested: true }))
      },
    ],
  ])('discards the new home when %s', async (_case, setup) => {
    setup()

    expect(await accounts.signIn(client as never)).toBeUndefined()

    expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('Antigravity sign-in did not complete.'))
    expect(await readdir(agyDirectories(root).accountsDir)).toEqual([])
    expect(await readdir(authDir)).toEqual([])
    expect(onAccountsChanged).not.toHaveBeenCalled()
  })

  it('keeps the account but warns when its models never load', async () => {
    vi.useFakeTimers()
    fakeTerminal(home => storeAgyLogin(home, 'me@example.com'))
    client.listAuthFileModels.mockRejectedValue(new Error('plugin starting'))

    const signedIn = accounts.signIn(client as never)
    await vi.waitFor(() => expect(client.listAuthFileModels).toHaveBeenCalled())
    await vi.advanceTimersByTimeAsync(40_000)

    expect(await signedIn).toBeUndefined()
    expect(window.showWarningMessage).toHaveBeenCalledWith('Antigravity account me@example.com was added, but its models did not load. Check Show Server Output.')
    expect(await readdir(authDir)).toHaveLength(1)
    expect(onAccountsChanged).toHaveBeenCalledOnce()
  })

  it('reports a plugin setup failure before opening a terminal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 })))

    expect(await accounts.signIn(client as never)).toBeUndefined()

    expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/^Could not set up Antigravity: /))
    expect(createTerminal).not.toHaveBeenCalled()
  })

  it('deletes the account home together with a managed account', async () => {
    const home = join(agyDirectories(root).accountsDir, 'account-1')
    await mkdir(home, { recursive: true })
    await writeFile(join(authDir, 'agy.json'), JSON.stringify({ type: 'agy', home }))

    await accounts.removeAccount(client as never, 'agy.json')
    await new AntigravityAccounts({
      managed: () => undefined,
      onAccountsChanged,
      output: createOutputChannelMock() as never,
    })
      .removeAccount(client as never, 'external.json')

    expect(client.deleteAuthFile.mock.calls).toEqual([
      ['agy.json'],
      ['external.json'],
    ])
    await expect(stat(home)).rejects.toThrow()
  })

  describe('legacy accounts', () => {
    const signInAgain = vi.fn(async () => {})

    it('warns once, then replaces the old accounts with a new sign-in', async () => {
      client.listAuthFilesRaw.mockResolvedValue([
        { name: 'a.json', provider: 'antigravity' },
        { name: 'b.json', type: 'antigravity' },
        { name: 'agy.json', type: 'agy' },
        { provider: 'antigravity' },
      ])
      window.showWarningMessage.mockResolvedValue('Remove and Sign In Again')

      await accounts.maybeWarnLegacy(client as never, signInAgain)
      await accounts.maybeWarnLegacy(client as never, signInAgain)

      expect(window.showWarningMessage).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/^2 Antigravity accounts are connected the old way/),
        'Remove and Sign In Again',
        'Later',
      )
      expect(client.deleteAuthFile.mock.calls).toEqual([
        ['a.json'],
        ['b.json'],
      ])
      expect(onAccountsChanged).toHaveBeenCalledOnce()
      expect(signInAgain).toHaveBeenCalledOnce()
    })

    it('keeps the old account when the user picks Later', async () => {
      client.listAuthFilesRaw.mockResolvedValue([
        { name: 'a.json', provider: 'antigravity' },
      ])
      window.showWarningMessage.mockResolvedValue('Later')

      await accounts.maybeWarnLegacy(client as never, signInAgain)

      expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringMatching(/^Your Antigravity account is connected the old way/), 'Remove and Sign In Again', 'Later')
      expect(client.deleteAuthFile).not.toHaveBeenCalled()
      expect(signInAgain).not.toHaveBeenCalled()
    })

    it('does not sign in again when the old accounts cannot be removed', async () => {
      client.listAuthFilesRaw.mockResolvedValue([
        { name: 'a.json', provider: 'antigravity' },
      ])
      client.deleteAuthFile.mockRejectedValue(new Error('locked'))
      window.showWarningMessage.mockResolvedValue('Remove and Sign In Again')

      await accounts.maybeWarnLegacy(client as never, signInAgain)

      expect(window.showErrorMessage).toHaveBeenCalledWith('Could not remove the old Antigravity accounts: locked')
      expect(signInAgain).not.toHaveBeenCalled()
    })

    it('stays silent when the accounts cannot be listed', async () => {
      client.listAuthFilesRaw.mockRejectedValue(new Error('down'))

      await accounts.maybeWarnLegacy(client as never, signInAgain)

      expect(window.showWarningMessage).not.toHaveBeenCalled()
    })
  })

  describe('startup models', () => {
    it('waits until an agy account serves models', async () => {
      vi.useFakeTimers()
      client.listAuthFilesRaw.mockResolvedValue([
        { name: 'agy.json', type: 'agy' },
        { name: 'codex.json', provider: 'codex' },
        { type: 'agy' },
      ])
      client.listAuthFileModels.mockResolvedValueOnce([]).mockResolvedValue(['gemini-3.1-pro'])

      const ready = waitForStartupModels(client as never)
      await vi.advanceTimersByTimeAsync(500)

      expect(await ready).toBe(true)
      expect(client.listAuthFileModels.mock.calls).toEqual([
        ['agy.json'],
        ['agy.json'],
      ])
    })

    it('reports no models when the accounts cannot be listed', async () => {
      client.listAuthFilesRaw.mockRejectedValue(new Error('down'))

      expect(await waitForStartupModels(client as never)).toBe(false)
    })
  })
})
