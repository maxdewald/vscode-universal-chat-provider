import type { LanguageModelChatRequestMessage } from 'vscode'
import { LanguageModelChatMessageRole, LanguageModelTextPart } from 'vscode'

// Copilot never flags a request as a compaction, so it is recognised by prompt text copied from
// vscode-copilot-chat `src/extension/prompts/node/agent/summarizedConversationHistory.tsx`.
// A contract test checks these against the current upstream file.
const SUMMARY_PROMPT_OPENER = 'Your task is to create a comprehensive, detailed summary of the entire conversation'
const SEPARATE_REQUEST_OPENER = 'Summarize the conversation history so far'
const INLINE_REQUEST_MARKER = 'The conversation has grown too large for the context window and must be compacted now.'
// Copilot CLI sends its summary request as the last user turn under the normal agent system prompt.
const CLI_SEPARATE_REQUEST_MARKER = 'The history is being compacted so moving forward, all conversation history will be removed'

// The published enum does not name Copilot's system role.
export const SYSTEM_ROLE = 3 as LanguageModelChatMessageRole
const USER_ROLE: number = LanguageModelChatMessageRole.User

// `separate` is a standalone call whose reply is only stored as a summary, so it may run on
// another model. `inline` continues the current turn and must stay on the requested model.
export function detectCompaction(
  messages: readonly LanguageModelChatRequestMessage[],
): 'separate' | 'inline' | undefined {
  // Only the latest user turn counts: quoted markers stay in history and would tag every later turn.
  const lastUser = messages.findLast(message => message.role === USER_ROLE)
  if (lastUser === undefined)
    return undefined
  const lastUserText = messageText(lastUser)
  if (lastUserText.includes(INLINE_REQUEST_MARKER))
    return 'inline'
  const hasSummaryPrompt = messages.some(message =>
    message.role === SYSTEM_ROLE && messageText(message).includes(SUMMARY_PROMPT_OPENER))
  return lastUserText.includes(CLI_SEPARATE_REQUEST_MARKER)
    || (hasSummaryPrompt && lastUserText.includes(SEPARATE_REQUEST_OPENER))
    ? 'separate'
    : undefined
}

function messageText(message: LanguageModelChatRequestMessage): string {
  return message.content
    .filter(part => part instanceof LanguageModelTextPart)
    .map(part => part.value)
    .join('\n')
}
