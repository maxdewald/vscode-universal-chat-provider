import type { AuthFileRaw, AuthSession, ManagementEndpoint, OpenAICompatibilityProvider } from '@src/cliproxy/api/management-client'
import type { ModelListChange } from '@src/cliproxy/connection'
import type { AntigravityAccounts } from '@src/cliproxy/providers/antigravity/accounts'
import type { CancellationToken, Memento } from 'vscode'
import { createServer } from 'node:http'
import { buildOpenAICompatibilityProvider, promptOpenAICompatibilityEndpoint } from '@src/cliproxy/accounts/openai-compat-endpoint'
import { LOGIN_PROVIDERS, ManagementClient } from '@src/cliproxy/api/management-client'
import { AGY } from '@src/cliproxy/providers/antigravity/accounts'
import { errorMessage } from '@src/shared/errors'
import { sleep } from 'moderndash'
import { CancellationTokenSource, env, ProgressLocation, Uri, window } from 'vscode'

const LOGIN_TIMEOUT_MS = 180_000
const LOGIN_POLL_MS = 1500

// CLIProxyAPI's own forwarder re-redirects the browser to its unforwarded server port, so remote sessions relay the callback in one hop.
async function relayCallback(client: ManagementClient, authUrl: string): Promise<(() => void) | undefined> {
  const redirect = URL.parse(URL.parse(authUrl)?.searchParams.get('redirect_uri') ?? '')
  if (redirect === null || !['localhost', '127.0.0.1'].includes(redirect.hostname) || redirect.port === '')
    return undefined
  const server = createServer((request, response) => {
    const callback = new URL(request.url ?? '/', redirect)
    if (callback.pathname !== redirect.pathname) {
      response.writeHead(404).end()
      return
    }
    client.submitAuthCallback(callback.href).then(
      () => response.end('Sign-in received. You can close this tab.'),
      (error: unknown) => response.writeHead(502).end(`Sign-in failed: ${errorMessage(error)}`),
    )
  })
  const listening = await new Promise<boolean>((resolve, reject) => server
    .once('error', (error: NodeJS.ErrnoException) => error.code === 'EADDRINUSE'
      ? resolve(false)
      : reject(error))
    .listen(Number(redirect.port), '127.0.0.1', () => resolve(true)))
  // Devin redirects straight to CLIProxyAPI's own port, which then only needs forwarding.
  await env.asExternalUri(Uri.parse(`http://localhost:${redirect.port}`))
  if (!listening)
    return undefined
  return () => {
    server.close()
    server.closeAllConnections()
  }
}

export type AccountConnectedNotifier = (message: string) => Promise<void>

export interface AccountsDeps {
  resolveManagement: (start: boolean) => Promise<ManagementEndpoint | undefined>
  currentManagement: () => ManagementEndpoint | undefined
  state?: Pick<Memento, 'get' | 'update'>
  persistOpenAICompatibility?: (providers: OpenAICompatibilityProvider[]) => Promise<void>
  onAccountsChanged: () => Promise<void>
  onEndpointModelsChanged: (change: ModelListChange) => Promise<void> | void
  beginAccountConnection?: () => Promise<AccountConnectedNotifier | undefined>
  antigravity?: AntigravityAccounts
}

export class AccountsService {
  private loginPrompted = false
  private loginPromise: Promise<void> | undefined

  constructor(private readonly deps: AccountsDeps) {}

  reset(): void {
    this.loginPrompted = false
  }

  async login(provider?: string, name?: string): Promise<void> {
    this.loginPromise ??= this.doLogin(provider, name).finally(() => {
      this.loginPromise = undefined
    })
    return this.loginPromise
  }

  private async doLogin(preselected?: string, name?: string): Promise<void> {
    const management = await this.deps.resolveManagement(true)
    if (management === undefined)
      return

    const preselectedProvider = LOGIN_PROVIDERS.find(provider => provider.provider === preselected)
    const picked = preselectedProvider !== undefined
      ? { account: 'oauth' as const, provider: preselectedProvider }
      : await window.showQuickPick(
          [
            ...LOGIN_PROVIDERS.map(provider => ({
              label: provider.label,
              detail: provider.detail,
              account: 'oauth' as const,
              provider,
            })),
            {
              label: 'OpenAI-compatible endpoint',
              detail: 'API key + base URL (OpenCode, OpenRouter, …)',
              account: 'openai-compatibility' as const,
            },
          ],
          { title: 'Connect a CLIProxyAPI Account', placeHolder: 'Choose a provider to sign in with' },
        )
    if (picked === undefined)
      return
    const onConnected = await this.deps.beginAccountConnection?.()
    const client = new ManagementClient(management.baseUrl, management.key)
    const message = picked.account === 'openai-compatibility'
      ? await this.addOpenAIEndpoint(client)
      : picked.provider.provider === AGY
        ? await this.deps.antigravity?.signIn(client)
        : await this.signIn(client, picked, name)
    if (message === undefined)
      return
    if (onConnected === undefined) {
      void window.showInformationMessage(message)
      return
    }
    // Not awaited: when login runs inside provideLanguageModelChatInformation, awaiting chat.open would deadlock on VS Code's vendor resolution sequencer.
    void onConnected(message).catch(() => void window.showInformationMessage(message))
  }

