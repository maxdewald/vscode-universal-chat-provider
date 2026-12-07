import type { AccountConnectedNotifier } from '@src/cliproxy/accounts/accounts'
import type { ManagementEndpoint, OpenAICompatibilityProvider } from '@src/cliproxy/api/management-client'
import type { ModelListChange, ProxyConnection } from '@src/cliproxy/connection'
import type { ManagedPaths } from '@src/cliproxy/managed/config'
import type { ManagedServer, RestartReason } from '@src/cliproxy/managed/server'
import type { UpdatePolicy } from '@src/cliproxy/managed/update-policy'
import type { ClaudeResetOption } from '@src/cliproxy/providers/claude/resets'
import type { CodexResetOption } from '@src/cliproxy/providers/codex/resets'
import type { ResetOutcome } from '@src/cliproxy/providers/resets'
import type { QuotaReport } from '@src/cliproxy/quota/quota'
import type { ServerMode, ServerStatus, ServerStatusSnapshot } from '@src/cliproxy/status'
import type { Disposable, ExtensionContext, OutputChannel } from 'vscode'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { AccountsService } from '@src/cliproxy/accounts/accounts'
import { pinAccountsToProviders } from '@src/cliproxy/accounts/provider-prefixes'
import { LOGIN_PROVIDERS, ManagementClient } from '@src/cliproxy/api/management-client'
import { normalizeBaseUrl, SECRET_KEY } from '@src/cliproxy/configuration/credentials'
import { isSupportedVersion, MIN_CLIPROXY_VERSION, resolveVersion } from '@src/cliproxy/managed/binary'
import { MGMT_KEY_SECRET, provisionManagedState, watchCredentialFiles } from '@src/cliproxy/managed/bootstrap'
import { configuredPort, DEFAULT_HOST, DEFAULT_PORT, managedPaths, parseExtraConfig } from '@src/cliproxy/managed/config'
import { releaseLease, withOperationLock } from '@src/cliproxy/managed/leases'
import { LogTailer } from '@src/cliproxy/managed/log-tailer'
import { OpenAICompatibilityStore } from '@src/cliproxy/managed/openai-compatibility-store'
import { maintainRequestLogs } from '@src/cliproxy/managed/request-log-maintenance'
import { pickUpdate } from '@src/cliproxy/managed/update-policy'
import { AntigravityAccounts, waitForStartupModels } from '@src/cliproxy/providers/antigravity/accounts'
import { installedAgyPluginVersion, latestAgyPluginVersion } from '@src/cliproxy/providers/antigravity/plugin'
import { claimClaudeReset, listClaudeResets } from '@src/cliproxy/providers/claude/resets'
import { claimCodexReset, listCodexResets } from '@src/cliproxy/providers/codex/resets'
import { fetchQuotas } from '@src/cliproxy/quota/quota'
import { countAccounts } from '@src/cliproxy/status'
import { errorMessage } from '@src/shared/errors'
import { debounce } from 'moderndash'
import {
  ConfigurationTarget,
  ProgressLocation,
  window,
  workspace,
} from 'vscode'

export type { ServerMode, ServerStatus, ServerStatusSnapshot } from '@src/cliproxy/status'

export class ServerController implements ProxyConnection {
  private readonly disposables: Disposable[] = []
  private readonly accounts: AccountsService
  private server: ManagedServer | undefined
  private paths: ManagedPaths | undefined
  private managementKey: string | undefined
  private logTailer: LogTailer | undefined
  private logMaintenanceTimer: NodeJS.Timeout | undefined
  private bootstrapPromise: Promise<void> | undefined
  private readonly scheduleRefresh = debounce(() => void this.notifyAccountsChanged(), 750)
  private refreshListener: ((change?: ModelListChange) => Promise<void>) | undefined
  private statusListener: ((status: ServerStatus) => void) | undefined
  private quotaListener: ((reports: QuotaReport[]) => void) | undefined
  private accountConnectionListener: (() => Promise<AccountConnectedNotifier | undefined>) | undefined
  private quotaReports: QuotaReport[] = []
  private quotaNextFetch = new Map<string, number>()
  private lastQuotaRefreshAt = 0
  private signInPrompt: Promise<void> | undefined
  private readonly signInDismissed = new Set<string>()
  private lastStatus: ServerStatus = 'starting'
  private updateCheckStarted = false

