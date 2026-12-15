import type { ExtensionContext, OutputChannel, StatusBarItem } from 'vscode'
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Type } from '@sinclair/typebox'
import { errorMessage } from '@src/shared/errors'
import { asValue } from '@src/shared/json'
import { memoize } from 'moderndash'
import { LanguageModelDataPart, StatusBarAlignment, window, workspace } from 'vscode'

const LOG_FILE = 'debug.jsonl'
const DIVERGED_CONTENT_CAP = 6000
const DIVERGED_CONTENT_LEAD = 200
const MAX_THREADS_PER_CACHE_KEY = 8
const MAX_TRACKED_CACHE_KEYS = 32

type UsageShape = 'anthropic' | 'openai' | 'unknown' | 'unavailable'

export interface UsageSummary {
  shape: UsageShape
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  uncachedInputTokens: number
  outputTokens: number
  hitRate: number | undefined
}

interface UsageContext {
  model: string
  promptCacheKey?: string | undefined
  reasoningEffort?: string | undefined
  inputItems?: readonly unknown[] | undefined
}

interface CrossTurnDiff {
  stablePrefixLen: number
  totalItems: number
  diverged: { index: number, before: string, after: string }[]
}

function stablePrefixLength(prev: readonly unknown[], cur: readonly unknown[]): number {
  let stable = 0
  while (stable < prev.length && stable < cur.length && JSON.stringify(prev[stable]) === JSON.stringify(cur[stable]))
    stable++
  return stable
}

function crossTurnDiff(prev: readonly unknown[], cur: readonly unknown[], stable: number): CrossTurnDiff {
  const diverged: CrossTurnDiff['diverged'] = []
  for (let i = stable; i < Math.min(prev.length, cur.length); i++) {
    const before = JSON.stringify(prev[i]) ?? ''
    const after = JSON.stringify(cur[i]) ?? ''
    if (before !== after) {
      diverged.push({
        index: i,
        ...windowDiff(before, after),
      })
    }
  }
  return { stablePrefixLen: stable, totalItems: cur.length, diverged }
}

function windowDiff(before: string, after: string): { before: string, after: string } {
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head])
    head++
  const start = Math.max(0, head - DIVERGED_CONTENT_LEAD)
  const slice = (text: string): string => {
    const end = start + DIVERGED_CONTENT_LEAD + DIVERGED_CONTENT_CAP
    const lead = start > 0
      ? `…(+${start})`
      : ''
    const tail = end < text.length
      ? `…(+${text.length - end})`
      : ''
    return `${lead}${text.slice(start, end)}${tail}`
  }
  return {
    before: slice(before),
    after: slice(after),
  }
}

function formatPrefixLine(model: string, diff: CrossTurnDiff): string {
  const base = `[prefix] ${model}: ${diff.stablePrefixLen}/${diff.totalItems} items stable`
  const first = diff.diverged[0]
  if (first === undefined)
    return `${base} (append-only)`
  const delta = first.after.length - first.before.length
  const sign = delta >= 0
    ? '+'
    : ''
  return `${base}; broke@${first.index} Δ${sign}${delta} (${first.before.length}→${first.after.length} chars)`
}

const UsageDetailsSchema = Type.Object({
  cache_write_tokens: Type.Optional(Type.Number()),
  cached_tokens: Type.Optional(Type.Number()),
})

const UsageRecordSchema = Type.Object({
  output_tokens: Type.Optional(Type.Number()),
  completion_tokens: Type.Optional(Type.Number()),
  cache_read_input_tokens: Type.Optional(Type.Number()),
  cache_creation_input_tokens: Type.Optional(Type.Number()),
  input_tokens: Type.Optional(Type.Number()),
  prompt_tokens: Type.Optional(Type.Number()),
  input_tokens_details: Type.Optional(UsageDetailsSchema),
  prompt_tokens_details: Type.Optional(UsageDetailsSchema),
})

const ObjectSchema = Type.Object({}, { additionalProperties: true })

