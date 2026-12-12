import type { ProviderModel } from '@src/chat/models/model'
import type {
  LanguageModelChatRequestMessage,
  ProvideLanguageModelChatResponseOptions,
} from 'vscode'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { Type } from '@sinclair/typebox'
import { asJsonValue } from '@src/shared/json'
import { fileTypeFromBuffer } from 'file-type'
import {
  LanguageModelChatMessageRole,
  LanguageModelChatToolMode,
  LanguageModelDataPart,
  LanguageModelTextPart,
  LanguageModelToolCallPart,
  LanguageModelToolResultPart,
} from 'vscode'

export interface ProxyFunctionTool {
  type: 'function'
  name: string
  description: string
  parameters: object
  strict: boolean
}

export type ProxyTool = ProxyFunctionTool | { type: 'web_search' }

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
}

export async function buildRequest(
  model: ProviderModel,
  messages: readonly LanguageModelChatRequestMessage[],
  options: ProvideLanguageModelChatResponseOptions,
  { reasoningEffort, omitTools, webSearch }: BuildRequestOptions = {},
): Promise<ProxyRequestBody> {
  const hostId: unknown = options.modelOptions?.['_conversationId']
  const identity = typeof hostId === 'string' && hostId.trim().length > 0
    ? hostId
    : openingMessagesFingerprint(messages)
  const promptCacheKey = createPromptCacheKey(identity, model.proxyModelId)
  const request: ProxyRequestBody = {
    model: model.proxyModelId,
    input: (await Promise.all(messages.map(async message => convertMessage(message, model.proxyModelId)))).flat(),
    stream: true,
    max_output_tokens: model.maxOutputTokens,
    ...(model.serviceTier !== undefined
      ? { service_tier: model.serviceTier }
      : {}),
    ...(promptCacheKey !== undefined
      ? { prompt_cache_key: promptCacheKey }
      : {}),
  }

  const effort = reasoningEffort !== undefined && model.reasoningLevels.includes(reasoningEffort)
    ? reasoningEffort
    : model.reasoningEffort ?? model.reasoningLevels[0]
  // On GPT-6.2 'detailed' and 'auto' hold the stream ~3 s longer and show no more text than 'concise'.
  if (effort !== undefined)
    request.reasoning = { effort, summary: 'concise' }

  if (!omitTools) {
    const functionTools = (options.tools ?? []).map((tool) => {
      const parameters = tool.inputSchema ?? { type: 'object', properties: {} }
      return {
        type: 'function' as const,
        name: tool.name,
        description: tool.description,
        parameters,
        strict: false,
      }
    })
    const requiredFunctions = options.toolMode === LanguageModelChatToolMode.Required && functionTools.length > 0
    const tools: ProxyTool[] = [
      ...functionTools,
      ...(webSearch && !requiredFunctions
        ? [
            { type: 'web_search' as const },
          ]
        : []),
    ]
    if (tools.length > 0) {
      request.tools = tools
      request.tool_choice = requiredFunctions ? 'required' : 'auto'
      if (functionTools.length > 0)
        request.parallel_tool_calls = model.supportsParallelToolCalls
    }
  }

  // CLIProxyAPI can re-enable hosted search when it sees a search in history.
  if (!canReplayWebSearch(model, request))
    request.input = request.input.filter(item => item['type'] !== 'web_search_call')
  return request
}

export function canReplayWebSearch(model: ProviderModel, request: ProxyRequestBody): boolean {
  return model.proxyOwner.toLowerCase() === 'openai' && request.tools?.some(tool => tool.type === 'web_search') === true
}

function createPromptCacheKey(identity: string | undefined, modelId: string): string | undefined {
  if (identity === undefined)
    return undefined
  return createHash('sha256')
    .update('universal-chat-provider:prompt-cache:v1\0')
    .update(modelId)
    .update('\0')
    .update(identity)
    .digest('hex')
    .slice(0, 32)
}