  constructor(
    private readonly context: ExtensionContext,
    private readonly output: OutputChannel,
    private readonly serverOutput: OutputChannel,
  ) {
    const openAICompatibility = new OpenAICompatibilityStore(context.secrets)
    this.accounts = new AccountsService({
      resolveManagement: async start => this.resolveManagement(start),
      currentManagement: () => this.currentManagement(),
      state: context.globalState,
      persistOpenAICompatibility: async (providers: OpenAICompatibilityProvider[]) => this.mode() === 'managed'
        ? openAICompatibility.set(providers)
        : undefined,
      onAccountsChanged: async () => this.notifyAccountsChanged(),
      onEndpointModelsChanged: async (change) => {
        await this.refreshListener?.(change).catch(error => this.output.appendLine(`Model refresh failed: ${errorMessage(error)}`))
      },
      beginAccountConnection: async () => this.accountConnectionListener?.(),
      antigravity: new AntigravityAccounts({
        managed: () => this.mode() === 'external' || this.paths === undefined || this.server === undefined
          ? undefined
          : { root: this.paths.root, authDir: this.paths.authDir },
        onAccountsChanged: async () => this.notifyAccountsChanged(),
        output,
      }),
    })
    this.disposables.push(workspace.onDidChangeConfiguration((event) => {
      const managedConfigChanged = event.affectsConfiguration('universalChatProvider.server.extraConfig')
        || event.affectsConfiguration('universalChatProvider.debugLevel')
      if (managedConfigChanged && this.mode() === 'managed' && this.server?.baseUrl() !== undefined)
        void this.server.rewriteConfig().catch(error => this.surfaceOperationError('update', error))
      if (event.affectsConfiguration('universalChatProvider.server.version') || event.affectsConfiguration('universalChatProvider.server.updatePolicy'))
        this.warnIfPinnedBelowMinimum()
    }))
    this.disposables.push(context.secrets.onDidChange((event) => {
      if (event.key === MGMT_KEY_SECRET)
        void context.secrets.get(MGMT_KEY_SECRET).then(key => this.managementKey = key)
    }))
  }

  mode(): ServerMode {
    return workspace.getConfiguration('universalChatProvider').get<string>('server.mode', 'managed') === 'external'
      ? 'external'
      : 'managed'
  }

  baseUrl(): string {
    if (this.mode() === 'external')
      return normalizeBaseUrl(workspace.getConfiguration('universalChatProvider').get<string>('baseUrl', `http://${DEFAULT_HOST}:${DEFAULT_PORT}`))
    return this.server?.baseUrl()
      ?? `http://${DEFAULT_HOST}:${configuredPort(managedPaths(this.context.globalStorageUri.fsPath).configPath)}`
  }

  async statusSnapshot(): Promise<ServerStatusSnapshot> {
    const mode = this.mode()
    const version = this.server?.installedVersion()
    const pluginVersion = mode === 'managed' && this.paths !== undefined
      ? await installedAgyPluginVersion(this.paths.root)
      : undefined
    const accounts = await countAccounts(await this.managementForStatus())
    return {
      mode,
      status: mode === 'external'
        ? 'external'
        : this.lastStatus,
      baseUrl: this.baseUrl(),
      ...(version !== undefined
        ? { version }
        : {}),
      ...(pluginVersion !== undefined
        ? { pluginVersion }
        : {}),
      ...(accounts !== undefined
        ? { accounts }
        : {}),
    }
  }

  async ensureReady(): Promise<void> {
    if (this.mode() === 'external') {
      this.setStatus('external')
      return
    }
    const alreadyUp = this.server?.baseUrl() !== undefined
    try {
      if (!alreadyUp)
        this.setStatus('starting')
      await this.bootstrap()
      await this.server!.ensureRunning()
      this.setStatus('running')
      if (!alreadyUp) {
        await this.pinAccounts()
        this.refreshWhenAntigravityModelsLoad()
        void this.accounts.maybeWarnLegacyAntigravity()
      }
      void this.accounts.maybePromptLogin()
      void this.maybeUpdateOnStartup()
    }
    catch (error) {
      this.setStatus('error')
      this.surfaceStartupError(error)
    }
  }

  setRefreshListener(listener: (change?: ModelListChange) => Promise<void>): void {
    this.refreshListener = listener
  }

  setStatusListener(listener: (status: ServerStatus) => void): void {
    this.statusListener = listener
  }

  setQuotaListener(listener: (reports: QuotaReport[]) => void): void {
    this.quotaListener = listener
  }

