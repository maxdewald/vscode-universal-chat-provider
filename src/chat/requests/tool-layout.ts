import type { ProxyRequestBody, ProxyRequestItem } from '@src/chat/requests/request-builder'
import { hash } from 'node:crypto'
import { memoize } from 'moderndash'

type FunctionTool = Extract<NonNullable<ProxyRequestBody['tools']>[number], { type: 'function' }>

interface ToolLayout {
  base: FunctionTool[]
  known: Set<string>
  additions: { index: number, after: string, tools: FunctionTool[] }[]
}

const MAX_TRACKED_CACHE_KEYS = 200
const MAX_LAYOUTS_PER_KEY = 8

// Changing the top-level tool list voids the prompt cache. Tools that appear mid-conversation
// therefore go into the input as an `additional_tools` item, where they first appeared.
export class ToolLayouts {
  // Subagents share their parent's cache key, so a key keeps one layout per thread.
  private readonly layoutsFor = memoize((_cacheKey: string): ToolLayout[] => [], { maxSize: MAX_TRACKED_CACHE_KEYS })

  arrange(request: ProxyRequestBody, cacheKey: string): void {
    const tools = request.tools?.filter(tool => tool.type === 'function') ?? []
    const { input } = request
    if (tools.length === 0 || input.length === 0 || request.tool_choice === 'required')
      return
    const layouts = this.layoutsFor(cacheKey)
    const current = tools.map(tool => JSON.stringify(tool))
    const currentSet = new Set(current)
    const layout = layouts.reduce<ToolLayout | undefined>((best, candidate) =>
      [...candidate.known].every(tool => currentSet.has(tool))
      && candidate.additions.every(({ index, after }) => index < input.length && fingerprint(input[index]!) === after)
      && candidate.additions.length >= (best?.additions.length ?? 0)
        ? candidate
        : best, undefined) ?? { base: tools, known: currentSet, additions: [] }

    const added = tools.filter((_, index) => !layout.known.has(current[index]!))
    if (added.length > 0) {
      layout.additions.push({
        index: input.length - 1,
        after: fingerprint(input.at(-1)!),
        tools: added,
      })
    }
    layout.known = currentSet
    const position = layouts.indexOf(layout)
    if (position >= 0)
      layouts.splice(position, 1)
    layouts.push(layout)
    if (layouts.length > MAX_LAYOUTS_PER_KEY)
      layouts.shift()

    request.tools = [
      ...layout.base,
      ...request.tools!.filter(tool => tool.type !== 'function'),
    ]
    request.input = input.flatMap((item, index) => [
      item,
      ...layout.additions
        .filter(addition => addition.index === index)
        .map(addition => ({ type: 'additional_tools', role: 'developer', tools: addition.tools })),
    ])
  }
}

function fingerprint(item: ProxyRequestItem): string {
  return hash('sha256', JSON.stringify(item))
}
