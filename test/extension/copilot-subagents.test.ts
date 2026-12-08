import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { copilotSettingsPath, syncCopilotSubagentModels, withUtilitySubagents } from '@src/extension/copilot-subagents'
import { parse } from 'jsonc-parser'
import { describe, expect, it } from 'vitest'
import { useTempDirectories } from '../support/temp'

const MODEL = 'universal-chat-provider/codex/gpt-6-luna:utility-low'
const tempDirectory = useTempDirectories()

function subagents(text: string): Record<string, unknown> | undefined {
  return (parse(text) as { subagents?: { agents?: Record<string, unknown> } }).subagents?.agents
}

describe('withUtilitySubagents', () => {
  it('points task and explore at the utility model and keeps comments and other settings', () => {
    const text = '{\n  // keep me\n  "disabledSkills": ["a"]\n}\n'

    const next = withUtilitySubagents(text, MODEL)

    expect(next).toContain('// keep me')
    expect(parse(next)).toEqual({
      disabledSkills: ['a'],
      subagents: {
        agents: {
          task: { model: MODEL },
          explore: { model: MODEL },
        },
      },
    })
  })

  it('keeps a model the user chose from another provider and other entry fields', () => {
    const text = JSON.stringify({
      subagents: {
        agents: {
          task: { model: 'claude-haiku-5.5' },
          explore: { model: 'universal-chat-provider/old', effortLevel: 'low' },
        },
      },
    })

    expect(subagents(withUtilitySubagents(text, MODEL))).toEqual({
      task: { model: 'claude-haiku-5.5' },
      explore: { model: MODEL, effortLevel: 'low' },
    })
  })

  it('leaves already synced settings untouched', () => {
    const text = withUtilitySubagents('{}', MODEL)

    expect(withUtilitySubagents(text, MODEL)).toBe(text)
  })
})

describe('syncCopilotSubagentModels', () => {
  it('creates the settings file for a provider utility model', async () => {
    const path = join(await tempDirectory('ucp-copilot-'), 'nested', 'settings.json')

    await syncCopilotSubagentModels(` ${MODEL} `, path)

    expect(subagents(await readFile(path, 'utf8'))?.['task']).toEqual({ model: MODEL })
  })

  it.each(['', 'copilot/gpt-6-luna'])('ignores the utility model "%s"', async (utilityModel) => {
    const path = join(await tempDirectory('ucp-copilot-'), 'settings.json')
    await writeFile(path, '{}')

    await syncCopilotSubagentModels(utilityModel, path)

    expect(await readFile(path, 'utf8')).toBe('{}')
  })
})

describe('copilotSettingsPath', () => {
  it('honors COPILOT_HOME', () => {
    expect(copilotSettingsPath({ COPILOT_HOME: '/custom' })).toBe('/custom/settings.json')
    expect(copilotSettingsPath({})).toMatch(/\.copilot\/settings\.json$/)
  })
})
