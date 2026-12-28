import type { Static } from '@sinclair/typebox'
import type { CatalogModel, ModelCatalogs } from '@src/chat/models/catalog'
import type { LanguageModelChatInformation } from 'vscode'
import { Type } from '@sinclair/typebox'
import { matchCatalogModel } from '@src/chat/models/catalog-match'
import { capitalize, unique } from 'moderndash'

export const ProxyModelListEntrySchema = Type.Object({
  id: Type.String(),
  type: Type.Optional(Type.Unknown()),
  owned_by: Type.Optional(Type.String()),
  context_length: Type.Optional(Type.Number()),
  max_completion_tokens: Type.Optional(Type.Number()),
}, { additionalProperties: true })

export type ProxyModelListEntry = Static<typeof ProxyModelListEntrySchema>

const SupportedReasoningLevelSchema = Type.Object({
  effort: Type.String(),
}, { additionalProperties: true })

export const ProxyModelMetadataSchema = Type.Object({
  slug: Type.String(),
  display_name: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  context_window: Type.Optional(Type.Number()),
  max_context_window: Type.Optional(Type.Number()),
  visibility: Type.Optional(Type.String()),
  supported_in_api: Type.Optional(Type.Boolean()),
  input_modalities: Type.Optional(Type.Array(Type.String())),
  supports_parallel_tool_calls: Type.Optional(Type.Boolean()),
  supports_search_tool: Type.Optional(Type.Boolean()),
  web_search_tool_type: Type.Optional(Type.String()),
  supported_reasoning_levels: Type.Optional(Type.Array(SupportedReasoningLevelSchema)),
  default_reasoning_level: Type.Optional(Type.String()),
}, { additionalProperties: true })

export type ProxyModelMetadata = Static<typeof ProxyModelMetadataSchema>

export interface ProviderModel extends LanguageModelChatInformation {
  proxyModelId: string
  proxyOwner: string
  statusIcon?: { readonly id: string }
  isUserSelectable?: boolean
  serviceTier?: 'priority'
  reasoningLevels: readonly string[]
  reasoningEffort?: string
  supportsParallelToolCalls: boolean
  supportsWebSearch: boolean
  configurationSchema?: ModelConfigurationSchema
}

interface ModelConfigurationSchema {
  properties: {
    contextSize: {
      type: 'number'
      enum: readonly number[]
      enumItemLabels: readonly string[]
      default: number
      description: string
      group: 'tokens'
    }
    reasoningEffort?: {
      type: 'string'
      enum: readonly string[]
      enumItemLabels: readonly string[]
      default: string
      description: string
      group: 'navigation'
    }
  }
}

export interface ModelMappingOptions {
  latestOnly?: boolean
  showFastMode?: boolean
  onImageModel?: (id: string, name: string) => void
  onSkipped?: (id: string, reason: string) => void
  onCollision?: (message: string) => void
}

// The managed server namespaces each account's models as `<provider>/<model>`.
export function upstreamModelId(id: string): string {
  return id.slice(id.indexOf('/') + 1)
}

const REASONING_NAME_SUFFIX = /\s+\((?:thinking|none|minimal|low|medium|high|extra high|xhigh|max|ultra|auto)\)$/i
const OAUTH_OWNERS = new Set([
  'openai',
  'anthropic',
  'google',
  'moonshot',
  'xai',
  'antigravity',
  'google-antigravity-cli',
  'cognition',
  'meta',
])
// The effort picker replaces these; a suffix would also override the picked effort.
const AGY_ALIAS = /^agy\/default$|-(?:low|medium|med|high|xhigh|max)$/
const WEB_SEARCH_TOOL_TYPES = new Set(['text', 'text_and_image'])
const PROVIDER_ICONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/claude|anthropic/, 'chat-model-provider-claude'],
  [/gemini|google/, 'chat-model-provider-gemini'],
  [/kimi|moonshot/, 'chat-model-provider-kimi'],
  [/openai|gpt|codex|\bo[134]\b/, 'chat-model-provider-openai'],
  [/microsoft|\bmai\b/, 'chat-model-provider-microsoft'],
]

interface ModelCandidate {
  entry: ProxyModelListEntry
  detail: ProxyModelMetadata | undefined
  catalogModel: CatalogModel | undefined
  providerName: string
  baseName: string
  levels: string[]
  totalContext: number
  outputTokens: number
  modelsDev: CatalogModel | undefined
}

