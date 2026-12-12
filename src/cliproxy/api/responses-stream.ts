import type { Static } from '@sinclair/typebox'
import { Type } from '@sinclair/typebox'
import { ContextOverflowError, isContextOverflow } from '@src/cliproxy/api/errors'
import { asJsonValue, asValue } from '@src/shared/json'

const ErrorObjectSchema = Type.Object({
  code: Type.Optional(Type.Unknown()),
  message: Type.Optional(Type.String()),
})

export const StreamItemSchema = Type.Object({
  type: Type.Optional(Type.String()),
  status: Type.Optional(Type.String()),
  call_id: Type.Optional(Type.String()),
  name: Type.Optional(Type.String()),
  arguments: Type.Optional(Type.String()),
  id: Type.Optional(Type.String()),
  action: Type.Optional(Type.Unknown()),
  content: Type.Optional(Type.Array(Type.Unknown())),
  summary: Type.Optional(Type.Array(Type.Unknown())),
  encrypted_content: Type.Optional(Type.Union([
    Type.Null(),
    Type.String(),
  ])),
})

export const StreamResponseSchema = Type.Object({
  usage: Type.Optional(Type.Unknown()),
  incomplete_details: Type.Optional(Type.Union([
    Type.Null(),
    Type.Object({
      reason: Type.Optional(Type.String()),
    }),
  ])),
  error: Type.Optional(Type.Union([
    Type.Null(),
    Type.String(),
    ErrorObjectSchema,
  ])),
})

export const StreamEventSchema = Type.Object({
  type: Type.Optional(Type.String()),
  code: Type.Optional(Type.Unknown()),
  delta: Type.Optional(Type.String()),
  arguments: Type.Optional(Type.String()),
  item: Type.Optional(Type.Unknown()),
  item_id: Type.Optional(Type.String()),
  output_index: Type.Optional(Type.Unknown()),
  content_index: Type.Optional(Type.Unknown()),
  summary_index: Type.Optional(Type.Unknown()),
  part: Type.Optional(Type.Unknown()),
  response: Type.Optional(Type.Unknown()),
  error: Type.Optional(Type.Union([
    Type.String(),
    ErrorObjectSchema,
  ])),
  message: Type.Optional(Type.String()),
})

export type StreamItem = Static<typeof StreamItemSchema>
export type StreamEvent = Static<typeof StreamEventSchema>

const TextContentSchema = Type.Object({
  type: Type.Literal('output_text'),
  text: Type.String(),
  annotations: Type.Optional(Type.Array(Type.Unknown())),
})

const WebActionSchema = Type.Record(Type.String(), Type.Unknown())

const PlainObjectSchema = Type.Object({})

export interface TextRenderer {
  marker: string
  render: (text: string, emittedUtf16Length: number, annotations: unknown[]) => string
}

export function streamKey(payload: StreamEvent, item?: StreamItem, contentIndex?: unknown): string {
  const key = payload.item_id
    ?? item?.id
    ?? item?.call_id
    ?? `output-${String(payload.output_index ?? 'unknown')}`
  return contentIndex === undefined
    ? key
    : `${key}:${String(contentIndex)}`
}

export function streamError(payload: StreamEvent, outputStarted: boolean): Error {
  const nested = asValue(StreamResponseSchema, payload.response)
  const error = typeof payload.error === 'string'
    ? undefined
    : payload.error ?? (typeof nested?.error === 'string'
      ? undefined
      : nested?.error)
  const stringError = typeof payload.error === 'string'
    ? payload.error
    : typeof nested?.error === 'string'
      ? nested.error
      : undefined
  const message = error?.message ?? stringError ?? payload.message ?? 'CLIProxyAPI response failed.'
  return !outputStarted && isContextOverflow(error?.code ?? payload.code, message)
    ? new ContextOverflowError(message)
    : new Error(message)
}

interface PendingToolCall {
  callId: string
  name: string
  arguments: string
}