function isCacheControlPart(part: unknown): boolean {
  return part instanceof LanguageModelDataPart && part.mimeType === 'cache_control'
}

// Copilot Chat keeps a stateful marker on the tool round and replays it on every later request of the chat, reloads
// included, as `<its own model id>\<marker>`; so the model rides inside the payload. The VS Code Agent Host reads a
// marker prefixed with the model id as a previous_response_id and drops all history before it, so the prefix never is one.
const STATEFUL_MARKER = 'stateful_marker'
const REASONING_MARKER_PREFIX = 'universal-chat-provider'
const ReasoningReplaySchema = Type.Object({
  model: Type.String(),
  items: Type.Array(Type.Record(Type.String(), Type.Unknown())),
})

function encodeReasoning(model: string, items: ProxyRequestItem[]): string {
  return Buffer.from(JSON.stringify({ model, items })).toString('base64url')
}

// Replay stays model-specific: compaction may use a different provider.
function decodeReasoning(payload: string, model: string | undefined): ProxyRequestItem[] {
  const replay = asJsonValue(ReasoningReplaySchema, Buffer.from(payload, 'base64url').toString())
  return replay !== undefined && replay.model === model
    ? replay.items
    : []
}

export function reasoningMarkerPart(model: string, items: ProxyRequestItem[]): LanguageModelDataPart {
  return LanguageModelDataPart.text(`${REASONING_MARKER_PREFIX}\\${encodeReasoning(model, items)}`, STATEFUL_MARKER)
}

// The Agent Host drops stateful markers but keeps a thinking part's encrypted_content across turns.
export function reasoningThinkingMetadata(model: string, items: ProxyRequestItem[]): { encrypted_content: string } {
  return {
    encrypted_content: encodeReasoning(model, items),
  }
}

function isStatefulMarker(part: unknown): part is LanguageModelDataPart {
  return part instanceof LanguageModelDataPart && part.mimeType === STATEFUL_MARKER
}

function replayedReasoning(part: unknown, model: string | undefined): ProxyRequestItem[] {
  if (isStatefulMarker(part))
    return decodeReasoning(new TextDecoder().decode(part.data).split('\\')[1] ?? '', model)
  const encrypted = (part as { metadata?: { encrypted_content?: unknown } } | undefined)?.metadata?.encrypted_content
  return typeof encrypted === 'string'
    ? decodeReasoning(encrypted, model)
    : []
}

// The Agent Host's previous_response_id shape: an assistant message holding only a marker, then the newest input.
export function isHistoryCutAtMarker(messages: readonly LanguageModelChatRequestMessage[]): boolean {
  const first = messages[0]
  return first !== undefined
    && first.role === LanguageModelChatMessageRole.Assistant
    && first.content.length > 0
    && first.content.every(isStatefulMarker)
}

export async function convertMessage(message: LanguageModelChatRequestMessage, modelId?: string): Promise<ProxyRequestItem[]> {
  const messageRole: number = message.role
  const role = messageRole === LanguageModelChatMessageRole.Assistant
    ? 'assistant'
    : messageRole === 3
      ? 'system'
      : 'user'
  const replay: ProxyRequestItem[] = []
  const content: ProxyRequestItem[] = []
  const items: ProxyRequestItem[] = []

  for (const part of message.content) {
    // The marker and the thinking part carry the same items, and a round may still hold both.
    for (const item of replayedReasoning(part, modelId)) {
      if (!replay.some(seen => seen['id'] === item['id']))
        replay.push(item)
    }
    if (isStatefulMarker(part))
      continue
    if (isCacheControlPart(part))
      continue
    if (part instanceof LanguageModelTextPart && part.value.length > 0) {
      content.push({
        type: role === 'assistant'
          ? 'output_text'
          : 'input_text',
        text: part.value,
      })
    }
    else if (part instanceof LanguageModelDataPart) {
      content.push(await dataPartContent(part.data, role === 'assistant'
        ? 'output_text'
        : 'input_text'))
    }
    else if (part instanceof LanguageModelToolCallPart) {
      items.push({
        type: 'function_call',
        call_id: part.callId,
        name: part.name,
        arguments: JSON.stringify(part.input),
      })
    }
    else if (part instanceof LanguageModelToolResultPart) {
      items.push({
        type: 'function_call_output',
        call_id: part.callId,
        output: await toolResultOutput(part),
      })
    }
  }

  if (content.length)
    items.unshift({ role, content })
  return [
    ...replay,
    ...items,
  ]
}