export function mapProxyModels(
  available: readonly ProxyModelListEntry[],
  metadata: readonly ProxyModelMetadata[],
  catalogs: ModelCatalogs,
  options: ModelMappingOptions,
): ProviderModel[] {
  const metadataById = new Map(metadata.map(model => [model.slug, model]))
  const availableIds = new Set(available.map(model => model.id))
  const seen = new Set<string>()
  const candidates: ModelCandidate[] = []

  for (const entry of available) {
    if (!entry.id || seen.has(entry.id))
      continue
    seen.add(entry.id)

    const owner = entry.owned_by?.toLowerCase()
    // The plugin's unprefixed built-ins duplicate discovered agy/ models and only stand alone when discovery fails.
    if (owner === 'google-antigravity-cli' && (AGY_ALIAS.test(entry.id) || availableIds.has(`agy/${entry.id}`)))
      continue
    const oauth = owner !== undefined && OAUTH_OWNERS.has(owner)
    const detail = oauth
      ? metadataById.get(entry.id)
      : undefined
    const modelsDevModel = matchCatalogModel(entry.id, catalogs.modelsDev)
    const catalogModel = oauth
      ? matchCatalogModel(entry.id, catalogs.router)
      : modelsDevModel
    if (entry.type === 'openai-image' || catalogModel?.type === 'openai-image' || /(?:^|\/)(?:gpt-image-|grok-imagine-image(?:-|$))/i.test(entry.id)) {
      const name = [metadataById.get(entry.id)?.display_name, catalogModel?.display_name]
        .map(value => value?.trim())
        .find(value => value !== undefined && value !== '' && value !== entry.id)
      options.onImageModel?.(entry.id, name ?? entry.id)
      continue
    }
    if (owner === 'openai' && isHiddenInCodexCatalog(detail)) {
      options.onSkipped?.(entry.id, 'model is hidden upstream')
      continue
    }
    if (!oauth && catalogModel === undefined) {
      options.onSkipped?.(entry.id, 'model is not supported: models.dev metadata is unavailable')
      continue
    }
    if (isMediaOnly(entry.id, catalogModel))
      continue

    const totalContext = oauth
      ? firstPositiveInteger(entry.context_length, detail?.context_window, catalogModel?.context_length, catalogModel?.inputTokenLimit)
      : firstPositiveInteger(catalogModel?.context_length, catalogModel?.inputTokenLimit)
    const outputTokens = oauth
      ? firstPositiveInteger(entry.max_completion_tokens, catalogModel?.max_completion_tokens, catalogModel?.outputTokenLimit)
      : firstPositiveInteger(catalogModel?.max_completion_tokens, catalogModel?.outputTokenLimit)
    if (totalContext === undefined || outputTokens === undefined) {
      options.onSkipped?.(
        entry.id,
        'model is not supported: context window and output tokens must be supplied manually',
      )
      continue
    }
    const levels = resolveReasoning(detail, catalogModel)
    const advertisedName = detail?.display_name !== undefined && detail.display_name !== entry.id
      ? detail.display_name
      : catalogModel?.display_name ?? humanizeModelId(upstreamModelId(entry.id))
    const baseName = normalizeReasoningModelName(advertisedName, levels)
    const providerName = entry.owned_by ?? catalogModel?.type ?? 'proxy'
    candidates.push({
      entry,
      detail,
      catalogModel,
      providerName,
      baseName,
      levels,
      totalContext,
      outputTokens,
      modelsDev: modelsDevModel,
    })
  }

  const visible = options.latestOnly
    ? latestReleases(candidates)
    : candidates
  const ambiguousNames = ambiguousDisplayNames(visible, options)
  const models = candidates.map((candidate) => {
    const model = toProviderModel(candidate, ambiguousNames.has(displayBaseKey(candidate)))
    // Copilot restores sessions by registered ID before the user can change models.
    if (!visible.includes(candidate))
      model.isUserSelectable = false
    return { model, fastCostMultiplier: candidate.modelsDev?.fastCostMultiplier }
  })
  models.sort((a, b) => {
    const nameOrder = a.model.name.replace(REASONING_NAME_SUFFIX, '')
      .localeCompare(b.model.name.replace(REASONING_NAME_SUFFIX, ''))
    if (nameOrder !== 0)
      return nameOrder
    return effortRank(a.model.reasoningEffort) - effortRank(b.model.reasoningEffort)
  })
  return models.flatMap(({ model, fastCostMultiplier }) =>
    options.showFastMode === false || fastCostMultiplier === undefined
      ? [model]
      : [
          model,
          toFastModel(model, fastCostMultiplier),
        ])
}

// CLIProxyAPI turns service_tier=priority into Anthropic's speed=fast, so one field drives both.
function toFastModel(model: ProviderModel, costMultiplier: number): ProviderModel {
  // Claude subscriptions bill fast mode to usage credits only, never to plan quota.
  const cost = model.proxyOwner === 'anthropic'
    ? `Usage credits, ${costMultiplier}x price`
    : `${costMultiplier}x usage`
  return {
    ...model,
    id: `${model.id}:fast`,
    name: `${model.name} (Fast Mode)`,
    detail: `${cost} · ${model.detail ?? formatProviderName(model.proxyOwner)}`,
    serviceTier: 'priority',
  }
}

