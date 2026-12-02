import type { OutputChannel } from 'vscode'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { agyAccountHome, agyDirectories, agyPluginConfig, agyServerEnv, agySignedInEmail, createAgyAccountHome, registerAgyAccount, updateAgyPlugin } from '@src/cliproxy/providers/antigravity/plugin'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTempDirectories } from '../../../support/temp'

const makeTempDirectory = useTempDirectories()

describe('antigravity plugin', () => {
  let root: string
  let authDir: string

  beforeEach(async () => {
    root = await makeTempDirectory('ucp-agy-')
    authDir = join(root, 'auth')
    await mkdir(authDir)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const installed = async () => {
    await mkdir(agyDirectories(root).pluginDir, { recursive: true })
    await writeFile(join(agyDirectories(root).pluginDir, 'version'), '0.4.0')
  }
  const enabled = async () => ((await agyPluginConfig(root, authDir))?.['configs'] as Record<string, { enabled: boolean }>)['cliproxy-antigravity']!.enabled

  it('updates an installed plugin to the latest release and keeps it when GitHub is unreachable', async () => {
    const appendLine = vi.fn()
    const fetch = vi.fn(async () => Response.json({ tag_name: 'v0.4.0' }))
    vi.stubGlobal('fetch', fetch)

    await updateAgyPlugin(root, { appendLine } as unknown as OutputChannel)
    expect(fetch).not.toHaveBeenCalled()

    await installed()
    await updateAgyPlugin(root, { appendLine } as unknown as OutputChannel)
    expect(fetch).toHaveBeenCalledOnce()

    fetch.mockRejectedValue(new Error('offline'))
    await updateAgyPlugin(root, { appendLine } as unknown as OutputChannel)
    expect(appendLine).toHaveBeenLastCalledWith(expect.stringMatching(/^Could not update the Antigravity plugin/))
    expect(await readFile(join(agyDirectories(root).pluginDir, 'version'), 'utf8')).toBe('0.4.0')
  })

  it('leaves plugins out of the config until the plugin is installed', async () => {
    expect(await agyPluginConfig(root, authDir)).toBeUndefined()
  })

  it('enables the plugin only while an agy account exists', async () => {
    await installed()
    expect(await enabled()).toBe(false)

    await writeFile(join(authDir, 'claude.json'), '{"type":"claude"}')
    expect(await enabled()).toBe(false)
    await writeFile(join(authDir, 'antigravity-a.json'), '{"type":"agy"}')
    expect(await enabled()).toBe(true)
  })

  it('keeps the server temp dir inside the agy workdir so agy may read staged prompts', async () => {
    const env = await agyServerEnv(root)

    expect(relative(agyDirectories(root).workdir, env['TMPDIR']!)).not.toMatch(/^\.\./)
    expect((await stat(env['TMPDIR']!)).isDirectory()).toBe(true)
    expect(env['TMP']).toBe(env['TMPDIR'])
    expect(env['TEMP']).toBe(env['TMPDIR'])
  })

  it('returns only account homes the extension created', async () => {
    const own = join(agyDirectories(root).accountsDir, 'account-1')
    await writeFile(join(authDir, 'own.json'), JSON.stringify({ type: 'agy', home: own }))
    await writeFile(join(authDir, 'user.json'), JSON.stringify({ type: 'agy', home: '/Users/someone' }))
    await writeFile(join(authDir, 'root.json'), JSON.stringify({ type: 'agy', home: agyDirectories(root).accountsDir }))

    expect(await agyAccountHome(root, authDir, 'own.json')).toBe(own)
    expect(await agyAccountHome(root, authDir, 'user.json')).toBeUndefined()
    expect(await agyAccountHome(root, authDir, 'root.json')).toBeUndefined()
    expect(await agyAccountHome(root, authDir, '../own.json')).toBeUndefined()
  })

  it('registers a terminal sign-in once agy stores its token in the new home', async () => {
    const home = await createAgyAccountHome(root)
    await expect(stat(join(home, '.cpa-auth-file-issued'))).resolves.toBeDefined()
    expect(await agySignedInEmail(home)).toBeUndefined()

    const tokenFile = join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
    await mkdir(join(home, '.gemini', 'antigravity-cli'), { recursive: true })
    await writeFile(tokenFile, JSON.stringify({ auth_method: 'gcp', id_token_email: 'me@corp.example' }))
    expect(await agySignedInEmail(home)).toBeUndefined()

    await writeFile(tokenFile, JSON.stringify({ auth_method: 'gcp', project_id: 'corp-project', id_token_email: 'me@corp.example' }))
    const email = await agySignedInEmail(home)
    expect(email).toBe('me@corp.example')

    const name = await registerAgyAccount(authDir, home, email!)

    expect(name).toMatch(/^antigravity-me@corp\.example-account-.+\.json$/)
    expect(JSON.parse(await readFile(join(authDir, name), 'utf8'))).toEqual({ type: 'agy', email: 'me@corp.example', label: 'me@corp.example', home, disabled: false })
    expect(await agyAccountHome(root, authDir, name)).toBe(home)
  })
})
