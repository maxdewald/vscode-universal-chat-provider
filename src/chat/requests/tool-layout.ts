import type { ProxyRequestItem } from '@src/chat/requests/request-builder'
import { hash } from 'node:crypto'
import { memoize } from 'moderndash'

export interface FunctionTool {
  type: 'function'
  name: string
  description: string
  parameters: object
  strict: boolean
}

interface ToolAddition {
  after: string
  tools: FunctionTool[]
}

interface ToolLayout {
  base: FunctionTool[]
  additions: ToolAddition[]
}

const MAX_TRACKED_CACHE_KEYS = 200
const MAX_LAYOUTS_PER_KEY = 8

// Changing the top-level tool list voids the prompt cache. Tools that appear mid-conversation
// therefore go into the input as an `additional_tools` item, where they first appeared.
export class ToolLayouts {
  // Subagents share their parent's cache key, so a key keeps one layout per thread.
  private readonly layoutsFor = memoize((_cacheKey: string): ToolLayout[] => [], { maxSize: MAX_TRACKED_CACHE_KEYS })

  arrange(
    cacheKey: string,
    tools: FunctionTool[],
    input: ProxyRequestItem[],
  ): { tools: FunctionTool[], input: ProxyRequestItem[] } {
    if (input.length === 0)
      return { tools, input }
    const layouts = this.layoutsFor(cacheKey)
    const current = new Map(tools.map(tool => [
      tool.name,
      JSON.stringify(tool),
    ]))
    let inputPrints: string[] | undefined
    const printsOf = (): string[] => inputPrints ??= input.map(fingerprint)
    const layout = layouts.reduce<ToolLayout | undefined>((best, candidate) =>
      fits(candidate, current, printsOf) && candidate.additions.length >= (best?.additions.length ?? 0)
        ? candidate
        : best, undefined)

    if (layout === undefined) {
      layouts.push({ base: tools, additions: [] })
      if (layouts.length > MAX_LAYOUTS_PER_KEY)
        layouts.shift()
      return { tools, input }
    }

    const known = new Set(knownTools(layout).map(tool => tool.name))
    const added = tools.filter(tool => !known.has(tool.name))
    if (added.length > 0) {
      layout.additions.push({
        after: printsOf().at(-1)!,
        tools: added,
      })
    }
    layouts.splice(layouts.indexOf(layout), 1)
    layouts.push(layout)
    return {
      tools: layout.base,
      input: layout.additions.length === 0
        ? input
        : withAdditions(input, printsOf(), layout.additions),
    }
  }
}

function fits(layout: ToolLayout, current: Map<string, string>, printsOf: () => string[]): boolean {
  return knownTools(layout).every(tool => current.get(tool.name) === JSON.stringify(tool))
    && layout.additions.every(addition => printsOf().includes(addition.after))
}

function knownTools(layout: ToolLayout): FunctionTool[] {
  return [
    ...layout.base,
    ...layout.additions.flatMap(addition => addition.tools),
  ]
}

function withAdditions(input: ProxyRequestItem[], prints: string[], additions: ToolAddition[]): ProxyRequestItem[] {
  const positions = additions.map(addition => prints.indexOf(addition.after))
  return input.flatMap((item, index) => [
    item,
    ...additions
      .filter((_, addition) => positions[addition] === index)
      .map(addition => ({ type: 'additional_tools', role: 'developer', tools: addition.tools })),
  ])
}

function fingerprint(item: ProxyRequestItem): string {
  return hash('sha256', JSON.stringify(item))
}
