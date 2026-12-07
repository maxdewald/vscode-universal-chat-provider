import { createInitialChatModelSwitcher } from '@src/extension/initial-chat-model'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProviderModel } from '../support/chat'
import { commands, createExtensionContext, resetVSCodeMock, window } from '../support/vscode'

beforeEach(() => {
  resetVSCodeMock()
  commands.executeCommand.mockClear()
})

describe('createInitialChatModelSwitcher', () => {
  it('switches Chat once to the first non-fast model on 0 -> >0 login and opens the picker on Change Model', async () => {
    const context = createExtensionContext()
    const fast = createProviderModel({ id: 'claude-sonnet:fast', name: 'Claude Sonnet (Fast Mode)', serviceTier: 'priority' })
    const standard = createProviderModel({ id: 'claude-sonnet', name: 'Claude Sonnet' })
    const getModels = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([fast, standard])
    window.showInformationMessage.mockResolvedValueOnce('Change Model')

    const track = createInitialChatModelSwitcher(context, { getModels })
    const notify = await track()
    expect(notify).toBeDefined()

    await notify!('Claude account connected.')

    expect(commands.executeCommand).toHaveBeenNthCalledWith(1, 'workbench.action.chat.open', {
      modelSelector: { vendor: 'universal-chat-provider', id: 'claude-sonnet' },
    })
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      'Claude account connected. Chat switched to Claude Sonnet.',
      'Change Model',
    )
    expect(commands.executeCommand).toHaveBeenNthCalledWith(2, 'workbench.action.chat.open')
    expect(commands.executeCommand).toHaveBeenNthCalledWith(3, 'workbench.action.chat.openModelPicker')
    expect(context.globalState.get('universalChatProvider.initialChatModelSwitched', false)).toBe(true)

    await expect(track()).resolves.toBeUndefined()
  })

  it('does not switch when models already existed before login', async () => {
    const context = createExtensionContext()
    const getModels = vi.fn().mockResolvedValue([
      createProviderModel(),
    ])

    const track = createInitialChatModelSwitcher(context, { getModels })
    await expect(track()).resolves.toBeUndefined()
    expect(commands.executeCommand).not.toHaveBeenCalled()
  })

  it('falls back to the plain connected toast without setting the flag when switching fails', async () => {
    const context = createExtensionContext()
    const getModels = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        createProviderModel(),
      ])
    commands.executeCommand.mockRejectedValueOnce(new Error('unavailable'))

    const track = createInitialChatModelSwitcher(context, { getModels })
    const notify = await track()
    await notify!('Claude account connected.')

    expect(window.showInformationMessage).toHaveBeenCalledWith('Claude account connected.')
    expect(context.globalState.get('universalChatProvider.initialChatModelSwitched', false)).toBe(false)
  })
})