export function normalizeUsage(usage: unknown): UsageSummary {
  const rawRecord = asValue(ObjectSchema, usage)
  if (rawRecord === undefined || Object.keys(rawRecord).length === 0) {
    return {
      shape: 'unavailable',
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      uncachedInputTokens: 0,
      outputTokens: 0,
      hitRate: undefined,
    }
  }
  const record = asValue(UsageRecordSchema, usage) ?? {}
  const output = record.output_tokens ?? record.completion_tokens ?? 0

  const cacheRead = record.cache_read_input_tokens
  const cacheWrite = record.cache_creation_input_tokens
  if (cacheRead !== undefined || cacheWrite !== undefined) {
    const read = cacheRead ?? 0
    const write = cacheWrite ?? 0
    const uncached = record.input_tokens ?? 0
    const total = read + write + uncached
    return {
      shape: 'anthropic',
      inputTokens: total,
      cacheReadTokens: read,
      cacheWriteTokens: write,
      uncachedInputTokens: uncached,
      outputTokens: output,
      hitRate: total > 0
        ? read / total
        : undefined,
    }
  }

  const details = record.input_tokens_details ?? record.prompt_tokens_details
  if (details?.cached_tokens !== undefined || details?.cache_write_tokens !== undefined) {
    const total = record.input_tokens ?? record.prompt_tokens ?? 0
    const read = details.cached_tokens ?? 0
    const write = details.cache_write_tokens ?? 0
    return {
      shape: 'openai',
      inputTokens: total,
      cacheReadTokens: read,
      cacheWriteTokens: write,
      uncachedInputTokens: Math.max(0, total - read - write),
      outputTokens: output,
      hitRate: total > 0
        ? read / total
        : undefined,
    }
  }

  const total = record.input_tokens ?? record.prompt_tokens ?? 0
  return {
    shape: 'unknown',
    inputTokens: total,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    uncachedInputTokens: total,
    outputTokens: output,
    hitRate: undefined,
  }
}

export function createContextUsagePart(usage: unknown): LanguageModelDataPart | undefined {
  const summary = normalizeUsage(usage)
  const { inputTokens, outputTokens, cacheReadTokens } = summary
  if (inputTokens <= 0 && outputTokens <= 0)
    return undefined
  return LanguageModelDataPart.json({
    prompt_tokens: inputTokens,
    completion_tokens: outputTokens,
    total_tokens: inputTokens + outputTokens,
    ...(summary.shape !== 'unknown'
      ? {
          prompt_tokens_details: { cached_tokens: cacheReadTokens },
        }
      : {}),
  }, 'usage')
}

function formatHitRate(hitRate: number | undefined): string {
  return hitRate === undefined
    ? 'n/a'
    : `${Math.round(hitRate * 100)}%`
}

export function formatUsageLine(
  model: string,
  summary: UsageSummary,
  raw?: unknown,
  reasoningEffort?: string,
): string {
  const effort = reasoningEffort !== undefined && reasoningEffort.length > 0
    ? ` effort=${reasoningEffort}`
    : ''
  if (summary.shape === 'unavailable')
    return `[usage] ${model}:${effort} input=n/a cached=n/a write=n/a output=n/a hit=n/a (unavailable)`
  const cached = summary.shape === 'unknown'
    ? 'n/a'
    : summary.cacheReadTokens
  const base = `[usage] ${model}:${effort} input=${summary.inputTokens} cached=${cached}`
    + ` write=${summary.cacheWriteTokens} output=${summary.outputTokens} hit=${formatHitRate(summary.hitRate)}`
  if (summary.shape !== 'unknown')
    return base
  return `${base} raw=${JSON.stringify(raw)}`
}

export class CacheMetricsTracker {
  private readonly statusBar: StatusBarItem
  private readonly recentHitRates: number[] = []
  // Subagents share their parent's cache key, so each key can carry several interleaved threads.
  // Memoized to hand back the same mutable list per key; maxSize forgets the least recently used conversations.
  private readonly threadsFor = memoize((_cacheKey: string): (readonly unknown[])[] => [], { maxSize: MAX_TRACKED_CACHE_KEYS })
  private writes: Promise<void> = Promise.resolve()

