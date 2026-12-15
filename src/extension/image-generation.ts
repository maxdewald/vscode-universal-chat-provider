import type { UniversalChatProvider } from '@src/chat/provider'
import type { Disposable, WorkspaceConfiguration } from 'vscode'
import { Buffer } from 'node:buffer'
import { fileTypeFromBuffer } from 'file-type'
import { ConfigurationTarget, LanguageModelDataPart, LanguageModelToolResult, lm, window, workspace } from 'vscode'

const settings = (): WorkspaceConfiguration => workspace.getConfiguration('universalChatProvider')
const modelKey = 'imageGeneration.model'

export const imageModel = (): string => settings().get<string>(modelKey, '').trim()

export async function selectImageModel(provider: UniversalChatProvider): Promise<void> {
  const models = await provider.getImageModels()
  const current = imageModel()
  const selected = await window.showQuickPick(
    ['', ...models].map(id => ({
      id,
      label: id || 'Off',
      description: id === current
        ? 'Current'
        : '',
    })),
    {
      title: 'Image Model',
      placeHolder: models.length === 0
        ? 'No image models found. Check your accounts and refresh models.'
        : 'Choose a CLIProxyAPI model for #ucpImage',
    },
  )
  if (selected !== undefined)
    await settings().update(modelKey, selected.id, ConfigurationTarget.Global)
}

async function imageMime(data: Uint8Array): Promise<string> {
  const type = await fileTypeFromBuffer(data)
  if (!type || !['image/png', 'image/jpeg', 'image/webp'].includes(type.mime))
    throw new Error('Expected a PNG, JPEG or WebP image.')
  return type.mime
}

async function selectSource(): Promise<string | undefined> {
  const [file] = await window.showOpenDialog({
    title: 'Choose an image to send to CLIProxyAPI',
    openLabel: 'Send for Editing',
    filters: {
      Images: ['png', 'jpg', 'jpeg', 'webp'],
    },
  }) ?? []
  if (!file)
    return undefined
  const data = await workspace.fs.readFile(file)
  return `data:${await imageMime(data)};base64,${Buffer.from(data).toString('base64')}`
}

export function registerImageTool(provider: Pick<UniversalChatProvider, 'generateImage'>): Disposable {
  return lm.registerTool<{ prompt: string, edit?: boolean }>('ucp_image', {
    prepareInvocation({ input }) {
      return {
        invocationMessage: input.edit ? 'Editing image' : 'Generating image',
        confirmationMessages: {
          title: `Use ${imageModel()} via CLIProxyAPI?`,
          message: `This sends the prompt${input.edit ? ' and an image you choose' : ''} to the image provider and may consume quota.\n\n${input.prompt}`,
        },
      }
    },
    async invoke({ input }, token) {
      const model = imageModel()
      if (!model)
        throw new Error('Select an image model in Manage Provider first.')
      if (token.isCancellationRequested)
        return undefined
      const source = input.edit
        ? await selectSource()
        : undefined
      if ((input.edit && source === undefined) || token.isCancellationRequested || model !== imageModel())
        return undefined
      const data = await provider.generateImage(model, input.prompt, source, token)
      if (!data || token.isCancellationRequested)
        return undefined
      return new LanguageModelToolResult([
        LanguageModelDataPart.image(data, await imageMime(data)),
      ])
    },
  })
}
