import type { UniversalChatProvider } from '@src/chat/provider'
import type { ServerController } from '@src/cliproxy/controller'
import type { ManageAction } from '@src/extension/ui/manage-menu'
import type { Disposable, ExtensionContext, LogOutputChannel, OutputChannel } from 'vscode'
import { createDictateCommand, dictationEngine, dictationLanguageLabel, dictationMicrophone, selectEngine, selectLanguage, selectMicrophone } from '@src/extension/dictation'
import { imageModel, selectImageModel } from '@src/extension/image-generation'
import { manageProvider } from '@src/extension/ui/manage-menu'
import { showQuotaMenu } from '@src/extension/ui/quota-menu'
import { setUtilityModel, utilityModelLabel } from '@src/extension/utility-model-nudge'
import { extensionId } from '@src/generated/meta'
import { commands, window } from 'vscode'

interface CommandDescriptor extends ManageAction {
  run: () => unknown
}

export function registerCommands(
  provider: UniversalChatProvider,
  controller: ServerController,
  output: LogOutputChannel,
  serverOutput: OutputChannel,
  context: ExtensionContext,
): Disposable[] {
  const actions: CommandDescriptor[] = [
    {
      command: 'universalChatProvider.login',
      run: async () => controller.login(),
      group: 0,
      label: '$(account) Add Account (Login)',
      description: 'Codex, Claude, Antigravity, and more',
    },
    {
      command: 'universalChatProvider.manageAccounts',
      run: async () => controller.manageAccounts(),
      group: 0,
      label: '$(organization) Manage Accounts',
      description: 'List or remove connected accounts',
    },
    {
      command: 'universalChatProvider.showQuota',
      run: async () => showQuotaMenu(
        () => provider.quotaSections(),
        async () => controller.refreshQuotas(),
        controller,
      ),
      group: 0,
      label: '$(pulse) Show Quota & Resets',
      description: 'Remaining quota and limit resets for your accounts',
    },
    {
      command: 'universalChatProvider.setUtilityModel',
      run: async () => setUtilityModel(provider),
      group: 1,
      get label() {
        return `$(sparkle) Utility Model: ${utilityModelLabel(provider)}`
      },
      description: 'Commit messages, titles & summaries',
    },
    {
      command: 'universalChatProvider.selectImageModel',
      run: async () => selectImageModel(provider),
      group: 1,
      get label() {
        const id = imageModel()
        return `$(file-media) Image Model: ${provider.imageModels.get(id) ?? (id || 'Off')}`
      },
      get description() {
        const model = imageModel()
        return model && !provider.imageModels.has(model)
          ? 'Unavailable — change model or turn off'
          : 'Generate and edit images via CLIProxyAPI'
      },
    },
    {
      command: 'universalChatProvider.refresh',
      run: async () => {
        await controller.refreshModelCatalog()
        const models = await provider.forceRefresh(true)
        void window.showInformationMessage(`CLIProxyAPI exposed ${models.length} chat models.`)
      },
      group: 1,
      label: '$(refresh) Refresh Models',
      description: 'Reload models and capabilities',
    },
    {
      command: 'universalChatProvider.selectDictationEngine',
      run: async () => selectEngine(await provider.getModels(true), context.globalState),
      group: 2,
      section: 'Dictation',
      get label() {
        return dictationEngine()
          ? `$(mic-filled) Dictation: ${dictationEngine()}`
          : '$(mic) Dictation: Off'
      },
      get description() {
        return dictationEngine()
          ? 'Change engine or turn off'
          : 'Unofficial speech-to-text'
      },
    },
    {
      command: 'universalChatProvider.selectMicrophone',
      run: async () => selectMicrophone(context.extensionPath),
      group: 2,
      get label() {
        return `$(record) Microphone: ${dictationMicrophone() || 'System Default'}`
      },
      when: () => Boolean(dictationEngine()),
    },
    {
      command: 'universalChatProvider.selectDictationLanguage',
      run: async () => selectLanguage(),
      group: 2,
      get label() {
        return `$(globe) Languages: ${dictationLanguageLabel()}`
      },
      when: () => Boolean(dictationEngine()),
    },
    {
      command: 'universalChatProvider.editDictationVocabulary',
      run: async () => commands.executeCommand('workbench.action.openSettings', '@id:universalChatProvider.dictation.vocabulary'),
      group: 2,
      label: '$(book) Edit Vocabulary…',
      when: () => Boolean(dictationEngine()),
    },
    {
      command: 'universalChatProvider.restartServer',
      run: async () => controller.restartServer(),
      group: 3,
      modes: ['managed'],
      label: '$(debug-restart) Restart Server',
      description: 'Restart the managed server',
    },
    {
      command: 'universalChatProvider.updateBinary',
      run: async () => controller.updateBinary(),
      group: 3,
      modes: ['managed'],
      label: '$(cloud-download) Update Proxy Binary',
      description: 'Check and apply the selected update policy',
    },
    {
      command: 'universalChatProvider.resetServer',
      run: async () => controller.resetServer(),
      group: 3,
      modes: ['managed'],
      label: '$(discard) Reset Managed Server',
      description: 'Recreate the config and keys',
    },
    {
      command: 'universalChatProvider.configure',
      run: async () => provider.configure(),
      group: 3,
      modes: ['external'],
      label: '$(settings-gear) Configure Connection',
      description: 'Set the proxy URL and API key',
    },
    {
      command: 'universalChatProvider.openSettings',
      run: async () => commands.executeCommand('workbench.action.openSettings', `@ext:${extensionId}`),
      group: 4,
      label: '$(gear) Open Settings',
      description: 'Edit this extension\'s settings',
    },
    {
      command: 'universalChatProvider.showLogs',
      run: () => output.show(true),
      group: 4,
      label: '$(output) Show Extension Logs',
      description: 'Diagnostics from the extension itself',
    },
    {
      command: 'universalChatProvider.clearCredentials',
      run: async () => {
        const choice = await window.showWarningMessage(
          'Remove the stored CLIProxyAPI API key from VS Code SecretStorage?',
          { modal: true },
          'Remove',
        )
        if (choice === 'Remove')
          await provider.clearCredentials()
      },
      group: 4,
      label: '$(trash) Clear Stored API Key',
      description: 'Remove the key from SecretStorage',
    },
  ]
  const dictate = createDictateCommand(context, async interactive => provider.getModels(interactive), controller, output)
  const manage = async (): Promise<void> => manageProvider(controller, actions)
  return [
    commands.registerCommand('universalChatProvider.manage', manage),
    commands.registerCommand('universalChatProvider.manage.label', manage),
    commands.registerCommand('universalChatProvider.showServerLogs', () => serverOutput.show(true)),
    ...dictate.disposables,
    commands.registerCommand('universalChatProvider.dictate', dictate.run),
    commands.registerCommand('universalChatProvider.dictate.stop', dictate.run),
    commands.registerCommand('universalChatProvider.dictate.transcribing', dictate.run),
    ...actions.map(action => commands.registerCommand(action.command, action.run)),
  ]
}
