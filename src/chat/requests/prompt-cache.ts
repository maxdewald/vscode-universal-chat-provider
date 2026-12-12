import type { LanguageModelChatRequestMessage, ProvideLanguageModelChatResponseOptions } from 'vscode'
import { hash } from 'node:crypto'
import { isCacheControlPart, serializeToolResult } from '@src/chat/requests/message-converter'
import { takeWhile } from 'moderndash'
import {
  LanguageModelChatMessageRole,
  LanguageModelDataPart,
  LanguageModelTextPart,
  LanguageModelToolCallPart,
  LanguageModelToolResultPart,
} from 'vscode'

export function promptCacheKey(
  modelId: string,
  messages: readonly LanguageModelChatRequestMessage[],
  options: ProvideLanguageModelChatResponseOptions,
): string | undefined {
  const hostId: unknown = options.modelOptions?.['_conversationId']
  const identity = typeof hostId === 'string' && hostId.trim().length > 0
    ? hostId
    : openingMessagesFingerprint(messages)
  return identity === undefined
    ? undefined
    : hash('sha256', `universal-chat-provider:prompt-cache:v1\0${modelId}\0${identity}`).slice(0, 32)
}

function openingMessagesFingerprint(messages: readonly LanguageModelChatRequestMessage[]): string | undefined {
  const isPrompt = (message: LanguageModelChatRequestMessage): boolean => message.role !== LanguageModelChatMessageRole.Assistant
  const opening = takeWhile(messages, isPrompt).map(messageFingerprint).filter(value => value !== undefined)
  if (opening.length > 0)
    return opening.join('\n---\n')

  const first = messages.find(isPrompt)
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
    return `data:${part.mimeType}:${hash('sha256', part.data)}`
  }
  if (part instanceof LanguageModelToolResultPart)
    return `tool-result:${part.callId}:${serializeToolResult(part)}`
  if (part instanceof LanguageModelToolCallPart)
    return `tool-call:${part.callId}:${part.name}:${JSON.stringify(part.input)}`
  return undefined
}
