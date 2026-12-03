import type { ProviderModel } from '@src/chat/models/model'
import type { UniversalChatProvider } from '@src/chat/provider'
import type { ExtensionContext } from 'vscode'
import { commands, window } from 'vscode'

const VENDOR_ID = 'universal-chat-provider'
const SWITCHED_KEY = 'universalChatProvider.initialChatModelSwitched'
const CHANGE_MODEL_BUTTON = 'Change Model'

export function createInitialChatModelSwitcher(
  context: ExtensionContext,
  provider: Pick<UniversalChatProvider, 'getModels'>,
) {
  return async () => {
    if (context.globalState.get<boolean>(SWITCHED_KEY, false))
      return undefined
    const before = await provider.getModels(false).catch((): readonly ProviderModel[] => [])
    if (before.length > 0)
      return undefined
    return async (message: string): Promise<void> => {
      const models = await provider.getModels(false).catch((): readonly ProviderModel[] => [])
      const model = models.find(candidate => candidate.serviceTier === undefined) ?? models[0]
      if (model === undefined) {
        void window.showInformationMessage(message)
        return
      }
      try {
        await commands.executeCommand('workbench.action.chat.open', {
          modelSelector: { vendor: VENDOR_ID, id: model.id },
        })
      }
      catch {
        void window.showInformationMessage(message)
        return
      }
      await context.globalState.update(SWITCHED_KEY, true)
      const choice = await window.showInformationMessage(
        `${message} Chat switched to ${model.name}.`,
        CHANGE_MODEL_BUTTON,
      )
      if (choice === CHANGE_MODEL_BUTTON) {
        try {
          await commands.executeCommand('workbench.action.chat.open')
          await commands.executeCommand('workbench.action.chat.openModelPicker')
        }
        catch {}
      }
    }
  }
}
