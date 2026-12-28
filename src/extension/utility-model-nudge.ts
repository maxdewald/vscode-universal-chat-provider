import type { UniversalChatProvider } from '@src/chat/provider'
import type { ExtensionContext } from 'vscode'
import { UTILITY_SUFFIX, utilityModelId, withUtilityAliases } from '@src/chat/provider'
import { commands, ConfigurationTarget, extensions, window, workspace } from 'vscode'

const SHOWN_KEY = 'universalChatProvider.utilityModelNudgeShown'
const SET_COMMAND = 'universalChatProvider.setUtilityModel'
const UCP_PREFIX = 'universal-chat-provider/'

export function shouldNudge(opts: {
  alreadyShown: boolean
  utilityModel: string
  copilotInstalled: boolean
  hasModels: boolean
}): boolean {
  return !opts.alreadyShown
    && opts.copilotInstalled
    && opts.hasModels
    && !opts.utilityModel.trim().startsWith(UCP_PREFIX)
}

export async function maybeSuggestUtilityModel(context: ExtensionContext, provider: UniversalChatProvider): Promise<void> {
  const models = await provider.getModels(false)
  const should = shouldNudge({
    alreadyShown: context.globalState.get<boolean>(SHOWN_KEY, false),
    utilityModel: workspace.getConfiguration('chat').get<string>('utilityModel', ''),
    copilotInstalled: extensions.getExtension('GitHub.copilot-chat') !== undefined,
    hasModels: models.length > 0,
  })
  if (!should)
    return

  await context.globalState.update(SHOWN_KEY, true)

  const choose = 'Choose Model'
  const choice = await window.showInformationMessage(
    'Copilot generates commit messages, chat titles and summaries with its own models. '
    + 'Use one of your Universal Chat Provider models for those instead?',
    choose,
  )
  if (choice === choose)
    await commands.executeCommand(SET_COMMAND)
}

export async function checkUtilityModels(provider: UniversalChatProvider): Promise<void> {
  const models = await provider.getModels(false, 'all')
  if (models.length === 0)
    return

  const chat = workspace.getConfiguration('chat')
  const available = new Set(withUtilityAliases(models)
    .flatMap(model => [UCP_PREFIX + model.id, `${model.name} (universal-chat-provider)`]))
  const missing = new Set(['utilityModel', 'utilitySmallModel', 'exploreAgent.defaultModel']
    .map(key => chat.get<string>(key, '').trim())
    .filter(value => (value.startsWith(UCP_PREFIX) || value.endsWith(' (universal-chat-provider)')) && !available.has(value)))
  if (missing.size === 0)
    return

  const choose = 'Choose Model'
  if (await window.showWarningMessage(
    `Copilot's utility model ${[...missing].join(', ')} is no longer available, `
    + 'so commit messages, chat titles and subagents will fail. Choose another one?',
    choose,
  ) === choose) {
    await commands.executeCommand(SET_COMMAND)
  }
}

export function utilityModelLabel(provider: UniversalChatProvider): string {
  const value = workspace.getConfiguration('chat').get<string>('utilityModel', '').trim()
  if (!value.startsWith(UCP_PREFIX))
    return value || 'Default'
  const [id = '', effort] = value.slice(UCP_PREFIX.length).split(UTILITY_SUFFIX)
  const name = provider.cachedModel(id)?.name ?? id
  return effort === undefined
    ? name
    : `${name} · ${formatEffort(effort)}`
}

export async function setUtilityModel(provider: UniversalChatProvider): Promise<void> {
  const models = await provider.getModels(true)
  if (models.length === 0) {
    void window.showWarningMessage(
      'No Universal Chat Provider models are available. Configure the provider and refresh its models first.',
    )
    return
  }

  const chat = workspace.getConfiguration('chat')
  const selected = await window.showQuickPick(
    models.map(model => ({
      label: model.name,
      description: UCP_PREFIX + model.id,
      model,
      ...(model.detail !== undefined
        ? { detail: model.detail }
        : {}),
    })),
    {
      title: 'Set Utility Model',
      placeHolder: 'Choose a small, fast and inexpensive model for utility tasks and Explore',
      matchOnDescription: true,
    },
  )
  if (selected === undefined)
    return

  const effort = await pickUtilityEffort(selected.model)
  if (effort === undefined && selected.model.reasoningLevels.length > 0)
    return

  const value = UCP_PREFIX + (effort === undefined
    ? selected.model.id
    : utilityModelId(selected.model.id, effort))
  const exploreValue = `${selected.model.name} (universal-chat-provider)`
  await chat.update('utilityModel', value, ConfigurationTarget.Global)
  await chat.update('utilitySmallModel', value, ConfigurationTarget.Global)
  await chat.update('exploreAgent.defaultModel', exploreValue, ConfigurationTarget.Global)
  await chat.update('byokUtilityModelDefault', 'mainAgent', ConfigurationTarget.Global)
  const copilotChat = workspace.getConfiguration('github.copilot.chat')
  // Experimental Copilot settings may not exist in every VS Code / Copilot version.
  await Promise.allSettled(Object.entries({
    'executionSubagent.model': 'copilot-utility',
    'executionSubagent.useAgenticProxy': false,
    'searchSubagent.model': 'copilot-utility',
    'searchSubagent.useAgenticProxy': false,
  }).map(([key, setting]) => copilotChat.update(key, setting, ConfigurationTarget.Global)))
  void window.showInformationMessage(
    `Copilot's utility tasks and Explore agent now use ${selected.model.name}${effort !== undefined
      ? ` (${formatEffort(effort)})`
      : ''}.`,
  )
}

async function pickUtilityEffort(model: { reasoningLevels: readonly string[] }): Promise<string | undefined> {
  if (model.reasoningLevels.length === 0)
    return undefined
  if (model.reasoningLevels.length === 1)
    return model.reasoningLevels[0]

  const selected = await window.showQuickPick(
    model.reasoningLevels.map(effort => ({
      label: formatEffort(effort),
      description: effort,
      effort,
    })),
    {
      title: 'Set Utility Thinking Effort',
      placeHolder: 'Effort Copilot uses for commit messages, chat titles and summaries',
    },
  )
  return selected?.effort
}

function formatEffort(value: string): string {
  return value === 'xhigh'
    ? 'Extra High'
    : value.replace(/(?:^|[-_\s])\w/g, match => match.toUpperCase())
}
