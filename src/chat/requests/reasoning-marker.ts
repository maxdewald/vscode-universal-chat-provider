import type { ProxyRequestItem } from '@src/chat/requests/request-builder'
import { Buffer } from 'node:buffer'
import { Type } from '@sinclair/typebox'
import { asJsonValue } from '@src/shared/json'
import { LanguageModelDataPart } from 'vscode'

// Copilot Chat stores a `modelId\marker` data part of this type on the tool round and sends it back
// on every later request of the chat, earlier turns and reloads included, unlike thinking parts.
const STATEFUL_MARKER = 'stateful_marker'
const PREFIX = 'ucp-reasoning:'

const ItemsSchema = Type.Array(Type.Record(Type.String(), Type.Unknown()))

export function reasoningMarkerPart(modelId: string, items: ProxyRequestItem[]): LanguageModelDataPart {
  const marker = PREFIX + Buffer.from(JSON.stringify(items)).toString('base64')
  return new LanguageModelDataPart(new TextEncoder().encode(`${modelId}\\${marker}`), STATEFUL_MARKER)
}

// Another model's reasoning is dropped: a compaction model may be from a different provider.
export function reasoningFromMarker(part: unknown, modelId: string | undefined): ProxyRequestItem[] | undefined {
  if (!(part instanceof LanguageModelDataPart) || part.mimeType !== STATEFUL_MARKER)
    return undefined
  const [markerModel, marker] = new TextDecoder().decode(part.data).split('\\')
  if (markerModel !== modelId || marker?.startsWith(PREFIX) !== true)
    return []
  return asJsonValue(ItemsSchema, Buffer.from(marker.slice(PREFIX.length), 'base64').toString()) ?? []
}
