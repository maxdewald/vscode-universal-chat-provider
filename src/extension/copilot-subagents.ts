import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { applyEdits, modify, parse } from 'jsonc-parser'

const UCP_PREFIX = 'universal-chat-provider/'
// Their built-in defaults (e.g. gpt-6-luna) go straight to GitHub, which rejects them on Copilot Free.
const UTILITY_SUBAGENTS = ['task', 'explore'] as const

export function copilotSettingsPath(env: NodeJS.ProcessEnv = process.env): string {
  const copilotHome = env['COPILOT_HOME']?.trim() ?? ''
  return join(copilotHome === ''
    ? join(homedir(), '.copilot')
    : copilotHome, 'settings.json')
}

export function withUtilitySubagents(text: string, model: string): string {
  const agents = (parse(text) as { subagents?: { agents?: Record<string, { model?: unknown }> } } | undefined)
    ?.subagents
    ?.agents
  return UTILITY_SUBAGENTS.reduce((current, agent) => {
    const configured = agents?.[agent]?.model
    if (configured === model || (typeof configured === 'string' && !configured.startsWith(UCP_PREFIX)))
      return current
    return applyEdits(current, modify(current, ['subagents', 'agents', agent, 'model'], model, {
      formattingOptions: { insertSpaces: true, tabSize: 2 },
    }))
  }, text)
}

export async function syncCopilotSubagentModels(utilityModel: string, settingsPath = copilotSettingsPath()): Promise<void> {
  const model = utilityModel.trim()
  if (!model.startsWith(UCP_PREFIX))
    return

  const current = await readFile(settingsPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT')
      return '{}'
    throw error
  })
  const next = withUtilitySubagents(current, model)
  if (next === current)
    return
  await mkdir(dirname(settingsPath), { recursive: true })
  await writeFile(settingsPath, next, { mode: 0o600 })
}