  private async signIn(client: ManagementClient, picked: { provider: typeof LOGIN_PROVIDERS[number] }, name?: string): Promise<string | undefined> {
    const remote = env.remoteName !== undefined
    let session: AuthSession
    let before: AuthFileRaw[]
    let closeRelay: (() => void) | undefined
    try {
      before = await client.listAuthFilesRaw()
      session = await client.requestAuthUrl(picked.provider.provider, remote, name)
      closeRelay = remote
        ? await relayCallback(client, session.url)
        : undefined
    }
    catch (error) {
      void window.showErrorMessage(`Could not start ${picked.provider.label} login: ${errorMessage(error)}`)
      return
    }

    try {
      if (!await env.openExternal(Uri.parse(session.url))) {
        void window.showWarningMessage(`Open this URL to finish signing in: ${session.url}`)
        return
      }

      const result = await window.withProgress(
        { location: ProgressLocation.Notification, cancellable: true, title: `Waiting for ${picked.provider.label} sign-in…` },
        async (progress, token) => {
          const redirectPrompt = new CancellationTokenSource()
          if (session.userCode !== undefined && session.userCode !== '')
            progress.report({ message: `Enter code ${session.userCode} in your browser.` })
          else
            void this.promptForCallback(client, session, redirectPrompt.token)
          try {
            return await this.waitForLogin(client, session, picked.provider.provider, before, token)
          }
          finally {
            redirectPrompt.cancel()
          }
        },
      )

      if (result.status === 'ok') {
        await this.deps.onAccountsChanged()
        return `${picked.provider.label} account connected.`
      }
      else if (result.status === 'error') {
        void window.showErrorMessage(`${picked.provider.label} sign-in failed: ${result.error}`)
      }
      else {
        void window.showWarningMessage(`${picked.provider.label} sign-in did not complete. Check Show Logs and try again.`)
      }
      return undefined
    }
    finally {
      closeRelay?.()
    }
  }

  private async promptForCallback(client: ManagementClient, session: AuthSession, token: CancellationToken): Promise<void> {
    const toCallback = (input: string): string | undefined =>
      URL.parse(input.trim())?.searchParams.get('state') === session.state
        ? input.trim()
        : undefined
    const value = await window.showInputBox({
      title: 'Sign-in not finishing?',
      prompt: 'If the browser ends on a page that fails to load, copy the full URL from its address bar and paste it here.',
      placeHolder: 'http://localhost:…/callback?code=…&state=…',
      ignoreFocusOut: true,
      validateInput: input => toCallback(input) === undefined
        ? 'Paste what this sign-in attempt showed.'
        : undefined,
    }, token)
    const callback = value === undefined
      ? undefined
      : toCallback(value)
    if (callback === undefined)
      return
    await client.submitAuthCallback(callback).catch((error: unknown) => {
      void window.showErrorMessage(`Could not submit sign-in callback: ${errorMessage(error)}`)
    })
  }

  private async waitForLogin(
    client: ManagementClient,
    session: AuthSession,
    expectedProvider: string,
    before: AuthFileRaw[],
    token: CancellationToken,
  ): Promise<{ status: 'wait' | 'ok' } | { status: 'error', error: string }> {
    const deadline = Date.now() + LOGIN_TIMEOUT_MS

    while (Date.now() < deadline && !token.isCancellationRequested) {
      await sleep(LOGIN_POLL_MS)
      const status = await client.getAuthStatus(session.state).catch(() => undefined)
      if (status?.status === 'error')
        return status
      if (status?.status === 'ok' && await this.waitForRuntimeModels(client, expectedProvider, before, deadline, token))
        return status
    }

    if (token.isCancellationRequested)
      await client.cancelAuthSession(session.state).catch(() => undefined)
    return { status: 'wait' }
  }

  private async waitForRuntimeModels(
    client: ManagementClient,
    expectedProvider: string,
    before: AuthFileRaw[],
    deadline: number,
    token: CancellationToken,
  ): Promise<boolean> {
    const beforeFiles = new Map(before.map(file => [
      file.name ?? file.auth_index,
      JSON.stringify(file),
    ]))
    while (Date.now() < deadline && !token.isCancellationRequested) {
      const after = await client.listAuthFilesRaw().catch(() => undefined)
      const added = after?.find((file) => {
        const name = file.name ?? file.auth_index
        return name !== undefined
          && (file.provider === expectedProvider || file.type === expectedProvider)
          && beforeFiles.get(name) !== JSON.stringify(file)
      })
      if (added === undefined) {
        await sleep(LOGIN_POLL_MS)
        continue
      }
      const name = added.name ?? added.auth_index!
      if ((await client.listAuthFileModels(name).catch(() => [])).length > 0)
        return true
      await sleep(LOGIN_POLL_MS)
    }
    return false
  }