  setAccountConnectionListener(listener: () => Promise<AccountConnectedNotifier | undefined>): void {
    this.accountConnectionListener = listener
  }

  async login(): Promise<void> {
    return this.accounts.login()
  }

  async manageAccounts(): Promise<void> {
    return this.accounts.manageAccounts()
  }

  async listCodexResets(): Promise<CodexResetOption[]> {
    return this.listResets(listCodexResets)
  }

  async claimCodexReset(option: CodexResetOption, redeemRequestId: string): Promise<ResetOutcome> {
    return this.claimReset(claimCodexReset, option, redeemRequestId)
  }

  async listClaudeResets(): Promise<ClaudeResetOption[]> {
    return this.listResets(listClaudeResets)
  }

  async claimClaudeReset(option: ClaudeResetOption, requestId: string): Promise<ResetOutcome> {
    return this.claimReset(claimClaudeReset, option, requestId)
  }

  private async listResets<T>(list: (client: ManagementClient) => Promise<T[]>): Promise<T[]> {
    const management = await this.resolveManagement(false)
    if (management === undefined)
      return []
    return list(new ManagementClient(management.baseUrl, management.key))
  }

  private async claimReset<T>(
    claim: (client: ManagementClient, option: T, requestId: string) => Promise<ResetOutcome>,
    option: T,
    requestId: string,
  ): Promise<ResetOutcome> {
    const management = await this.resolveManagement(false)
    if (management === undefined)
      return 'failed'
    const outcome = await claim(new ManagementClient(management.baseUrl, management.key), option, requestId)
    if (outcome !== 'failed') {
      this.quotaNextFetch.clear()
      await this.refreshQuotas()
    }
    return outcome
  }

  async updateBinary(): Promise<void> {
    if (this.mode() === 'external') {
      void window.showInformationMessage('Binary updates apply only to the managed server.')
      return
    }
    await this.applyBinaryUpdate(this.requestedVersion())
  }

  private async applyBinaryUpdate(version: string): Promise<void> {
    await this.applyUpdate('Updating CLIProxyAPI…', async () => {
      await this.bootstrap()
      const previous = this.server!.installedVersion()
      const downloaded = await this.server!.downloadBinary(version)
      if (previous === downloaded)
        return `CLIProxyAPI ${downloaded} is already running.`
      await this.restartManaged('binary update', downloaded)
      return `CLIProxyAPI updated to ${downloaded}.`
    })
  }

  private async applyUpdate(title: string, update: () => Promise<string>): Promise<void> {
    try {
      void window.showInformationMessage(await window.withProgress({ location: ProgressLocation.Notification, title }, update))
    }
    catch (error) {
      this.surfaceOperationError('update', error)
    }
  }

  private async restartManaged(reason: RestartReason, version?: string): Promise<void> {
    try {
      await this.server!.restart(reason, version)
    }
    catch (error) {
      this.setStatus('error')
      throw error
    }
    this.setStatus('running')
    await this.notifyAccountsChanged()
    this.refreshWhenAntigravityModelsLoad()
  }

  private refreshWhenAntigravityModelsLoad(): void {
    const management = this.currentManagement()
    if (management !== undefined) {
      void waitForStartupModels(new ManagementClient(management.baseUrl, management.key))
        .then(async loaded => loaded
          ? this.refreshListener?.()
          : undefined)
        .catch(error => this.output.appendLine(`Model refresh failed: ${errorMessage(error)}`))
    }
  }

  private async maybeUpdateOnStartup(): Promise<void> {
    if (this.updateCheckStarted || this.mode() === 'external')
      return
    const installed = this.server?.installedVersion()
    if (installed !== undefined && !isSupportedVersion(installed)) {
      this.updateCheckStarted = true
      this.output.appendLine(`CLIProxyAPI ${installed} is no longer supported; updating.`)
      await this.applyBinaryUpdate(this.requestedVersion())
      return
    }
    const policy = this.updatePolicy()
    if (policy === 'manual')
      return
    this.updateCheckStarted = true

    const target = await this.pickConfirmedUpdate(policy, 'CLIProxyAPI', installed, async () => resolveVersion('latest'))
    if (target !== null)
      await this.applyBinaryUpdate(target)

    const plugin = await installedAgyPluginVersion(this.paths!.root)
    const pluginTarget = plugin === undefined
      ? null
      : await this.pickConfirmedUpdate(policy, 'Antigravity plugin', plugin, latestAgyPluginVersion)
    if (pluginTarget !== null) {
      await this.applyUpdate('Updating Antigravity plugin…', async () => {
        await this.server!.downloadAgyPlugin(pluginTarget)
        await this.restartManaged('plugin update')
        return `Antigravity plugin updated to ${pluginTarget}.`
      })
    }
  }