function latestReleases(candidates: readonly ModelCandidate[]): ModelCandidate[] {
  // models.dev families are inconsistent across vendors, so the version-stripped id groups releases instead.
  const lineKey = (candidate: ModelCandidate): string => `${candidate.providerName}\0${candidate.entry.id.toLowerCase().replace(/[\d.-]+/g, '')}`
  const newest = new Map<string, string>()
  for (const candidate of candidates) {
    const date = candidate.modelsDev?.release_date ?? ''
    if (date > (newest.get(lineKey(candidate)) ?? ''))
      newest.set(lineKey(candidate), date)
  }
  return candidates.filter((candidate) => {
    const date = candidate.modelsDev?.release_date
    return date === undefined || date >= (newest.get(lineKey(candidate)) ?? '')
  })
}

function ambiguousDisplayNames(candidates: readonly ModelCandidate[], options: ModelMappingOptions): Set<string> {
  const ambiguous = new Set<string>()
  for (const [key, group] of Map.groupBy(candidates, displayBaseKey)) {
    if (group.length > 1) {
      ambiguous.add(key)
      options.onCollision?.(`Model display collision for ${formatProviderName(group[0]!.providerName)} "${group[0]!.baseName}": ${group.map(candidate => candidate.entry.id).join(', ')}; showing full IDs.`)
    }
  }
  return ambiguous
}

function displayBaseKey(candidate: ModelCandidate): string {
  return `${candidate.providerName}\0${candidate.baseName}`.toLowerCase()
}

function toProviderModel(candidate: ModelCandidate, useFullId: boolean): ProviderModel {
  const { entry, detail, catalogModel, providerName, levels, totalContext, outputTokens } = candidate
  const maximumContext = firstPositiveInteger(detail?.max_context_window)
  const contextSizes = maximumContext !== undefined && maximumContext > totalContext
    ? [totalContext, maximumContext]
    : [totalContext]
  const name = useFullId ? entry.id : candidate.baseName
  const familyId = catalogModel?.id ?? entry.id
  const family = familyId.slice(familyId.lastIndexOf('/') + 1).replace(/:.*/, '')
  const iconIdentity = `${family} ${providerName}`.toLowerCase()
  const statusIconId = PROVIDER_ICONS.find(([pattern]) => pattern.test(iconIdentity))?.[1]
  const displayProviderName = formatProviderName(providerName)
  const imageInput = detail?.input_modalities?.includes('image')
    ?? catalogModel?.supportedInputModalities?.some(value => value.toLowerCase() === 'image')
    ?? false
  const parallelToolCalls = detail?.supports_parallel_tool_calls
  const supportsParallelToolCalls = parallelToolCalls ?? true
  const supportsWebSearch = detail?.supports_search_tool === true
    && detail.web_search_tool_type !== undefined
    && WEB_SEARCH_TOOL_TYPES.has(detail.web_search_tool_type)
  const toolCalling = parallelToolCalls !== undefined
    || (catalogModel?.supported_parameters?.includes('tools') ?? true)
  const description = detail?.description ?? catalogModel?.description
  const tooltip = buildTooltip(name, description, displayProviderName, outputTokens, imageInput, toolCalling)
  const configurationProperties: ModelConfigurationSchema['properties'] = {
    contextSize: {
      type: 'number',
      enum: contextSizes,
      enumItemLabels: contextSizes.map(contextSize => formatTokens(contextSize + outputTokens)),
      default: totalContext,
      description: 'Context Size',
      group: 'tokens',
    },
  }

  const baseModel = {
    proxyModelId: entry.id,
    proxyOwner: providerName,
    family,
    ...(statusIconId !== undefined
      ? {
          statusIcon: { id: statusIconId },
        }
      : {}),
    version: catalogModel?.version ?? entry.id,
    maxInputTokens: contextSizes.at(-1)!,
    maxOutputTokens: outputTokens,
    supportsParallelToolCalls,
    supportsWebSearch,
    detail: displayProviderName,
    tooltip,
    configurationSchema: { properties: configurationProperties },
    capabilities: {
      imageInput,
      toolCalling,
    },
  }

  if (levels.length >= 2) {
    const ordered = [...levels].sort((a, b) => effortRank(a) - effortRank(b))
    const defaultLevel = resolveDefaultLevel(detail?.default_reasoning_level, ordered)
    configurationProperties.reasoningEffort = {
      type: 'string',
      enum: ordered,
      enumItemLabels: ordered.map(formatLevel),
      default: defaultLevel,
      description: 'Thinking Effort',
      group: 'navigation',
    }
    return {
      ...baseModel,
      id: entry.id,
      name,
      reasoningLevels: ordered,
      reasoningEffort: defaultLevel,
    }
  }

  return {
    ...baseModel,
    id: entry.id,
    name,
    reasoningLevels: levels,
  }
}

