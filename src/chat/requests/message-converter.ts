import type { ProxyRequestItem } from '@src/chat/requests/request-builder'
import type { LanguageModelChatRequestMessage } from 'vscode'
import { Buffer } from 'node:buffer'
import { SYSTEM_ROLE } from '@src/chat/requests/compaction'
import { isStatefulMarker, replayedReasoning } from '@src/chat/requests/reasoning-replay'
import { fileTypeFromBuffer } from 'file-type'
import {
  LanguageModelChatMessageRole,
  LanguageModelDataPart,
  LanguageModelTextPart,
  LanguageModelToolCallPart,
  LanguageModelToolResultPart,
} from 'vscode'

export async function convertMessages(
  messages: readonly LanguageModelChatRequestMessage[],
  modelId: string,
): Promise<ProxyRequestItem[]> {
  const inputs = await Promise.all(messages.map(async (message) => {
    const role = message.role === LanguageModelChatMessageRole.Assistant
      ? 'assistant'
      : message.role === SYSTEM_ROLE
        ? 'system'
        : 'user'
    const textType = role === 'assistant'
      ? 'output_text'
      : 'input_text'
    const items = replayedReasoning(message, modelId)
    const { content, toolItems } = await convertParts(message.content, textType)
    if (content.length > 0)
      items.push({ role, content })
    return items.concat(toolItems)
  }))
  return inputs.flat()
}

async function convertParts(
  parts: LanguageModelChatRequestMessage['content'],
  textType: 'input_text' | 'output_text',
): Promise<{ content: ProxyRequestItem[], toolItems: ProxyRequestItem[] }> {
  const content: ProxyRequestItem[] = []
  const toolItems: ProxyRequestItem[] = []

  for (const part of parts) {
    if (isStatefulMarker(part) || isCacheControlPart(part))
      continue
    if (part instanceof LanguageModelTextPart && part.value.length > 0) {
      content.push({ type: textType, text: part.value })
    }
    else if (part instanceof LanguageModelDataPart) {
      content.push(await dataPartContent(part.data, textType))
    }
    else if (part instanceof LanguageModelToolCallPart) {
      toolItems.push({
        type: 'function_call',
        call_id: part.callId,
        name: part.name,
        arguments: JSON.stringify(part.input),
      })
    }
    else if (part instanceof LanguageModelToolResultPart) {
      toolItems.push({
        type: 'function_call_output',
        call_id: part.callId,
        output: await toolResultOutput(part),
      })
    }
  }

  return { content, toolItems }
}

export function isCacheControlPart(part: unknown): boolean {
  return part instanceof LanguageModelDataPart && part.mimeType === 'cache_control'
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
          text: toolResultText(value),
        }))
}

export function serializeToolResult(part: LanguageModelToolResultPart): string {
  return part.content.filter(value => !isCacheControlPart(value)).map(toolResultText).join('\n')
}

function toolResultText(value: unknown): string {
  if (value instanceof LanguageModelTextPart)
    return value.value
  if (value instanceof LanguageModelDataPart) {
    return value.mimeType.startsWith('text/')
      ? new TextDecoder().decode(value.data)
      : `[${value.mimeType} data]`
  }
  return JSON.stringify(value)
}
