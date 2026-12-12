import type { ProviderModel } from '@src/chat/models/model'
import type { FunctionTool, ToolLayouts } from '@src/chat/requests/tool-layout'
import type {
  LanguageModelChatRequestMessage,
  ProvideLanguageModelChatResponseOptions,
} from 'vscode'
import { convertMessages } from '@src/chat/requests/message-converter'
import { promptCacheKey } from '@src/chat/requests/prompt-cache'
import { LanguageModelChatToolMode } from 'vscode'

type ProxyTool = FunctionTool | { type: 'web_search' }

// CLIProxyAPI is only known to keep `additional_tools` callable on these routes.
const ADDITIONAL_TOOLS_OWNERS = new Set(['openai', 'anthropic'])

export interface ProxyRequestBody {
  model: string
  input: ProxyRequestItem[]
  stream: boolean
  max_output_tokens: number
  service_tier?: string
  prompt_cache_key?: string
  reasoning?: { effort: string, summary: string }
  tools?: ProxyTool[]
  tool_choice?: 'required' | 'auto'
  parallel_tool_calls?: boolean
}

export type ProxyRequestItem = Record<string, unknown>

interface BuildRequestOptions {
  reasoningEffort?: string | undefined
  omitTools?: boolean
  webSearch?: boolean
  toolLayouts?: ToolLayouts
}

export async function buildRequest(
  model: ProviderModel,
  messages: readonly LanguageModelChatRequestMessage[],
  options: ProvideLanguageModelChatResponseOptions,
  settings: BuildRequestOptions = {},
): Promise<ProxyRequestBody> {
  const cacheKey = promptCacheKey(model.proxyModelId, messages, options)
  const request: ProxyRequestBody = {
    model: model.proxyModelId,
    input: await convertMessages(messages, model.proxyModelId),
    stream: true,
    max_output_tokens: model.maxOutputTokens,
  }

  if (model.serviceTier !== undefined)
    request.service_tier = model.serviceTier
  if (cacheKey !== undefined)
    request.prompt_cache_key = cacheKey

  const effort = model.reasoningLevels.find(level => level === settings.reasoningEffort)
    ?? model.reasoningEffort
    ?? model.reasoningLevels[0]
  // On GPT-6.2 'detailed' and 'auto' hold the stream ~3 s longer and show no more text than 'concise'.
  if (effort !== undefined)
    request.reasoning = { effort, summary: 'concise' }

  if (!settings.omitTools)
    applyTools(request, model, options, settings.webSearch)

  // CLIProxyAPI can re-enable hosted search when it sees a search in history.
  if (!canReplayWebSearch(request))
    request.input = request.input.filter(item => item['type'] !== 'web_search_call')
  if (settings.toolLayouts !== undefined && cacheKey !== undefined && ADDITIONAL_TOOLS_OWNERS.has(model.proxyOwner.toLowerCase()))
    arrangeTools(request, settings.toolLayouts, cacheKey)
  return request
}

function arrangeTools(request: ProxyRequestBody, layouts: ToolLayouts, cacheKey: string): void {
  const functions = request.tools?.filter(tool => tool.type === 'function') ?? []
  if (functions.length === 0 || request.tool_choice === 'required')
    return
  const arranged = layouts.arrange(cacheKey, functions, request.input)
  request.tools = [
    ...arranged.tools,
    ...request.tools!.filter(tool => tool.type !== 'function'),
  ]
  request.input = arranged.input
}

function applyTools(
  request: ProxyRequestBody,
  model: ProviderModel,
  options: ProvideLanguageModelChatResponseOptions,
  webSearch?: boolean,
): void {
  const tools: ProxyTool[] = (options.tools ?? []).map(tool => ({
    type: 'function',
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema ?? { type: 'object', properties: {} },
    strict: false,
  }))
  const hasFunctions = tools.length > 0
  const requiredFunctions = hasFunctions && options.toolMode === LanguageModelChatToolMode.Required
  if (webSearch && !requiredFunctions)
    tools.push({ type: 'web_search' })
  if (tools.length === 0)
    return

  request.tools = tools
  request.tool_choice = requiredFunctions ? 'required' : 'auto'
  if (hasFunctions)
    request.parallel_tool_calls = model.supportsParallelToolCalls
}

export function canReplayWebSearch(request: ProxyRequestBody): boolean {
  return request.tools?.some(tool => tool.type === 'web_search') ?? false
}
