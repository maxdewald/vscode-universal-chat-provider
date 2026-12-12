import type { ProviderModel } from '@src/chat/models/model'
import type { CompletionDeps } from '@src/chat/requests/completion'
import type { ModelListChange, ProxyConnection } from '@src/cliproxy/connection'
import type { QuotaReport } from '@src/cliproxy/quota/quota'
import type {
  CancellationToken,
  ExtensionContext,
  LanguageModelChatProvider,
  LanguageModelChatRequestMessage,
  LanguageModelResponsePart,
  OutputChannel,
  PrepareLanguageModelChatModelOptions,
  Progress,
  ProvideLanguageModelChatResponseOptions,
} from 'vscode'
import { CredentialFlows } from '@src/chat/credentials/credential-flows'
import { CacheMetricsTracker, createContextUsagePart } from '@src/chat/diagnostics/cache-metrics'
import { ModelRegistry } from '@src/chat/models/model-registry'
import { detectCompaction } from '@src/chat/requests/compaction'
import { streamCompletion } from '@src/chat/requests/completion'
import { estimateTokens } from '@src/chat/requests/estimate'
import { isHistoryCutAtMarker, reasoningMarkerPart, reasoningThinkingMetadata } from '@src/chat/requests/reasoning-replay'
import { buildRequest } from '@src/chat/requests/request-builder'
import { ToolLayouts } from '@src/chat/requests/tool-layout'
import { repairToolName } from '@src/chat/requests/tool-names'
import { CredentialStore } from '@src/cliproxy/configuration/credentials'
import { remainingForModel } from '@src/cliproxy/quota/quota'
import { runMigrations } from '@src/migrations/index'
import { errorMessage } from '@src/shared/errors'
import * as vscode from 'vscode'
import {
  LanguageModelTextPart,
  LanguageModelToolCallPart,
} from 'vscode'

const UCP_PREFIX = 'universal-chat-provider/'
const UTILITY_SUFFIX = ':utility-'
const UTILITY_SETTINGS = ['utilityModel', 'utilitySmallModel'] as const

interface HostChatResponseOptions {
  modelConfiguration?: { contextSize?: number, reasoningEffort?: string }
  requestInitiator?: string
}

export function utilityModelId(modelId: string, effort: string): string {
  return `${modelId}${UTILITY_SUFFIX}${effort}`
}

// Not yet in the published @types/vscode this project pins; present at runtime in Copilot Chat.
const LanguageModelThinkingPart = (vscode as Record<string, unknown>)['LanguageModelThinkingPart'] as new (value: string, id?: string, metadata?: object) => LanguageModelResponsePart

export class UniversalChatProvider implements LanguageModelChatProvider<ProviderModel> {
  private readonly credentials: CredentialStore
  private readonly registry: ModelRegistry
  private readonly credentialFlows: CredentialFlows
  private readonly cacheMetrics: CacheMetricsTracker
  private readonly toolLayouts = new ToolLayouts()
  private readonly modelsChanged = new vscode.EventEmitter<void>()
  private readonly disposables: vscode.Disposable[] = []
  private quotaReports: QuotaReport[] = []
  private lastUsedModel: { proxyModelId: string, proxyOwner: string, name: string } | undefined
  onActivity: ((model: ProviderModel, foreground: boolean) => void) | undefined
  onSignInRequired: (() => void) | undefined