const EFFORT_RANK: Record<string, number> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
  ultra: 7,
  auto: 8,
}

function effortRank(level: string | undefined): number {
  return level === undefined
    ? -1
    : EFFORT_RANK[level] ?? 99
}

function resolveDefaultLevel(advertised: string | undefined, ordered: readonly string[]): string {
  const normalized = advertised?.trim().toLowerCase()
  if (normalized !== undefined && ordered.includes(normalized))
    return normalized
  return ordered[ordered.length - 2]!
}

function formatLevel(value: string): string {
  return value === 'xhigh'
    ? 'Extra High'
    : capitalize(value)
}

function resolveReasoning(
  metadata: ProxyModelMetadata | undefined,
  catalog: CatalogModel | undefined,
): string[] {
  const describedLevels = metadata?.supported_reasoning_levels
    ?.map(item => item.effort.trim().toLowerCase())
    .filter(Boolean)
  let levels = normalizedUnique(describedLevels ?? catalog?.thinking?.levels ?? [])

  if (levels.length === 0 && catalog?.thinking) {
    if (catalog.thinking.zero_allowed)
      levels.push('none')
    if (catalog.thinking.dynamic_allowed)
      levels.push('auto')
    if ((catalog.thinking.max ?? 0) > 0)
      levels.push('low', 'medium', 'high')
    levels = normalizedUnique(levels)
  }

  return levels
}

function isHiddenInCodexCatalog(metadata: ProxyModelMetadata | undefined): boolean {
  return metadata?.visibility?.toLowerCase() === 'hide' || metadata?.supported_in_api === false
}

function isMediaOnly(id: string, model: CatalogModel | undefined): boolean {
  const outputs = model?.supportedOutputModalities?.map(value => value.toLowerCase())
  if (outputs !== undefined && outputs.length > 0 && !outputs.includes('text'))
    return true
  return /(?:^|[-_/])(?:image|video)(?:$|[-_/])/.test(id.toLowerCase())
}

function buildTooltip(
  name: string,
  description: string | undefined,
  provider: string,
  output: number,
  imageInput: boolean,
  toolCalling: boolean,
): string {
  const capabilities = [`${formatTokens(output)} max output`]
  if (imageInput)
    capabilities.push('Vision')
  if (toolCalling)
    capabilities.push('Tools')

  const lines = [
    `${provider} via CLIProxyAPI`,
    capabilities.join(' · '),
  ]
  const summary = description?.trim()
  if (summary !== undefined && summary.length > 0 && !isNameEcho(summary, name))
    lines.unshift(endWithSentencePunctuation(summary))
  return lines.join('\n\n')
}

function endWithSentencePunctuation(text: string): string {
  return /[.!?]$/.test(text)
    ? text
    : `${text}.`
}

function isNameEcho(description: string, name: string): boolean {
  const normalize = (text: string): string =>
    text.trim().replace(/[.!?]+$/, '').replace(REASONING_NAME_SUFFIX, '').trim().toLowerCase()
  return normalize(description) === normalize(name)
}

const tokenFormat = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

function formatTokens(value: number): string {
  return tokenFormat.format(value)
}

function formatProviderName(value: string): string {
  const apps: Record<string, string> = {
    'anthropic': 'Claude Code',
    'openai': 'Codex',
    'antigravity': 'Antigravity',
    'google-antigravity-cli': 'Antigravity',
    'xai': 'Grok',
  }
  const normalized = value.trim()
  return apps[normalized.toLowerCase()]
    ?? normalized.replace(/[a-z][\w'-]*/gi, word => capitalize(word))
}

function humanizeModelId(id: string): string {
  return id.replace(/[-_/]+/g, ' ').replace(/[a-z][\w.]*/gi, word => capitalize(word))
}

function normalizeReasoningModelName(name: string, levels: readonly string[]): string {
  if (levels.length < 2)
    return name
  return name.replace(REASONING_NAME_SUFFIX, '')
}

function firstPositiveInteger(...values: Array<number | undefined>): number | undefined {
  for (const value of values) {
    if (value !== undefined && Number.isFinite(value) && value > 0)
      return Math.floor(value)
  }
  return undefined
}

function normalizedUnique(values: readonly string[]): string[] {
  return unique(values.map(value => value.trim().toLowerCase()).filter(Boolean))
}