  private async pickConfirmedUpdate(policy: UpdatePolicy, name: string, installed: string | undefined, latest: () => Promise<string>): Promise<string | null> {
    let target: string | null
    try {
      target = pickUpdate(installed, await latest())
    }
    catch (error) {
      this.output.appendLine(`${name} update check failed: ${errorMessage(error)}`)
      return null
    }
    if (target === null || policy !== 'suggestUpdates')
      return target
    const choice = await window.showInformationMessage(
      `${name} ${target} is available (you're on ${installed ?? 'an unknown version'}).`,
      'Update',
      'Not Now',
    )
    return choice === 'Update'
      ? target
      : null
  }

  async restartServer(): Promise<void> {
    if (this.mode() === 'external') {
      void window.showInformationMessage('The managed server is not active in external mode.')
      return
    }
    const confirm = await window.showWarningMessage(
      'Restart the shared managed CLIProxyAPI server? Active requests in any VS Code window will be interrupted.',
      { modal: true },
      'Restart',
    )
    if (confirm !== 'Restart')
      return
    try {
      parseExtraConfig(workspace.getConfiguration('universalChatProvider').get<string>('server.extraConfig', ''))
      await this.bootstrap()
      await this.restartManaged('manual command')
      void window.showInformationMessage('Managed CLIProxyAPI restarted.')
    }
    catch (error) {
      this.surfaceOperationError('restart', error)
    }
  }

  async resetServer(): Promise<void> {
    const confirm = await window.showWarningMessage(
      'Reset the shared managed CLIProxyAPI server? Active requests in any VS Code window will be interrupted. Generated config and keys are recreated; connected accounts are kept.',
      { modal: true },
      'Reset',
    )
    if (confirm !== 'Reset')
      return
    try {
      await this.server?.stop()
      if (this.paths !== undefined)
        await rm(this.paths.configPath, { force: true })
      await this.context.secrets.delete(SECRET_KEY)
      await this.context.secrets.delete(MGMT_KEY_SECRET)
      this.bootstrapPromise = undefined
      this.accounts.reset()
      this.managementKey = undefined
      await this.ensureReady()
    }
    catch (error) {
      this.setStatus('error')
      this.surfaceOperationError('reset', error)
    }
  }

  dispose(): void {
    this.scheduleRefresh.cancel()
    clearInterval(this.logMaintenanceTimer)
    for (const disposable of this.disposables.splice(0))
      disposable.dispose()
    if (this.paths !== undefined && releaseLease(this.paths.leaseDir))
      this.server?.shutdown()
    else
      this.server?.dispose()
  }

  private warnIfPinnedBelowMinimum(): void {
    const pinned = this.configuredVersion()
    if (this.updatePolicy() !== 'manual' || pinned.toLowerCase() === 'latest' || isSupportedVersion(pinned))
      return
    void window.showWarningMessage(
      `CLIProxyAPI ${pinned} is not supported. This extension requires CLIProxyAPI ${MIN_CLIPROXY_VERSION} or newer; pin a newer version or use latest.`,
    )
  }

  private configuredVersion(): string {
    return workspace.getConfiguration('universalChatProvider').get<string>('server.version', 'latest').trim()
      || 'latest'
  }

  private updatePolicy(): UpdatePolicy {
    const value = workspace.getConfiguration('universalChatProvider').get<string>('server.updatePolicy', 'automatic')
    return value === 'manual' || value === 'suggestUpdates'
      ? value
      : 'automatic'
  }

  private requestedVersion(): string {
    return this.updatePolicy() === 'manual'
      ? this.configuredVersion()
      : 'latest'
  }

  private async bootstrap(): Promise<void> {
    if (this.bootstrapPromise === undefined) {
      this.bootstrapPromise = this.doBootstrap().catch((error: unknown) => {
        this.bootstrapPromise = undefined
        throw error
      })
    }
    return this.bootstrapPromise
  }

