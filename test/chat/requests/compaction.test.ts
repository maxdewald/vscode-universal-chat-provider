import type { LanguageModelChatRequestMessage } from 'vscode'
import { detectCompaction } from '@src/chat/requests/compaction'
import { describe, expect, it } from 'vitest'
import { LanguageModelChatMessageRole, LanguageModelTextPart } from 'vscode'
import { userTextMessage } from '../../support/chat'

const SUMMARY_PROMPT = 'Your task is to create a comprehensive, detailed summary of the entire conversation that captures all essential information needed to seamlessly continue the work without any loss of context.'
const SEPARATE_REQUEST = 'Summarize the conversation history so far, paying special attention to the most recent agent commands and tool results that triggered this summarization.'
const CLI_SEPARATE_REQUEST = 'Please create a detailed summary of the conversation so far. The history is being compacted so moving forward, all conversation history will be removed and you\'ll only have this summary to work from.'
const INLINE_REQUEST = `The conversation has grown too large for the context window and must be compacted now.\n\n${SUMMARY_PROMPT}\n\nIMPORTANT: Output your summary wrapped in <summary> and </summary> tags.`

function systemMessage(text: string): LanguageModelChatRequestMessage {
  return {
    role: 3 as LanguageModelChatMessageRole,
    content: [
      new LanguageModelTextPart(text),
    ],
    name: undefined,
  }
}

function assistantMessage(text: string): LanguageModelChatRequestMessage {
  return {
    role: LanguageModelChatMessageRole.Assistant,
    content: [
      new LanguageModelTextPart(text),
    ],
    name: undefined,
  }
}

describe('compaction detection', () => {
  it('detects the standalone summarizer request', () => {
    const messages = [
      systemMessage(SUMMARY_PROMPT),
      userTextMessage('build the thing'),
      assistantMessage('done'),
      userTextMessage(SEPARATE_REQUEST),
    ]

    expect(detectCompaction(messages)).toBe('separate')
  })

  it('detects the inline agent-loop variant', () => {
    const messages = [
      systemMessage('You are a coding agent.'),
      userTextMessage('build the thing'),
      userTextMessage(INLINE_REQUEST),
    ]

    expect(detectCompaction(messages)).toBe('inline')
  })

  it('detects the Copilot CLI summary request under a normal agent prompt', () => {
    const messages = [
      systemMessage('You are a coding agent.'),
      userTextMessage('build the thing'),
      assistantMessage('done'),
      userTextMessage(CLI_SEPARATE_REQUEST),
    ]

    expect(detectCompaction(messages)).toBe('separate')
  })

  it('ignores the Copilot CLI wording when it is not the latest user turn', () => {
    const messages = [
      systemMessage('You are a coding agent.'),
      userTextMessage(CLI_SEPARATE_REQUEST),
      assistantMessage('<overview>...</overview>'),
      userTextMessage('carry on'),
    ]

    expect(detectCompaction(messages)).toBeUndefined()
  })

  it('ignores the inline marker when it is not the latest user turn', () => {
    const messages = [
      systemMessage('You are a coding agent.'),
      userTextMessage(`Fix detection of: ${INLINE_REQUEST}`),
      assistantMessage('working on it'),
      userTextMessage('open a PR'),
    ]

    expect(detectCompaction(messages)).toBeUndefined()
  })

  it('ignores a user asking for a summary in their own words', () => {
    const messages = [
      systemMessage('You are a coding agent.'),
      userTextMessage('Summarize the conversation history so far for me please'),
    ]

    expect(detectCompaction(messages)).toBeUndefined()
  })

  it('ignores the summary prompt when the closing request is missing', () => {
    const messages = [
      systemMessage(SUMMARY_PROMPT),
      userTextMessage('carry on with the refactor'),
    ]

    expect(detectCompaction(messages)).toBeUndefined()
  })

  it('ignores ordinary requests', () => {
    expect(detectCompaction([
      userTextMessage('hello'),
    ])).toBeUndefined()
    expect(detectCompaction([])).toBeUndefined()
  })
})

describe('copilot summarization prompt contract', () => {
  const SOURCE_URL = 'https://raw.githubusercontent.com/microsoft/vscode-copilot-chat/main/src/extension/prompts/node/agent/summarizedConversationHistory.tsx'

  it('still contains every phrase detection relies on', async ({ skip }) => {
    if (process.env['UCP_COMPAT_TESTS'] !== '1') {
      skip()
      return
    }
    const response = await fetch(SOURCE_URL, {
      signal: AbortSignal.timeout(10_000),
    })
    expect(response.ok).toBe(true)
    const source = await response.text()

    expect(source).toContain('Your task is to create a comprehensive, detailed summary of the entire conversation')
    expect(source).toContain('Summarize the conversation history so far')
    expect(source).toContain('The conversation has grown too large for the context window and must be compacted now.')
  })
})