export function toolCallAssembler(emit: (callId: string, name: string, input: object) => void): {
  add: (key: string, item: StreamItem) => void
  push: (key: string, delta: string) => void
  setArguments: (key: string, value: string) => void
  end: (key: string, item: StreamItem) => void
  flush: () => void
  hasPending: () => boolean
} {
  const pending = new Map<string, PendingToolCall>()
  const emitted = new Set<string>()
  const create = (key: string, item: StreamItem): PendingToolCall => ({
    callId: item.call_id ?? key,
    name: item.name ?? 'unknown_tool',
    arguments: item.arguments ?? '',
  })
  const complete = (call: PendingToolCall): void => {
    if (emitted.has(call.callId))
      return
    const input = asJsonValue(PlainObjectSchema, call.arguments.trim() || '{}')
    if (input === undefined)
      throw new Error(`Invalid tool arguments for ${call.name}: expected a JSON object.`)
    emitted.add(call.callId)
    emit(call.callId, call.name, input)
  }
  return {
    add(key, item) {
      pending.set(key, create(key, item))
    },
    push(key, delta) {
      const current = pending.get(key)
      if (current)
        current.arguments += delta
    },
    setArguments(key, value) {
      const current = pending.get(key)
      if (current)
        current.arguments = value
    },
    end(key, item) {
      const current = pending.get(key) ?? create(key, item)
      pending.delete(key)
      if (item.status === 'incomplete')
        return
      current.arguments = (item.arguments ?? '').trim() || current.arguments
      complete(current)
    },
    hasPending: () => pending.size > 0,
    flush() {
      for (const call of pending.values())
        complete(call)
      pending.clear()
    },
  }
}

export function textPartBuffer(emit: (delta: string) => void, renderer: TextRenderer): {
  push: (key: string, delta: string) => void
  end: (key: string, value: unknown) => void
  flush: () => void
} {
  const pending = new Map<string, { text: string, emittedUtf16Length: number }>()
  return {
    push(key: string, delta: string) {
      const current = pending.get(key) ?? { text: '', emittedUtf16Length: 0 }
      const buffering = current.emittedUtf16Length < current.text.length
      current.text += delta
      pending.set(key, current)
      if (buffering)
        return
      const marker = delta.indexOf(renderer.marker)
      const visible = marker < 0
        ? delta
        : delta.slice(0, marker)
      if (visible.length > 0) {
        emit(visible)
        current.emittedUtf16Length += visible.length
      }
    },
    end(key: string, value: unknown) {
      const current = pending.get(key)
      if (current === undefined)
        return
      pending.delete(key)
      const content = asValue(TextContentSchema, value)
      const annotations = content?.annotations ?? []
      const tail = annotations.length > 0 && content?.text === current.text
        ? renderer.render(current.text, current.emittedUtf16Length, annotations)
        : current.text.slice(current.emittedUtf16Length)
      if (tail.length > 0)
        emit(tail)
    },
    flush() {
      for (const current of pending.values()) {
        if (current.emittedUtf16Length < current.text.length)
          emit(current.text.slice(current.emittedUtf16Length))
      }
      pending.clear()
    },
  }
}

export function webSearchStepLabel(rawAction: unknown): string {
  const action = asValue(WebActionSchema, rawAction)
  const actionType = typeof action?.['type'] === 'string'
    ? action['type'].trim().replace(/[_-]+/g, ' ')
    : ''
  const label = actionType.length > 0
    ? actionType.charAt(0).toUpperCase() + actionType.slice(1)
    : 'Web Search'
  const detail = Object.entries(action ?? {})
    .filter(([key, value]) => key !== 'type' && key !== 'sources' && value != null)
    .map(([, value]) => {
      if (typeof value === 'string')
        return value.trim()
      if (Array.isArray(value) && value.every(entry => typeof entry === 'string'))
        return value.map(entry => entry.trim()).filter(Boolean).join(', ')
      return JSON.stringify(value)
    })
    .filter(Boolean)
    .join(', ')
  return detail.length > 0
    ? `${label}: ${detail}`
    : label
}