async function dataPartContent(data: Uint8Array, textType: 'input_text' | 'output_text'): Promise<ProxyRequestItem> {
  // Providers sniff the bytes and reject a mismatched mimeType, so the declared one is never trusted.
  const detected = await fileTypeFromBuffer(data)
  if (detected === undefined) {
    return {
      type: textType,
      text: new TextDecoder().decode(data),
    }
  }
  const url = `data:${detected.mime};base64,${Buffer.from(data).toString('base64')}`
  return detected.mime.startsWith('image/')
    ? { type: 'input_image', image_url: url }
    : { type: 'input_file', filename: `document.${detected.ext}`, file_data: url }
}

export function isImagePart(value: unknown): value is LanguageModelDataPart {
  return value instanceof LanguageModelDataPart && value.mimeType.startsWith('image/')
}

async function toolResultOutput(part: LanguageModelToolResultPart): Promise<string | ProxyRequestItem[]> {
  if (!part.content.some(isImagePart))
    return serializeToolResult(part)
  return Promise.all(part.content.filter(value => !isCacheControlPart(value)).map(async value =>
    value instanceof LanguageModelDataPart
      ? dataPartContent(value.data, 'input_text')
      : {
          type: 'input_text',
          text: value instanceof LanguageModelTextPart
            ? value.value
            : JSON.stringify(value),
        },
  ))
}

export function serializeToolResult(part: LanguageModelToolResultPart): string {
  return part.content.filter(value => !isCacheControlPart(value)).map((value) => {
    if (value instanceof LanguageModelTextPart)
      return value.value
    if (value instanceof LanguageModelDataPart) {
      return value.mimeType.startsWith('text/')
        ? new TextDecoder().decode(value.data)
        : `[${value.mimeType} data]`
    }
    return JSON.stringify(value)
  }).join('\n')
}

function openingMessagesFingerprint(messages: readonly LanguageModelChatRequestMessage[]): string | undefined {
  const fingerprints: string[] = []
  for (const message of messages) {
    if (message.role === LanguageModelChatMessageRole.Assistant)
      break

    const fingerprint = messageFingerprint(message)
    if (fingerprint !== undefined)
      fingerprints.push(fingerprint)
  }

  if (fingerprints.length > 0)
    return fingerprints.join('\n---\n')

  const first = messages.find(message => message.role !== LanguageModelChatMessageRole.Assistant)
  return first !== undefined
    ? messageFingerprint(first)
    : undefined
}

function messageFingerprint(message: LanguageModelChatRequestMessage): string | undefined {
  const parts = message.content.map(partFingerprint).filter(value => value !== undefined)
  if (parts.length === 0)
    return undefined
  return `${message.role}:${parts.join('\n')}`
}

function partFingerprint(part: LanguageModelChatRequestMessage['content'][number]): string | undefined {
  if (isCacheControlPart(part))
    return undefined
  if (part instanceof LanguageModelTextPart)
    return `text:${part.value}`
  if (part instanceof LanguageModelDataPart) {
    if (part.mimeType.startsWith('text/'))
      return `data:${part.mimeType}:${new TextDecoder().decode(part.data)}`
    return `data:${part.mimeType}:${createHash('sha256').update(part.data).digest('hex')}`
  }
  if (part instanceof LanguageModelToolResultPart)
    return `tool-result:${part.callId}:${serializeToolResult(part)}`
  if (part instanceof LanguageModelToolCallPart)
    return `tool-call:${part.callId}:${part.name}:${JSON.stringify(part.input)}`
  return undefined
}
