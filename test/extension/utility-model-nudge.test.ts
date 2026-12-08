import { checkUtilityModels, maybeSuggestUtilityModel, setUtilityModel, shouldNudge } from '@src/extension/utility-model-nudge'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { commands, createExtensionContext, extensions, resetVSCodeMock, vscodeMock, window, workspace } from '../support/vscode'

beforeEach(() => {
  resetVSCodeMock()
})

describe('shouldNudge', () => {
  const base = {
    alreadyShown: false,
    utilityModel: '',
    copilotInstalled: true,
    hasModels: true,
  }

  it.each([
    ['missing override', {}, true],
    [
      'already shown',
      { alreadyShown: true },
      false,
    ],
    [
      'Copilot missing',
      { copilotInstalled: false },
      false,
    ],
    [
      'no chat models added',
      { hasModels: false },
      false,
    ],
    [
      'provider already selected',
      { utilityModel: 'universal-chat-provider/foo' },
      false,
    ],
    [
      'provider already selected with whitespace',
      { utilityModel: '  universal-chat-provider/foo  ' },
      false,
    ],
    [
      'other provider selected',
      { utilityModel: 'some-other-vendor/model' },
      true,
    ],
  ])('%s', (_name, overrides, expected) => {
    expect(shouldNudge({
      ...base,
      ...overrides,
    })).toBe(expected)
  })
})

describe('maybeSuggestUtilityModel', () => {
  it('nudges once and opens the picker when the user accepts', async () => {
    const context = createExtensionContext()
    const provider = providerWith(model()) as never
    extensions.getExtension.mockReturnValue({})
    window.showInformationMessage.mockResolvedValueOnce('Choose Model')

    await maybeSuggestUtilityModel(context, provider)
    await maybeSuggestUtilityModel(context, provider)

    expect(window.showInformationMessage).toHaveBeenCalledTimes(1)
    expect(commands.executeCommand).toHaveBeenCalledExactlyOnceWith('universalChatProvider.setUtilityModel')
  })
})

describe('checkUtilityModels', () => {
  it('stays quiet while every configured utility model is available', async () => {
    vscodeMock.settings.set('chat.utilityModel', 'universal-chat-provider/model-a:utility-low')
    vscodeMock.settings.set('chat.exploreAgent.defaultModel', 'Model A (universal-chat-provider)')

    await checkUtilityModels(providerWith(model()) as never)

    expect(window.showWarningMessage).not.toHaveBeenCalled()
  })

  it.each([
    ['chat.utilityModel', 'universal-chat-provider/gone:utility-low'],
    ['chat.utilitySmallModel', 'universal-chat-provider/model-a:utility-xhigh'],
    ['chat.exploreAgent.defaultModel', 'Gone (universal-chat-provider)'],
  ])('asks for a new model when %s is unavailable', async (setting, value) => {
    vscodeMock.settings.set(setting, value)
    window.showWarningMessage.mockResolvedValueOnce('Choose Model')

    await checkUtilityModels(providerWith(model()) as never)

    expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining(value), 'Choose Model')
    expect(commands.executeCommand).toHaveBeenCalledExactlyOnceWith('universalChatProvider.setUtilityModel')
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
      .mockReturnValueOnce({
        ...chat,
        update: vi.fn().mockRejectedValue(new Error('not registered')),
      })

    await setUtilityModel(providerWith(model()) as never)

    expect(window.showInformationMessage).toHaveBeenCalledWith(
      'Copilot\'s utility tasks and Explore agent now use Model A (Low).',
    )
  })

  it.each([
    [
      'no reasoning levels',
      [],
      'universal-chat-provider/model-a',
      'Model A.',
    ],
    [
      'a single reasoning level',
      ['xhigh'],
      'universal-chat-provider/model-a:utility-xhigh',
      'Model A (Extra High).',
    ],
  ])('skips the effort picker for a model with %s', async (_name, reasoningLevels, value, suffix) => {
    const { detail: _, ...withoutDetail } = model()
    window.showQuickPick.mockImplementationOnce(async items => (items as unknown[])[0])

    await setUtilityModel(providerWith({ ...withoutDetail, reasoningLevels }) as never)

    expect(window.showQuickPick).toHaveBeenCalledTimes(1)
    expect(vscodeMock.settings.get('chat.utilityModel')).toBe(value)
    expect(window.showInformationMessage).toHaveBeenCalledWith(`Copilot's utility tasks and Explore agent now use ${suffix}`)
  })

  it('does not change utility settings when model selection is cancelled', async () => {
    await setUtilityModel(providerWith(model()) as never)

    expect(vscodeMock.settings.size).toBe(0)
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

function providerWith(...models: Array<Omit<ReturnType<typeof model>, 'detail'>>) {
  return {
    getModels: vi.fn(async () => models),
  }
}