  private async doBootstrap(): Promise<void> {
    const state = await provisionManagedState({
      context: this.context,
      output: this.output,
      requestedVersion: () => this.requestedVersion(),
      inspectServer: async baseUrl => this.inspectServer(baseUrl),
      onUnexpectedExit: () => this.setStatus('error'),
    })
    this.paths = state.paths
    this.server = state.server
    this.managementKey = state.managementKey
    this.disposables.push(...watchCredentialFiles(state.paths.authDir, () => {
      // Turns the Antigravity plugin off once its last account is gone, and back on when one returns.
      void this.server?.rewriteConfig().catch(error => this.output.appendLine(`Could not update the managed config: ${errorMessage(error)}`))
      this.scheduleRefresh()
    }))
    this.startLogMaintenance(join(state.paths.authDir, 'logs'), join(state.paths.root, 'log-maintenance.lock'))
    if (this.logTailer === undefined) {
      this.logTailer = new LogTailer(state.paths.logPath, this.serverOutput).start()
      this.disposables.push(this.logTailer)
    }
  }

  private startLogMaintenance(logDir: string, lockPath: string): void {
    if (this.logMaintenanceTimer !== undefined)
      return
    const run = async (): Promise<void> => {
      try {
        await withOperationLock(lockPath, async () => maintainRequestLogs(logDir))
      }
      catch (error) {
        this.output.appendLine(`Request log maintenance failed: ${errorMessage(error)}`)
      }
    }
    void run()
    this.logMaintenanceTimer = setInterval(() => void run(), 60 * 60 * 1000)
  }

  private async inspectServer(baseUrl: string): Promise<string | undefined | false> {
    if (this.managementKey === undefined)
      return false
    try {
      return await new ManagementClient(baseUrl, this.managementKey).serverVersion()
    }
    catch {
      return false
    }
  }

  private async notifyAccountsChanged(): Promise<void> {
    this.lastQuotaRefreshAt = 0
    await this.pinAccounts()
    await this.refreshListener?.()
  }

  async refreshModelCatalog(): Promise<void> {
    const management = await this.managementForStatus()
    if (management !== undefined) {
      await new ManagementClient(management.baseUrl, management.key).refreshModels().catch(error => this.output.appendLine(`Model catalog refresh failed: ${errorMessage(error)}`))
    }
  }

  private async pinAccounts(): Promise<void> {
    const management = this.mode() === 'managed'
      ? this.currentManagement()
      : undefined
    if (management !== undefined) {
      await pinAccountsToProviders(new ManagementClient(management.baseUrl, management.key), message => this.output.appendLine(message))
        .catch(error => this.output.appendLine(`Could not pin accounts to their providers: ${errorMessage(error)}`))
    }
  }

  async refreshCodexCredentials(): Promise<boolean> {
    const management = await this.managementForStatus()
    if (management === undefined)
      return false
    const client = new ManagementClient(management.baseUrl, management.key)
    const files = await client.listAuthFilesRaw().catch(() => [])
    const results = await Promise.allSettled(files.flatMap(file =>
      (file.provider ?? file.type)?.toLowerCase() === 'codex' && file.name !== undefined
        ? [
            client.refreshAuthFile(file.name),
          ]
        : []))
    return results.some(result => result.status === 'fulfilled')
  }

  async refreshQuotas(minIntervalMs = 0): Promise<void> {
    if (this.quotaListener === undefined || Date.now() - this.lastQuotaRefreshAt < minIntervalMs)
      return
    this.lastQuotaRefreshAt = Date.now()
    const management = await this.managementForStatus()
    if (management === undefined)
      return
    try {
      const reports = await fetchQuotas(
        new ManagementClient(management.baseUrl, management.key),
        undefined,
        this.quotaNextFetch,
        this.quotaReports,
      )
      for (const report of reports) {
        if (report.error !== undefined) {
          this.output.appendLine(`Quota fetch failed for ${report.provider}${report.account === undefined
            ? ''
            : ` (${report.account.label})`}: ${report.error}`)
        }
      }
      this.quotaReports = reports
      this.quotaListener?.(reports)
      if (reports.some(report => report.error !== undefined))
        void this.promptExpiredSignIns()
    }
    catch (error) {
      this.output.appendLine(`Quota refresh failed: ${errorMessage(error)}`)
    }
  }

