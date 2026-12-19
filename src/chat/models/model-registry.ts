import type { ProviderModel } from '@src/chat/models/model'
import type { CredentialStore } from '@src/cliproxy/configuration/credentials'
import type { ModelListChange, ProxyConnection } from '@src/cliproxy/connection'
import type { CancellationToken, Event, OutputChannel } from 'vscode'
import { fetchCatalog } from '@src/chat/models/catalog'
import { mapProxyModels } from '@src/chat/models/model'
import { isProxyCredentialRejection } from '@src/cliproxy/api/errors'
import { CLIProxyClient } from '@src/cliproxy/api/proxy-client'
import { errorMessage } from '@src/shared/errors'
import { sleep } from 'moderndash'
import { EventEmitter, window, workspace } from 'vscode'

export interface ModelRegistryHooks {
  acquireApiKey: () => Promise<string | undefined>
  onCredentialsRejected: () => void
  onCredentialsAccepted: () => void
}

const REFRESH_TTL_MS = 15_000
const MODEL_READY_POLL_MS = 50
const MODEL_READY_TIMEOUT_MS = 5_000

interface ModelSnapshot {
  models: ProviderModel[]
  availableIds?: Set<string>
}

export class ModelRegistry {
  private readonly changeEmitter = new EventEmitter<void>()
  private cachedModels: ProviderModel[] = []
  private cachedImageModels = new Map<string, string>()
  private cachedFingerprint = ''
  private generation = 0
  private readonly loggedSkips = new Set<string>()
  private previousCollisions = new Set<string>()
  private lastRefreshAt = 0
  private refreshPromise: Promise<ModelSnapshot> | undefined

  readonly onDidChange: Event<void> = this.changeEmitter.event

  constructor(
    private readonly connection: ProxyConnection,
    private readonly credentials: CredentialStore,
    private readonly output: OutputChannel,
    private readonly hooks: ModelRegistryHooks,
  ) {}

  dispose(): void {
    this.generation++
    this.changeEmitter.dispose()
  }

  snapshot(): ProviderModel[] {
    return this.cachedModels
  }

  get imageModels(): ReadonlyMap<string, string> {
    return this.cachedImageModels
  }

  reset(): void {
    this.generation++
    this.cachedModels = []
    this.cachedImageModels.clear()
    this.cachedFingerprint = ''
    this.previousCollisions.clear()
    this.lastRefreshAt = 0
    this.changeEmitter.fire()
  }

  async refresh(interactive: boolean, token?: CancellationToken): Promise<ProviderModel[]> {
    if (!this.refreshPromise && Date.now() - this.lastRefreshAt < REFRESH_TTL_MS)
      return this.cachedModels
    return (await this.discover(interactive, token)).models
  }

  private async discover(interactive: boolean, token?: CancellationToken): Promise<ModelSnapshot> {
    this.refreshPromise ??= this.discoverModels(interactive, token).finally(() => {
      this.refreshPromise = undefined
    })
    return this.refreshPromise
  }

  async forceRefresh(interactive = true, change?: ModelListChange): Promise<ProviderModel[]> {
    const generation = this.generation
    const deadline = Date.now() + MODEL_READY_TIMEOUT_MS
    do {
      if (this.refreshPromise !== undefined)
        await this.refreshPromise
      this.lastRefreshAt = 0
      const { models, availableIds: ids } = await this.discover(interactive)
      if (!change || !ids || (change.added.every(id => ids.has(id)) && change.removed.every(id => !ids.has(id))))
        return models
      if (Date.now() >= deadline) {
        this.output.appendLine('Timed out waiting for CLIProxyAPI to apply the endpoint model change.')
        break
      }
      await sleep(MODEL_READY_POLL_MS)
    } while (this.generation === generation)
    return this.cachedModels
  }

  private async discoverModels(interactive: boolean, token?: CancellationToken): Promise<ModelSnapshot> {
    await this.connection.ensureReady()
    let apiKey = await this.credentials.get()
    if (apiKey === undefined && interactive)
      apiKey = await this.hooks.acquireApiKey()
    if (apiKey === undefined)
      return { models: [] }

    const controller = new AbortController()
    const cancellation = token?.onCancellationRequested(() => controller.abort())
    try {
      const client = new CLIProxyClient(this.connection.baseUrl(), apiKey)
      const [catalogs, discovery] = await Promise.all([
        fetchCatalog(controller.signal),
        client.discover(controller.signal),
      ])
      const collisions = new Set<string>()
      const skipped = new Map<string, string[]>()
      const imageModels: [string, string][] = []
      const config = workspace.getConfiguration('universalChatProvider')
      const models = mapProxyModels(discovery.available, discovery.metadata, catalogs, {
        onImageModel: (id, name) => imageModels.push([id, name]),
        latestOnly: config.get<boolean>('models.showLatestOnly', false),
        showFastMode: config.get<boolean>('models.showFastMode', true),
        onSkipped: (id, reason) => skipped.set(reason, [
          ...skipped.get(reason) ?? [],
          id,
        ]),
        onCollision: message => collisions.add(message),
      })
      for (const [reason, ids] of skipped) {
        const message = `Skipped ${ids.length === 1
          ? 'model'
          : `${ids.length} models`} (${reason}): ${ids.sort().join(', ')}.`
        if (!this.loggedSkips.has(message)) {
          this.loggedSkips.add(message)
          this.output.appendLine(message)
        }
      }
      for (const collision of collisions) {
        if (!this.previousCollisions.has(collision))
          this.output.appendLine(collision)
      }
      imageModels.sort(([a], [b]) => a.localeCompare(b))
      this.previousCollisions = collisions
      const fingerprint = JSON.stringify([models, imageModels])
      if (fingerprint !== this.cachedFingerprint) {
        this.cachedImageModels = new Map(imageModels)
        const countChanged = models.length !== this.cachedModels.length
        this.cachedFingerprint = fingerprint
        this.cachedModels = models
        this.changeEmitter.fire()
        if (countChanged)
          this.output.appendLine(`Discovered ${models.length} CLIProxyAPI chat models at ${this.connection.baseUrl()}.`)
      }
      this.lastRefreshAt = Date.now()
      this.hooks.onCredentialsAccepted()
      return {
        models: this.cachedModels,
        availableIds: new Set(discovery.available.map(model => model.id)),
      }
    }
    catch (error) {
      this.output.appendLine(`Model discovery failed: ${errorMessage(error)}`)
      if (isProxyCredentialRejection(error))
        this.hooks.onCredentialsRejected()
      else if (interactive)
        void window.showErrorMessage(`CLIProxyAPI model discovery failed: ${errorMessage(error)}`)
      return { models: this.cachedModels }
    }
    finally {
      cancellation?.dispose()
    }
  }
}
