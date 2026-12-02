import { setUtilityModel, shouldNudge } from '@src/extension/utility-model-nudge'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetVSCodeMock, vscodeMock, window, workspace } from '../support/vscode'

beforeEach(() => {
  resetVSCodeMock()
})

describe('shouldNudge', () => {
  const base = { alreadyShown: false, utilityModel: '', copilotInstalled: true, hasModels: true }

  it.each([
    ['missing override', {}, true],
    ['already shown', { alreadyShown: true }, false],
    ['Copilot missing', { copilotInstalled: false }, false],
    ['no chat models added', { hasModels: false }, false],
    ['provider already selected', { utilityModel: 'universal-chat-provider/foo' }, false],
    ['provider already selected with whitespace', { utilityModel: '  universal-chat-provider/foo  ' }, false],
    ['other provider selected', { utilityModel: 'some-other-vendor/model' }, true],
  ])('%s', (_name, overrides, expected) => {
    expect(shouldNudge({ ...base, ...overrides })).toBe(expected)
  })
})

describe('setUtilityModel', () => {
  it('stores the chosen utility model and reasoning effort', async () => {
    const provider = providerWith(model())
    window.showQuickPick
      .mockImplementationOnce(async items => (items as Array<{ model: ReturnType<typeof model> }>)[0])
      .mockImplementationOnce(async items => (items as Array<{ effort: string }>)[1])

    await setUtilityModel(provider as never)

    expect(vscodeMock.settings.get('chat.utilityModel')).toBe('universal-chat-provider/model-a:utility-high')
    expect(vscodeMock.settings.get('chat.utilitySmallModel')).toBe('universal-chat-provider/model-a:utility-high')
    expect(vscodeMock.settings.get('chat.exploreAgent.defaultModel')).toBe('Model A (universal-chat-provider)')
    expect(vscodeMock.settings.get('chat.byokUtilityModelDefault')).toBe('mainAgent')
    expect(vscodeMock.settings.get('github.copilot.chat.executionSubagent.model')).toBe('copilot-utility')
    expect(vscodeMock.settings.get('github.copilot.chat.executionSubagent.useAgenticProxy')).toBe(false)
    expect(vscodeMock.settings.get('github.copilot.chat.searchSubagent.model')).toBe('copilot-utility')
    expect(vscodeMock.settings.get('github.copilot.chat.searchSubagent.useAgenticProxy')).toBe(false)
    expect(vscodeMock.settings.get('github.copilot.chat.exploreAgent.model')).toBeUndefined()
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      'Copilot\'s utility tasks and Explore agent now use Model A (High).',
    )
  })

  it('ignores unregistered experimental Copilot subagent settings', async () => {
    window.showQuickPick.mockImplementation(async items => (items as unknown[])[0])
    const chat = workspace.getConfiguration('chat')
    workspace.getConfiguration
      .mockReturnValueOnce(chat)
      .mockReturnValueOnce({ ...chat, update: vi.fn().mockRejectedValue(new Error('not registered')) })

    await setUtilityModel(providerWith(model()) as never)

    expect(window.showInformationMessage).toHaveBeenCalledWith(
      'Copilot\'s utility tasks and Explore agent now use Model A (Low).',
    )
  })

  it('does not change utility settings when effort selection is cancelled', async () => {
    const provider = providerWith(model())
    window.showQuickPick
      .mockImplementationOnce(async items => (items as Array<{ model: ReturnType<typeof model> }>)[0])
      .mockResolvedValueOnce(undefined)

    await setUtilityModel(provider as never)

    expect(vscodeMock.settings.size).toBe(0)
  })
})

function model() {
  return {
    id: 'model-a',
    name: 'Model A',
    detail: '128K context',
    reasoningLevels: ['low', 'high'],
  }
}

function providerWith(...models: ReturnType<typeof model>[]) {
  return {
    getModels: vi.fn(async () => models),
  }
}