  constructor(
    private readonly context: ExtensionContext,
    private readonly output: OutputChannel,
  ) {
    this.statusBar = window.createStatusBarItem(StatusBarAlignment.Right, 99)
    this.statusBar.command = 'universalChatProvider.showLogs'
    if (this.enabled())
      this.updateStatusBar()
    else
      this.statusBar.hide()
  }

  // The diff runs once usage arrives, off the request path.
  start(context: UsageContext): (usage: unknown) => void {
    const { promptCacheKey: cacheKey, inputItems: items } = context
    if (!this.enabled() || cacheKey === undefined || items === undefined)
      return usage => this.record(usage, context, undefined)
    const threads = this.threadsFor(cacheKey)
    const candidates = [...threads]
    // Failed requests never report usage, so the cap also holds here.
    if (threads.length > MAX_THREADS_PER_CACHE_KEY)
      threads.shift()
    threads.push(items)
    return (usage) => {
      let best: readonly unknown[] | undefined
      let stable = 0
      for (const thread of candidates) {
        const prefix = stablePrefixLength(thread, items)
        if (prefix >= stable) {
          best = thread
          stable = prefix
        }
      }
      const matched = best !== undefined && stable > 0
        ? threads.indexOf(best)
        : -1
      if (matched >= 0)
        threads.splice(matched, 1)
      else if (threads.length > MAX_THREADS_PER_CACHE_KEY)
        threads.shift()
      this.record(usage, context, best === undefined
        ? undefined
        : crossTurnDiff(best, items, stable))
    }
  }

  private record(usage: unknown, context: UsageContext, diff: CrossTurnDiff | undefined): void {
    const summary = normalizeUsage(usage)
    this.output.appendLine(formatUsageLine(context.model, summary, usage, context.reasoningEffort))
    if (!this.enabled()) {
      this.statusBar.hide()
      return
    }
    if (diff !== undefined)
      this.output.appendLine(formatPrefixLine(context.model, diff))
    if (summary.hitRate !== undefined) {
      this.recentHitRates.push(summary.hitRate)
      if (this.recentHitRates.length > 3)
        this.recentHitRates.shift()
    }
    this.updateStatusBar()
    this.append(summary, context, usage, diff)
  }

  dispose(): void {
    this.statusBar.dispose()
  }

  async flush(): Promise<void> {
    await this.writes
  }

  private enabled(): boolean {
    return workspace.getConfiguration('universalChatProvider').get<string>('debugLevel', 'off') !== 'off'
  }

  private updateStatusBar(): void {
    const count = this.recentHitRates.length
    const rate = formatHitRate(count > 0
      ? this.recentHitRates.reduce((sum, hitRate) => sum + hitRate, 0) / count
      : undefined)
    this.statusBar.text = `$(database) ${rate} cached`
    this.statusBar.tooltip = `Average prompt cache hit rate (last ${count} report${count === 1
      ? ''
      : 's'}): ${rate}`
    this.statusBar.show()
  }

  private append(summary: UsageSummary, context: UsageContext, raw: unknown, diff: CrossTurnDiff | undefined): void {
    const entry = {
      ts: new Date().toISOString(),
      model: context.model,
      promptCacheKey: context.promptCacheKey,
      reasoningEffort: context.reasoningEffort ?? null,
      shape: summary.shape,
      inputTokens: summary.inputTokens,
      cacheReadTokens: summary.cacheReadTokens,
      cacheWriteTokens: summary.cacheWriteTokens,
      uncachedInputTokens: summary.uncachedInputTokens,
      outputTokens: summary.outputTokens,
      hitRate: summary.hitRate ?? null,
      crossTurn: diff ?? null,
      raw: raw ?? null,
    }
    const directory = this.context.globalStorageUri.fsPath
    const file = join(directory, LOG_FILE)
    this.writes = this.writes
      .then(async () => {
        await mkdir(directory, { recursive: true })
        await appendFile(file, `${JSON.stringify(entry)}\n`)
      })
      .catch(error => this.output.appendLine(`[cache-metrics] write failed: ${errorMessage(error)}`))
  }
}
