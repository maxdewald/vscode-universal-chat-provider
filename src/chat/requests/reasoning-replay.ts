import type { ProxyRequestItem } from '@src/chat/requests/request-builder'
import type { LanguageModelChatRequestMessage } from 'vscode'
import { Buffer } from 'node:buffer'
import { Type } from '@sinclair/typebox'
import { asJsonValue } from '@src/shared/json'
import { LanguageModelChatMessageRole, LanguageModelDataPart } from 'vscode'

// Copilot Chat rewrites the prefix, so the model belongs in the payload. A model ID prefix
// would make the Agent Host treat the marker as previous_response_id and discard earlier history.
const STATEFUL_MARKER = 'stateful_marker'
const REASONING_MARKER_PREFIX = 'universal-chat-provider'
const ReasoningReplaySchema = Type.Object({
  model: Type.String(),
  items: Type.Array(Type.Record(Type.String(), Type.Unknown())),
})

function encodeReasoning(model: string, items: ProxyRequestItem[]): string {
  return Buffer.from(JSON.stringify({ model, items })).toString('base64url')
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

export function isStatefulMarker(part: unknown): part is LanguageModelDataPart {
  return part instanceof LanguageModelDataPart && part.mimeType === STATEFUL_MARKER
}

export function replayedReasoning(message: LanguageModelChatRequestMessage, model: string): ProxyRequestItem[] {
  // A single round can carry the same items in both a marker and a thinking part.
  const items = message.content.flatMap(part => replayItems(part, model))
  return items.filter((item, index) => items.findIndex(other => other['id'] === item['id']) === index)
}

// Replay stays model-specific: compaction may use a different provider.
function replayItems(part: unknown, model: string): ProxyRequestItem[] {
  const payload: unknown = isStatefulMarker(part)
    ? new TextDecoder().decode(part.data).split('\\')[1]
    : (part as { metadata?: { encrypted_content?: unknown } } | undefined)?.metadata?.encrypted_content
  const replay = typeof payload === 'string'
    ? asJsonValue(ReasoningReplaySchema, Buffer.from(payload, 'base64url').toString())
    : undefined
  return replay?.model === model
    ? replay.items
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