  private async addOpenAIEndpoint(client: ManagementClient): Promise<string | undefined> {
    const draft = await promptOpenAICompatibilityEndpoint(this.deps.state)
    if (draft === undefined)
      return undefined

    try {
      const existing = await client.listOpenAICompatibility()
      const provider = buildOpenAICompatibilityProvider(draft, existing)
      await this.saveEndpoints(client, existing, [...existing, provider])
      return `OpenAI-compatible endpoint “${provider.name}” added (${draft.modelIds.length} models).`
    }
    catch (error) {
      void window.showErrorMessage(`Could not add OpenAI-compatible endpoint: ${errorMessage(error)}`)
      return undefined
    }
  }

  private async saveEndpoints(client: ManagementClient, before: OpenAICompatibilityProvider[], after: OpenAICompatibilityProvider[]): Promise<void> {
    const modelIds = (providers: OpenAICompatibilityProvider[]): Set<string> => new Set(providers.flatMap(provider =>
      (provider.models ?? []).map(({ alias = '', name }) => alias.trim() || name)))
    const previous = modelIds(before)
    const next = modelIds(after)
    await client.putOpenAICompatibility(after)
    await this.deps.onEndpointModelsChanged({
      added: [...next].filter(id => !previous.has(id)),
      removed: [...previous].filter(id => !next.has(id)),
    })
    await this.deps.persistOpenAICompatibility?.(after)
  }

  async manageAccounts(): Promise<void> {
    const management = await this.deps.resolveManagement(false)
    if (management === undefined)
      return
    const client = new ManagementClient(management.baseUrl, management.key)
    const [files, endpoints] = await Promise.all([
      client.listAuthFiles().catch((error): undefined => {
        void window.showErrorMessage(`Could not list accounts: ${errorMessage(error)}`)
        return undefined
      }),
      client.listOpenAICompatibility().catch((): OpenAICompatibilityProvider[] => []),
    ])
    if (files === undefined)
      return
    if (files.length === 0 && endpoints.length === 0) {
      const choice = await window.showInformationMessage('No accounts are connected.', 'Add Account')
      if (choice === 'Add Account')
        await this.login()
      return
    }

    const picked = await window.showQuickPick(
      [
        ...files.map(file => ({
          label: file.name,
          ...(file.type !== undefined
            ? { description: file.type }
            : {}),
          account: 'oauth' as const,
        })),
        ...endpoints.map(endpoint => ({
          label: endpoint.name,
          description: 'openai-compatibility',
          detail: endpoint['base-url'],
          account: 'openai-compatibility' as const,
        })),
      ],
      { title: 'Connected Accounts', placeHolder: 'Select an account to remove' },
    )
    if (picked === undefined)
      return
    const confirm = await window.showWarningMessage(`Remove the account ${picked.label}?`, { modal: true }, 'Remove')
    if (confirm !== 'Remove')
      return
    try {
      if (picked.account === 'openai-compatibility') {
        await this.saveEndpoints(client, endpoints, endpoints.filter(endpoint => endpoint.name !== picked.label))
      }
      else if (this.deps.antigravity !== undefined) {
        await this.deps.antigravity.removeAccount(client, picked.label)
      }
      else {
        await client.deleteAuthFile(picked.label)
      }
      void window.showInformationMessage(`Removed ${picked.label}.`)
      if (picked.account !== 'openai-compatibility')
        await this.deps.onAccountsChanged()
    }
    catch (error) {
      void window.showErrorMessage(`Could not remove ${picked.label}: ${errorMessage(error)}`)
    }
  }

  async maybeWarnLegacyAntigravity(): Promise<void> {
    const management = this.deps.currentManagement()
    if (management !== undefined)
      await this.deps.antigravity?.maybeWarnLegacy(new ManagementClient(management.baseUrl, management.key), async () => this.login(AGY))
  }

  async maybePromptLogin(): Promise<void> {
    if (this.loginPrompted)
      return
    const management = this.deps.currentManagement()
    if (management === undefined)
      return
    this.loginPrompted = true
    try {
      const client = new ManagementClient(management.baseUrl, management.key)
      const [files, endpoints] = await Promise.all([
        client.listAuthFiles(),
        client.listOpenAICompatibility().catch((): OpenAICompatibilityProvider[] => []),
      ])
      if (files.length > 0 || endpoints.length > 0)
        return
      const choice = await window.showInformationMessage(
        'CLIProxyAPI is running but no model accounts are connected yet.',
        'Add Account',
        'Later',
      )
      if (choice === 'Add Account')
        await this.login()
    }
    catch {}
  }
}
