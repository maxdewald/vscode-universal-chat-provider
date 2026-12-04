import type { ManagedPaths } from '@src/cliproxy/managed/config'
import type { Disposable, ExtensionContext, OutputChannel } from 'vscode'
import { createHash } from 'node:crypto'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { SECRET_KEY } from '@src/cliproxy/configuration/credentials'
import {
  buildManagedConfig,
  DEFAULT_HOST,
  DEFAULT_PORT,
  generateSecret,
  managedPaths,
} from '@src/cliproxy/managed/config'
import { claimLease } from '@src/cliproxy/managed/leases'
import { OpenAICompatibilityStore } from '@src/cliproxy/managed/openai-compatibility-store'
import { ManagedServer } from '@src/cliproxy/managed/server'
import { agyPluginConfig } from '@src/cliproxy/providers/antigravity/plugin'
import { RelativePattern, Uri, workspace } from 'vscode'

export const MGMT_KEY_SECRET = 'universalChatProvider.managementKey'
export const PORT_STATE_KEY = 'universalChatProvider.managedPort'
const CONFIG_HASH_STATE_KEY = 'universalChatProvider.managedConfigHash'

export interface ManagedState {
  paths: ManagedPaths
  server: ManagedServer
  managementKey: string
}

export interface ProvisionOptions {
  context: ExtensionContext
  output: OutputChannel
  requestedVersion: () => string
  inspectServer: (baseUrl: string) => Promise<string | undefined | false>
  onUnexpectedExit: () => void
}

export async function provisionManagedState(options: ProvisionOptions): Promise<ManagedState> {
  const { context, output } = options
  const paths = managedPaths(context.globalStorageUri.fsPath)
  await mkdir(paths.root, { recursive: true })
  await mkdir(paths.authDir, { recursive: true })
  claimLease(paths.leaseDir)

  let managementKey = ''
  const openAICompatibility = new OpenAICompatibilityStore(context.secrets)

  const writeConfig = async (port: number): Promise<void> => {
    const apiKey = await ensureSecret(context, SECRET_KEY)
    managementKey = await ensureSecret(context, MGMT_KEY_SECRET)
    const providers = await openAICompatibility.get()
    const config = buildManagedConfig({
      host: DEFAULT_HOST,
      port,
      apiKey,
      managementKey,
      authDir: paths.authDir,
      openAICompatibility: providers,
      plugins: await agyPluginConfig(paths.root, paths.authDir),
      extraConfig: workspace.getConfiguration('universalChatProvider').get<string>('server.extraConfig', ''),
      requestLogging: workspace.getConfiguration('universalChatProvider').get<string>('debugLevel', 'off') === 'requestLogging',
    })
    // The server hot-reloads on every write and rewrites the file itself (server-id, hashed
    // secret-key), so compare against what was last written rather than the file contents.
    const hash = createHash('sha256').update(config).digest('hex')
    if (context.globalState.get<string>(CONFIG_HASH_STATE_KEY) === hash && await access(paths.configPath).then(() => true, () => false))
      return
    await writeFile(paths.configPath, config)
    await context.globalState.update(CONFIG_HASH_STATE_KEY, hash)
    output.appendLine(`Wrote managed CLIProxyAPI config to ${paths.configPath}.`)
  }
  await writeConfig(context.globalState.get<number>(PORT_STATE_KEY) ?? DEFAULT_PORT)

  const server = new ManagedServer({
    paths,
    output,
    host: DEFAULT_HOST,
    requestedVersion: options.requestedVersion,
    getPort: () => context.globalState.get<number>(PORT_STATE_KEY),
    setPort: port => context.globalState.update(PORT_STATE_KEY, port),
    writeConfig,
    inspectServer: options.inspectServer,
    onUnexpectedExit: options.onUnexpectedExit,
  })
  return { paths, server, managementKey }
}

export function watchCredentialFiles(authDir: string, onChange: () => void): Disposable[] {
  const watcher = workspace.createFileSystemWatcher(new RelativePattern(Uri.file(authDir), '*.json'))
  return [
    watcher,
    watcher.onDidCreate(onChange),
    watcher.onDidChange(onChange),
    watcher.onDidDelete(onChange),
  ]
}

async function ensureSecret(context: ExtensionContext, key: string): Promise<string> {
  const existing = await context.secrets.get(key)
  if (existing !== undefined && existing.length > 0)
    return existing
  const value = generateSecret()
  await context.secrets.store(key, value)
  return value
}