  // A foreground prompt follows a failed chat request, so it asks again even after a dismissal.
  async promptExpiredSignIns(foreground = false): Promise<void> {
    this.signInPrompt ??= this.doPromptExpiredSignIns(foreground)
      .catch(error => this.output.appendLine(`Sign-in check failed: ${errorMessage(error)}`))
      .finally(() => this.signInPrompt = undefined)
    return this.signInPrompt
  }

  private async doPromptExpiredSignIns(foreground: boolean): Promise<void> {
    const management = await this.managementForStatus()
    if (management === undefined)
      return
    const expired = (await new ManagementClient(management.baseUrl, management.key).listAuthFilesRaw())
      .filter((file): file is typeof file & { name: string } => file.requires_sign_in === true && file.name !== undefined)
    for (const name of this.signInDismissed) {
      if (!expired.some(file => file.name === name))
        this.signInDismissed.delete(name)
    }
    const file = expired.find(candidate => foreground || !this.signInDismissed.has(candidate.name))
    if (file === undefined)
      return
    const provider = (file.provider ?? file.type ?? '').toLowerCase()
    const label = LOGIN_PROVIDERS.find(entry => entry.provider === provider)?.label ?? provider
    const choice = await window.showWarningMessage(
      `Your ${label} account ${file.email ?? file.name} needs to sign in again.`,
      { modal: true, detail: file.status_message ?? 'Its sign-in expired and could not be renewed automatically.' },
      'Sign In Again',
    )
    if (choice !== 'Sign In Again') {
      this.signInDismissed.add(file.name)
      return
    }
    await this.accounts.login(provider, file.name)
    this.quotaNextFetch.clear()
    void this.refreshQuotas()
  }

  private async resolveManagement(start: boolean): Promise<ManagementEndpoint | undefined> {
    if (this.mode() === 'managed') {
      if (start) {
        await this.ensureReady()
      }
      else {
        try {
          await this.bootstrap()
          await this.server!.ensureRunning()
        }
        catch {}
      }
      const endpoint = this.currentManagement()
      if (endpoint === undefined) {
        void window.showWarningMessage('The managed CLIProxyAPI server is not ready yet. Try again in a moment.')
        return undefined
      }
      return endpoint
    }

    const key = this.externalManagementKey()
    if (key === undefined) {
      void window.showWarningMessage(
        'To manage accounts on your own server, enter its management key in the universalChatProvider.server.managementKey setting.',
      )
      return undefined
    }
    return {
      baseUrl: this.baseUrl(),
      key,
    }
  }

  private currentManagement(): ManagementEndpoint | undefined {
    const baseUrl = this.server?.baseUrl()
    if (baseUrl === undefined || this.managementKey === undefined)
      return undefined
    return { baseUrl, key: this.managementKey }
  }

  private externalManagementKey(): string | undefined {
    return workspace.getConfiguration('universalChatProvider').get<string>('server.managementKey', '').trim() || undefined
  }

  private setStatus(status: ServerStatus): void {
    this.lastStatus = status
    this.statusListener?.(status)
  }

  private async managementForStatus(): Promise<ManagementEndpoint | undefined> {
    if (this.mode() === 'external') {
      const key = this.externalManagementKey()
      return key === undefined
        ? undefined
        : {
            baseUrl: this.baseUrl(),
            key,
          }
    }
    return this.currentManagement()
  }

  private surfaceStartupError(error: unknown): void {
    this.output.appendLine(`Managed CLIProxyAPI failed to start: ${errorMessage(error)}`)
    void window.showWarningMessage(
      `CLIProxyAPI could not start: ${errorMessage(error)}`,
      'Retry',
      'Show Logs',
      'Show Server Output',
      'Use External Server',
    ).then(async (choice) => {
      if (choice === 'Retry')
        await this.ensureReady()
      else if (choice === 'Show Logs')
        this.output.show(true)
      else if (choice === 'Show Server Output')
        this.serverOutput.show(true)
      else if (choice === 'Use External Server')
        await workspace.getConfiguration('universalChatProvider').update('server.mode', 'external', ConfigurationTarget.Global)
    })
  }

  private surfaceOperationError(operation: 'restart' | 'reset' | 'update', error: unknown): void {
    const message = `Could not ${operation} CLIProxyAPI: ${errorMessage(error)}`
    this.output.appendLine(message)
    void window.showErrorMessage(message, 'Show Logs', 'Show Server Output').then((choice) => {
      if (choice === 'Show Logs')
        this.output.show(true)
      else if (choice === 'Show Server Output')
        this.serverOutput.show(true)
    })
  }
}