  constructor(
    context: ExtensionContext,
    private readonly output: OutputChannel,
    private readonly connection: ProxyConnection,
    private readonly onSignIn?: () => Promise<void>,
  ) {
    this.credentials = new CredentialStore(context)
    this.registry = new ModelRegistry(connection, this.credentials, output, {
      acquireApiKey: async () => this.credentialFlows.acquireApiKey(),
      onCredentialsRejected: () => void this.credentialFlows.showCredentialRecovery(),
      onCredentialsAccepted: () => this.credentialFlows.markCredentialsAccepted(),
    })
    this.credentialFlows = new CredentialFlows(this.credentials, this.registry)
    this.cacheMetrics = new CacheMetricsTracker(context, output)
    this.disposables.push(
      this.registry.onDidChange(() => {
        // Antigravity CLI models are unprefixed by design, so they never hold the migration back.
        const proxyModelIds = this.registry.snapshot().filter(model => model.proxyOwner !== 'google-antigravity-cli').map(model => model.proxyModelId)
        void runMigrations(context.globalState, { proxyModelIds }, message => output.appendLine(message))
          .catch(error => output.appendLine(`Migrations failed: ${errorMessage(error)}`))
        this.modelsChanged.fire()
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (UTILITY_SETTINGS.some(setting => event.affectsConfiguration(`chat.${setting}`)))
          this.modelsChanged.fire()
        if (event.affectsConfiguration('universalChatProvider.models.showLatestOnly'))
          void this.registry.forceRefresh(false)
      }),
    )
  }

  readonly onDidChangeLanguageModelChatInformation = this.modelsChanged.event

  setQuotas(reports: QuotaReport[]): void {
    this.quotaReports = reports
  }

  fastModel(model: ProviderModel): ProviderModel | undefined {
    return this.registry.snapshot().find(candidate => candidate.id === `${model.id}:fast`)
  }

  currentModelQuota(): { name: string, remainingPercent: number } | undefined {
    if (this.lastUsedModel === undefined)
      return undefined
    const remaining = remainingForModel(this.quotaReports, this.lastUsedModel)
    return remaining === undefined
      ? undefined
      : { name: this.lastUsedModel.name, remainingPercent: remaining }
  }

  quotaSections(): Array<{ title: string, entries: Array<{ name: string, remainingPercent: number | undefined, balance?: { amount: number, currency: string, suffix: 'left' | 'used' }, resetsAt?: number }> }> {
    const sections: Array<{ title: string, entries: Array<{ name: string, remainingPercent: number | undefined, balance?: { amount: number, currency: string, suffix: 'left' | 'used' }, resetsAt?: number }> }> = []
    for (const [provider, title] of [
      ['codex', 'Codex'],
      ['claude', 'Claude'],
      ['antigravity', 'Antigravity'],
      ['grok', 'Grok'],
      ['kimi', 'Kimi'],
    ] as const) {
      const reports = this.quotaReports.filter(r => r.provider === provider)
      const multiple = reports.length > 1
      for (const report of reports) {
        sections.push({
          title: multiple && report.account !== undefined
            ? `${title} (${report.account.label})`
            : title,
          // An account whose quota has not loaded yet still gets a row, so the menu shows it as pending.
          entries: report.windows.length === 0
            ? [
                { name: 'Quota', remainingPercent: undefined },
              ]
            : report.windows.map(window => ({
                name: window.label,
                remainingPercent: window.remainingPercent,
                ...(window.balance === undefined
                  ? {}
                  : { balance: window.balance }),
                ...(window.resetsAt === undefined
                  ? {}
                  : { resetsAt: window.resetsAt }),
              })),
        })
      }
    }
    return sections
  }

  dispose(): void {
    for (const disposable of this.disposables)
      disposable.dispose()
    this.modelsChanged.dispose()
    this.registry.dispose()
    this.cacheMetrics.dispose()
  }

  async initialize(): Promise<void> {
    await this.connection.ensureReady()
    if (await this.credentials.get() === undefined) {
      await this.credentialFlows.showOnboarding()
      return
    }
    await this.registry.forceRefresh(false)
  }

  async provideLanguageModelChatInformation(
    options: PrepareLanguageModelChatModelOptions,
    token: CancellationToken,
  ): Promise<ProviderModel[]> {
    if (token.isCancellationRequested)
      return []
    // Interactive resolve (silent:false) only happens when the user picks us in "Add Models",
    // so open the account login flow first; the refresh then shows whatever they connected.
    if (!options.silent && this.onSignIn !== undefined) {
      await this.onSignIn()
      return withUtilityAliases(await this.registry.forceRefresh(false))
    }
    return withUtilityAliases(await this.registry.refresh(!options.silent, token))
  }

