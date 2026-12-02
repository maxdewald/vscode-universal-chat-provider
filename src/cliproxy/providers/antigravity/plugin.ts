import type { OutputChannel } from 'vscode'
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { arch as osArch, platform as osPlatform } from 'node:os'
import { basename, isAbsolute, join, relative } from 'node:path'
import { Type } from '@sinclair/typebox'
import { normalizeVersion } from '@src/cliproxy/managed/binary'
import { githubFetch, installReleaseAsset } from '@src/cliproxy/managed/github-release'
import { errorMessage } from '@src/shared/errors'
import { asJsonValue } from '@src/shared/json'

// Temporarily use fork until adeebahmad01/cliproxy-antigravity#50 and #54 are released.
const REPO = 'maxdewald/cliproxy-antigravity'

const AuthFileSchema = Type.Object({
  type: Type.Optional(Type.String()),
  home: Type.Optional(Type.String()),
})

const AgyTokenSchema = Type.Object({
  auth_method: Type.Optional(Type.String()),
  project_id: Type.Optional(Type.String()),
  id_token_email: Type.Optional(Type.String()),
})

export function agyDirectories(root: string): { pluginDir: string, accountsDir: string, workdir: string } {
  return {
    pluginDir: join(root, 'plugins'),
    accountsDir: join(root, 'agy-accounts'),
    workdir: join(root, 'agy-workdir'),
  }
}

const versionFile = (root: string): string => join(agyDirectories(root).pluginDir, 'version')

// The plugin stages oversized prompts in the temp dir and has agy read them, but headless agy denies reads outside its workdir.
export async function agyServerEnv(root: string): Promise<Record<string, string>> {
  const tempDir = join(agyDirectories(root).workdir, '.tmp')
  await mkdir(tempDir, { recursive: true, mode: 0o700 })
  return {
    // agy runs with per-account HOMEs, where macOS cannot find the login keychain and prompts.
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
    TMPDIR: tempDir,
    TMP: tempDir,
    TEMP: tempDir,
  }
}

export async function installAgyPlugin(root: string, output: OutputChannel, signal?: AbortSignal): Promise<void> {
  const { pluginDir, workdir } = agyDirectories(root)
  await mkdir(workdir, { recursive: true })
  const release = await githubFetch.get(`https://api.github.com/repos/${REPO}/releases/latest`, { signal: signal ?? null }).json<{ tag_name: string }>()
  const version = normalizeVersion(release.tag_name)
  if (await readFile(versionFile(root), 'utf8').then(value => value.trim(), () => undefined) === version)
    return

  const assetName = `cliproxy-antigravity_${version}_${osPlatform() === 'win32' ? 'windows' : osPlatform()}_${osArch() === 'x64' ? 'amd64' : osArch()}.zip`
  output.appendLine(`Downloading the Antigravity plugin ${version} (${assetName})...`)
  await installReleaseAsset(REPO, version, assetName, pluginDir, signal)
  await writeFile(versionFile(root), version)
  output.appendLine(`Installed the Antigravity plugin ${version}.`)
}

// CLIProxyAPI loads the plugin only at startup, so an installed plugin is updated right before the server starts.
export async function updateAgyPlugin(root: string, output: OutputChannel): Promise<void> {
  if (await readFile(versionFile(root), 'utf8').then(() => false, () => true))
    return
  await installAgyPlugin(root, output, AbortSignal.timeout(15_000))
    .catch(error => output.appendLine(`Could not update the Antigravity plugin: ${errorMessage(error)}`))
}

// The marker keeps the plugin from adding its own auth file for the home while the user is still signing in.
export async function createAgyAccountHome(root: string): Promise<string> {
  const { accountsDir } = agyDirectories(root)
  await mkdir(accountsDir, { recursive: true, mode: 0o700 })
  const home = await mkdtemp(join(accountsDir, 'account-'))
  await writeFile(join(home, '.cpa-auth-file-issued'), '', { mode: 0o600 })
  return home
}

// agy stores its login under the home it ran with; a Google Cloud login is only usable once it names a project.
export async function agySignedInEmail(home: string): Promise<string | undefined> {
  const token = asJsonValue(AgyTokenSchema, await readFile(join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), 'utf8').catch(() => undefined))
  if (token === undefined || (token.auth_method === 'gcp' && (token.project_id ?? '') === ''))
    return undefined
  return (token.id_token_email ?? '').trim() || basename(home)
}

// Writes the auth file the plugin serves the account from, and returns its name; the home keeps names of one email apart.
export async function registerAgyAccount(authDir: string, home: string, email: string): Promise<string> {
  const name = `antigravity-${email.replace(/[^\w@.-]/g, '_')}-${basename(home)}.json`
  await writeFile(join(authDir, name), JSON.stringify({ type: 'agy', email, label: email, home, disabled: false }, null, 2), { mode: 0o600 })
  return name
}

export async function agyPluginConfig(root: string, authDir: string): Promise<Record<string, unknown> | undefined> {
  if (await readFile(versionFile(root), 'utf8').then(() => false, () => true))
    return undefined
  const { pluginDir, accountsDir, workdir } = agyDirectories(root)
  return {
    enabled: true,
    dir: pluginDir,
    configs: {
      'cliproxy-antigravity': {
        enabled: await hasAgyAccount(authDir),
        auth_dir: authDir,
        accounts_dir: accountsDir,
        workdir,
        sandbox: true,
        // Only the resident `agy acp` streams reasoning summaries; print mode has no thought text.
        mode: 'acp',
      },
    },
  }
}

async function hasAgyAccount(authDir: string): Promise<boolean> {
  const names = (await readdir(authDir).catch(() => [])).filter(name => name.endsWith('.json'))
  for (const name of names) {
    if ((await readAuthFile(authDir, name))?.type === 'agy')
      return true
  }
  return false
}

async function readAuthFile(authDir: string, name: string): Promise<{ type?: string, home?: string } | undefined> {
  if (basename(name) !== name)
    return undefined
  return asJsonValue(AuthFileSchema, await readFile(join(authDir, name), 'utf8').catch(() => undefined))
}

// Only homes this extension created are deleted; an account in the user's own HOME is left alone.
export async function agyAccountHome(root: string, authDir: string, name: string): Promise<string | undefined> {
  const entry = await readAuthFile(authDir, name)
  if (entry?.type !== 'agy' || entry.home === undefined)
    return undefined
  const inside = relative(agyDirectories(root).accountsDir, entry.home)
  return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside) ? entry.home : undefined
}
