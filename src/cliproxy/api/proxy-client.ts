import type {
  ProxyModelListEntry,
  ProxyModelMetadata,
} from '@src/chat/models/model'
import type { ProxyRequestBody, ProxyRequestItem } from '@src/chat/requests/request-builder'
import type { StreamItem } from '@src/cliproxy/api/responses-stream'
import type { BeforeErrorHook, KyInstance } from 'ky'
import { Type } from '@sinclair/typebox'
import { ProxyModelListEntrySchema, ProxyModelMetadataSchema } from '@src/chat/models/model'
import { canReplayWebSearch } from '@src/chat/requests/request-builder'
import { citations } from '@src/cliproxy/api/citations'
import { ProxyHttpError } from '@src/cliproxy/api/errors'
import {
  streamErrorMessage,
  StreamEventSchema,
  StreamItemSchema,
  streamKey,
  StreamResponseSchema,
  textPartBuffer,
  toolCallAssembler,
  webSearchStepLabel,
} from '@src/cliproxy/api/responses-stream'
import { asJsonValue, asValue } from '@src/shared/json'
import { kyFetch } from '@src/shared/kyFetch'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { isHTTPError } from 'ky'

export interface DiscoveryResult {
  available: ProxyModelListEntry[]
  metadata: ProxyModelMetadata[]
}

export interface StreamCallbacks {
  onText: (delta: string) => void
  onImage?: (base64: string) => Promise<void>
  // VS Code merges adjacent untimed thinking parts even across ids; an empty delta ends a block.
  onThinking?: (delta: string, id: string) => void
  onToolCall: (callId: string, name: string, input: object) => void
  onUsage?: (usage: unknown) => void
  // Agent Host keeps per-block metadata; Copilot Chat keeps the full response marker.
  onReasoning?: (items: ProxyRequestItem[], thinkingId: string) => void
  onResponseReasoning?: (items: ProxyRequestItem[]) => void
}

const SearchReplaySchema = Type.Object({
  id: Type.String({ pattern: '\\S' }),
  action: Type.Object({
    type: Type.String({ minLength: 1 }),
  }),
  results: Type.Optional(Type.Union([
    Type.Array(Type.Object({})),
    Type.Object({}),
  ])),
})

const ErrorBodySchema = Type.Object({
  error: Type.Optional(Type.Union([
    Type.String(),
    Type.Object({
      message: Type.Optional(Type.String()),
      code: Type.Optional(Type.String()),
    }),
  ])),
  message: Type.Optional(Type.String()),
})

const ModelsListSchema = Type.Object({
  data: Type.Optional(Type.Array(ProxyModelListEntrySchema)),
}, { additionalProperties: true })

const ModelsMetadataSchema = Type.Object({
  models: Type.Optional(Type.Array(ProxyModelMetadataSchema)),
}, { additionalProperties: true })

const toProxyHttpError: BeforeErrorHook = ({ error }) => {
  if (!isHTTPError(error))
    return error
  const body = error.data
  const objectBody = asValue(ErrorBodySchema, body)
  const message = (typeof objectBody?.error === 'string'
    ? objectBody.error
    : objectBody?.error?.message ?? '').trim()
  || (objectBody?.message ?? '').trim()
  || (typeof body === 'string'
    ? body.trim()
    : '')
  return new ProxyHttpError(
    message || `CLIProxyAPI request failed with HTTP ${error.response.status}.`,
    error.response.status,
    retryAfterMs(error.response.headers.get('retry-after')),
    typeof objectBody?.error === 'object'
      ? objectBody.error.code
      : undefined,
  )
}

// ponytail: seconds only (what Anthropic/OpenAI send); parse HTTP dates if a provider uses them.
function retryAfterMs(header: string | null): number | undefined {
  const seconds = header === null || header.trim() === ''
    ? Number.NaN
    : Number(header)
  return Number.isFinite(seconds)
    ? Math.max(0, seconds * 1000)
    : undefined
}

export class CLIProxyClient {
  private readonly http: KyInstance

  constructor(baseUrl: string, apiKey: string) {
    // ponytail: retry:0/timeout:false keep the old raw-fetch behavior (streaming must
    // not time out); ky folds away the auth header, base url, and !ok error parsing.
    this.http = kyFetch.extend({
      prefix: baseUrl,
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      retry: 0,
      timeout: false,
      hooks: {
        beforeError: [toProxyHttpError],
      },
    })
  }

  async discover(signal?: AbortSignal): Promise<DiscoveryResult> {
    const [available, metadata] = await Promise.all([
      this.http.get('/v1/models', { signal: signal ?? null }).json().then(payload => asValue(ModelsListSchema, payload)?.data ?? []),
      this.http.get('/v1/models?client_version=latest', { signal: signal ?? null }).json().then(payload => asValue(ModelsMetadataSchema, payload)?.models ?? []).catch(() => []),
    ])
    return { available, metadata }
  }