  async provideLanguageModelChatResponse(
    model: ProviderModel,
    messages: readonly LanguageModelChatRequestMessage[],
    options: ProvideLanguageModelChatResponseOptions,
    progress: Progress<LanguageModelResponsePart>,
    token: CancellationToken,
  ): Promise<void> {
    // Host-only fields used by Copilot Chat; not in the public ProvideLanguageModelChatResponseOptions type.
    const requestOptions = options as HostChatResponseOptions
    const compaction = detectCompaction(messages)
    const targetModel = compaction === 'separate'
      ? this.compactionModel(model, messages)
      : model
    this.lastUsedModel = { proxyModelId: targetModel.proxyModelId, proxyOwner: targetModel.proxyOwner, name: targetModel.name }
    const utilityRequest = model.id.includes(UTILITY_SUFFIX)
    const chosenEffort = compaction !== undefined
      // Compaction is prose over a transcript-sized prompt, so the lowest level is what makes it fast.
      ? targetModel.reasoningLevels[0]
      : utilityRequest
        ? model.reasoningEffort
        : requestOptions.modelConfiguration?.reasoningEffort ?? targetModel.reasoningEffort
    const isClaude = targetModel.proxyOwner.toLowerCase() === 'anthropic'
    const webSearchSetting = isClaude
      ? 'claude.webSearch'
      : targetModel.supportsWebSearch ? 'codex.webSearch' : undefined
    const webSearch = !utilityRequest
      && compaction === undefined
      && webSearchSetting !== undefined
      && vscode.workspace.getConfiguration('universalChatProvider').get<boolean>(webSearchSetting, true)
    if (isHistoryCutAtMarker(messages))
      throw new Error('VS Code sent this session without its earlier messages, so the model would lose your request. Start a new session.')
    const request = await buildRequest(targetModel, messages, options, {
      reasoningEffort: chosenEffort,
      omitTools: compaction !== undefined,
      webSearch,
      toolLayouts: this.toolLayouts,
    })
    const repairableTools = isClaude
      ? options.tools?.map(tool => tool.name) ?? []
      : []
    const toolName = (name: string): string => {
      const repaired = repairToolName(name, repairableTools)
      if (repaired !== name)
        this.output.appendLine(`[tools] repaired model=${targetModel.proxyModelId} from=${name} to=${repaired}`)
      else if (repairableTools.length > 0 && !repairableTools.includes(name))
        this.output.appendLine(`[tools] undeclared model=${targetModel.proxyModelId} name=${name}`)
      return repaired
    }
    const recordUsage = this.cacheMetrics.start({
      model: targetModel.proxyModelId,
      promptCacheKey: request.prompt_cache_key,
      reasoningEffort: request.reasoning?.effort,
      inputItems: request.input,
    })
    try {
      await streamCompletion(
        this.completionDeps(),
        request,
        {
          onText: (delta) => {
            progress.report(new LanguageModelTextPart(delta))
          },
          onThinking: (delta, id) => {
            progress.report(new LanguageModelThinkingPart(delta, id))
          },
          onReasoning: (items, thinkingId) => {
            progress.report(new LanguageModelThinkingPart('', thinkingId, reasoningThinkingMetadata(targetModel.proxyModelId, items)))
          },
          onResponseReasoning: (items) => {
            progress.report(reasoningMarkerPart(targetModel.proxyModelId, items))
          },
          onToolCall: (callId, name, input) =>
            progress.report(new LanguageModelToolCallPart(callId, toolName(name), input)),
          onUsage: (usage) => {
            recordUsage(usage)
            const part = createContextUsagePart(usage)
            if (part !== undefined)
              progress.report(part)
          },
        },
        token,
      )
    }
    catch (error) {
      const effort = request.reasoning?.effort
      this.output.appendLine(
        `[request] failed model=${targetModel.proxyModelId}`
        + `${effort === undefined
          ? ''
          : ` effort=${effort}`}`
          + ` error=${errorMessage(error)}`,
      )
      if (utilityRequest || compaction !== undefined)
        void vscode.window.showErrorMessage(`Utility model request failed: ${errorMessage(error)}`)
      // Copilot Chat renders `message: stack` and a LanguageModelError gets a fresh stack after IPC; others keep its code.
      if (requestOptions.requestInitiator !== 'github.copilot-chat')
        throw error
      const plain = new Error(errorMessage(error))
      plain.stack = ''
      throw plain
    }
    finally {
      this.onActivity?.(targetModel, !utilityRequest && compaction === undefined)
    }
  }

