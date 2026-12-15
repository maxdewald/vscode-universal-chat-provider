import type { UniversalChatProvider } from '@src/chat/provider'
import type { Disposable, WorkspaceConfiguration } from 'vscode'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { fileTypeFromBuffer } from 'file-type'
import { commands, ConfigurationTarget, LanguageModelDataPart, LanguageModelToolResult, lm, window, workspace } from 'vscode'

const settings = (): WorkspaceConfiguration => workspace.getConfiguration('universalChatProvider')
const modelKey = 'imageGeneration.model'

export const imageModel = (): string => settings().get<string>(modelKey, '').trim()

export async function selectImageModel(provider: UniversalChatProvider): Promise<void> {
  await provider.getModels(true)
  const models = provider.imageModels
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

interface ImageInput {
  prompt: string
  edit?: boolean
}

export function updateImageToolAvailability(provider: Pick<UniversalChatProvider, 'imageModels'>): void {
  void commands.executeCommand('setContext', 'universalChatProvider.imageModelAvailable', provider.imageModels.includes(imageModel()))
}

export function registerImageTool(provider: Pick<UniversalChatProvider, 'generateImage' | 'imageModels'>): Disposable {
  // VS Code sends separate copies of the input and no shared invocation ID. Don't retain declined prompts.
  const prepared = new Map<string, string>()
  const key = (input: ImageInput): string => createHash('sha256').update(JSON.stringify([input.prompt, input.edit])).digest('hex')
  return lm.registerTool<ImageInput>('image_generation', {
    prepareInvocation({ input }) {
      const model = imageModel()
      if (!provider.imageModels.includes(model))
        throw new Error('Select an available image model in Manage Provider first.')
      if (prepared.size >= 64)
        prepared.delete(prepared.keys().next().value!)
      prepared.set(key(input), model)
      return {
        invocationMessage: input.edit ? 'Editing image' : 'Generating image',
        confirmationMessages: {
          title: `Use ${model} via CLIProxyAPI?`,
          message: `This sends the prompt${input.edit ? ' and an image you choose' : ''} to the image provider and may consume quota.\n\n${input.prompt}`,
        },
      }
    },
    async invoke({ input }, token) {
      const id = key(input)
      const model = prepared.get(id)
      prepared.delete(id)
      if (token.isCancellationRequested)
        return undefined
      if (model === undefined || model !== imageModel() || !provider.imageModels.includes(model))
        throw new Error('The image model changed or is unavailable. Select an image model and try again.')
      const source = input.edit
        ? await selectSource()
        : undefined
      if ((input.edit && source === undefined) || token.isCancellationRequested || model !== imageModel() || !provider.imageModels.includes(model))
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