  async streamResponse(
    body: ProxyRequestBody,
    callbacks: StreamCallbacks,
    signal: AbortSignal,
  ): Promise<void> {
    const response = await this.http.post('/v1/responses', {
      json: body,
      signal,
    })
    if (!response.body)
      throw new Error('CLIProxyAPI returned an empty streaming response.')

    let thinkingId: string | undefined
    let lastThinkingKey: string | undefined
    const replayItems: ProxyRequestItem[] = []
    let reportedCount = 0
    const endThinking = (): void => {
      const unreported = replayItems.slice(reportedCount)
      reportedCount = replayItems.length
      if (unreported.length > 0)
        callbacks.onReasoning?.(unreported, thinkingId ?? String(unreported.at(-1)?.['id']))
      else if (thinkingId !== undefined)
        callbacks.onThinking?.('', thinkingId)
      thinkingId = undefined
      lastThinkingKey = undefined
    }
    const text = textPartBuffer((delta) => {
      endThinking()
      callbacks.onText(delta)
    }, citations)
    const tools = toolCallAssembler((callId, name, input) => {
      endThinking()
      callbacks.onToolCall(callId, name, input)
    })

    const emittedImages = new Set<string>()
    const startImage = (key: string): void => {
      if (!callbacks.onImage || thinkingId === key)
        return
      endThinking()
      thinkingId = key
      callbacks.onThinking?.('Generating image…', key)
    }
    const emitImage = async (item: StreamItem): Promise<void> => {
      if (!callbacks.onImage || signal.aborted || typeof item.result !== 'string' || !item.result)
        return
      const key = item.id ?? item.result
      if (emittedImages.has(key))
        return
      emittedImages.add(key)
      endThinking()
      await callbacks.onImage(item.result)
    }

    const events = response.body
      .pipeThrough(new TextDecoderStream())
      .pipeThrough(new EventSourceParserStream())
    try {
      for await (const event of events) {
        if (event.data === '[DONE]')
          break
        const payload = asJsonValue(StreamEventSchema, event.data)
        if (payload === undefined)
          continue
        const type = payload.type ?? event.event

        if (type === 'response.output_text.delta') {
          text.push(streamKey(payload, undefined, payload.content_index ?? 0), payload.delta ?? '')
        }
        else if (type === 'response.content_part.done') {
          text.end(streamKey(payload, undefined, payload.content_index ?? 0), payload.part)
        }
        else if (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') {
          if (payload.delta !== undefined && payload.delta.length > 0) {
            const key = streamKey(payload, undefined, payload.summary_index ?? payload.content_index ?? 0)
            thinkingId ??= key
            const separator = lastThinkingKey !== undefined && lastThinkingKey !== key
              ? '\n\n'
              : ''
            callbacks.onThinking?.(separator + payload.delta, thinkingId)
            lastThinkingKey = key
          }
        }
        else if (type === 'response.output_item.added') {
          const item = asValue(StreamItemSchema, payload.item)
          if (item?.type === 'function_call')
            tools.add(streamKey(payload, item), item)
          else if (item?.type === 'image_generation_call')
            startImage(streamKey(payload, item))
        }
        else if (type === 'response.image_generation_call.in_progress' || type === 'response.image_generation_call.generating') {
          startImage(streamKey(payload))
        }
        else if (type === 'response.function_call_arguments.delta') {
          tools.push(streamKey(payload), payload.delta ?? '')
        }
        else if (type === 'response.function_call_arguments.done' && payload.arguments !== undefined && payload.arguments.length > 0) {
          tools.setArguments(streamKey(payload), payload.arguments)
        }
        else if (type === 'response.output_item.done') {
          const item = asValue(StreamItemSchema, payload.item)
          if (item?.type === 'function_call') {
            tools.end(streamKey(payload, item), item)
          }
          else if (item?.type === 'reasoning' && typeof item.encrypted_content === 'string' && item.encrypted_content.length > 0) {
            replayItems.push({
              type: 'reasoning',
              id: item.id,
              summary: item.summary ?? [],
              encrypted_content: item.encrypted_content,
            })
          }
          else if (item?.type === 'image_generation_call') {
            await emitImage(item)
          }
          else if (item?.type === 'web_search_call') {
            endThinking()
            thinkingId = streamKey(payload, item)
            const { type, status, action } = item
            callbacks.onThinking?.(webSearchStepLabel(action), thinkingId)
            if (status === 'completed' && canReplayWebSearch(body)) {
              const search = asValue(SearchReplaySchema, item)
              if (search !== undefined) {
                const { id, results } = search
                replayItems.push({ type, id, status, action, results })
              }
            }
            endThinking()
          }
          else if (item?.type === 'message') {
            item.content?.forEach((content, contentIndex) => {
              text.end(streamKey(payload, item, contentIndex), content)
            })
          }
        }
        else if (type === 'response.completed') {
          tools.flush()
          const completed = asValue(StreamResponseSchema, payload.response)
          if (callbacks.onImage && Array.isArray(completed?.output)) {
            for (const output of completed.output) {
              const item = asValue(StreamItemSchema, output)
              if (item?.type === 'image_generation_call')
                await emitImage(item)
            }
          }
          callbacks.onUsage?.(completed?.usage)
        }
        else if (type === 'response.incomplete') {
          const incomplete = asValue(StreamResponseSchema, payload.response)
          callbacks.onUsage?.(incomplete?.usage)
          const reason = incomplete?.incomplete_details?.reason
          if (reason === 'max_output_tokens')
            return
          if (reason === 'content_filter')
            throw new Error('The model provider\'s safety filter refused this response; rephrase it, start a new chat, or switch models.')
          throw new Error(reason !== undefined && reason.length > 0
            ? `CLIProxyAPI returned an incomplete response: ${reason}.`
            : 'CLIProxyAPI returned an incomplete response without a reason.')
        }
        else if (type === 'response.failed' || type === 'error') {
          throw new Error(streamErrorMessage(payload))
        }
      }
      if (!signal.aborted && tools.hasPending())
        throw new Error('CLIProxyAPI stream ended with an unfinished tool call.')
    }
    finally {
      endThinking()
      text.flush()
      if (replayItems.length > 0)
        callbacks.onResponseReasoning?.(replayItems)
    }
  }
}