  async provideTokenCount(
    _model: ProviderModel,
    value: string | LanguageModelChatRequestMessage,
    token: CancellationToken,
  ): Promise<number> {
    if (token.isCancellationRequested)
      return 0
    return estimateTokens(value)
  }

  async getModels(interactive: boolean, token?: CancellationToken): Promise<readonly ProviderModel[]> {
    return this.registry.refresh(interactive, token)
  }

  async forceRefresh(interactive = true, change?: ModelListChange): Promise<ProviderModel[]> {
    return this.registry.forceRefresh(interactive, change)
  }

  async configure(): Promise<void> {
    return this.credentialFlows.configure()
  }

  async clearCredentials(): Promise<void> {
    return this.credentialFlows.clearCredentials()
  }

  // Falls back to the current model, which still gets the lowest reasoning level and no tools.
  private compactionModel(current: ProviderModel, messages: readonly LanguageModelChatRequestMessage[]): ProviderModel {
    const configured = vscode.workspace.getConfiguration('chat').get<string>('utilityModel', '').trim()
    if (!configured.startsWith(UCP_PREFIX))
      return current
    const configuredId = configured.slice(UCP_PREFIX.length).split(UTILITY_SUFFIX)[0]!
    const utility = this.registry.snapshot().find(candidate => candidate.id === configuredId)
    if (utility === undefined)
      return current
    const promptTokens = messages.reduce((total, message) => total + estimateTokens(message), 0)
    const utilityContext = utility.configurationSchema?.properties.contextSize.default ?? utility.maxInputTokens
    return promptTokens <= utilityContext
      ? utility
      : current
  }

  private completionDeps(): CompletionDeps {
    return {
      connection: this.connection,
      credentials: this.credentials,
      onCredentialsRejected: () => void this.credentialFlows.showCredentialRecovery(),
      onSignInRequired: () => this.onSignInRequired?.(),
    }
  }
}

export function withUtilityAliases(models: readonly ProviderModel[]): ProviderModel[] {
  const wanted = configuredUtilityAliases()
  return models.flatMap((model) => {
    const efforts = model.reasoningLevels.filter(effort => wanted.has(utilityModelId(model.id, effort)))
    return [
      model,
      ...efforts.map(effort => toUtilityAlias(model, effort)),
    ]
  })
}

function toUtilityAlias(model: ProviderModel, effort: string): ProviderModel {
  const { reasoningEffort: _, ...properties } = model.configurationSchema?.properties ?? {}
  return {
    ...model,
    id: utilityModelId(model.id, effort),
    name: `${model.name} (Selected Utility Model)`,
    reasoningEffort: effort,
    reasoningLevels: [effort],
    isUserSelectable: false,
    ...(model.configurationSchema === undefined
      ? {}
      : {
          configurationSchema: { properties } as typeof model.configurationSchema,
        }),
  }
}

function configuredUtilityAliases(): Set<string> {
  const chat = vscode.workspace.getConfiguration('chat')
  return new Set(UTILITY_SETTINGS
    .map(setting => chat.get<string>(setting, '').trim())
    .filter(value => value.startsWith(UCP_PREFIX) && value.includes(UTILITY_SUFFIX))
    .map(value => value.slice(UCP_PREFIX.length)))
}
