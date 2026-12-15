import { Buffer } from 'node:buffer'
import { UniversalChatProvider } from '@src/chat/provider'
import { SECRET_KEY } from '@src/cliproxy/configuration/credentials'
import { registerImageTool } from '@src/extension/image-generation'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CancellationTokenSource, createExtensionContext, lm, resetVSCodeMock, Uri, vscodeMock, window, workspace } from '../support/vscode'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const model = 'codex/gpt-image-2.6'
const setting = 'universalChatProvider.imageGeneration.model'

beforeEach(() => {
  resetVSCodeMock()
  vscodeMock.settings.set(setting, model)
  vscodeMock.secrets.set(SECRET_KEY, 'test-key')
})

function setup() {
  const provider = new UniversalChatProvider(createExtensionContext(), vscodeMock.output as never, {
    ensureReady: async () => {},
    baseUrl: () => 'http://proxy',
  })
  registerImageTool(provider)
  const tool = lm.registerTool.mock.calls[0]![1]
  const fetch = vi.fn(async (_request: Request) => Response.json({
    data: [
      { b64_json: png },
    ],
  }))
  vi.stubGlobal('fetch', fetch)
  const cancellation = new CancellationTokenSource()
  const invoke = async (edit = false) => tool.invoke({
    input: { prompt: 'A green field', edit },
    toolInvocationToken: undefined,
  }, cancellation.token)
  return { tool, invoke, fetch, cancellation }
}

describe('image tool', () => {
  it.each([false, true])('requests confirmation and returns the image for edit=%s', async (edit) => {
    const { tool, invoke, fetch, cancellation } = setup()
    const prepared = await tool.prepareInvocation!({
      input: { prompt: 'A green field', edit },
    }, cancellation.token)
    expect(prepared?.confirmationMessages?.title).toContain(model)
    if (edit) {
      window.showOpenDialog.mockResolvedValueOnce([
        Uri.file('/chosen.png'),
      ])
      workspace.fs.readFile.mockResolvedValueOnce(Buffer.from(png, 'base64'))
    }
    let body: unknown
    fetch.mockImplementationOnce(async (request) => {
      body = await request.json()
      return Response.json({
        data: [
          { b64_json: png },
        ],
      })
    })
    const result = await invoke(edit)
    const request = fetch.mock.calls[0]![0]
    expect(request.url).toBe(edit ? 'http://proxy/v1/images/edits' : 'http://proxy/v1/images/generations')
    expect(request.headers.get('authorization')).toBe('Bearer test-key')
    expect(body).toEqual({
      model,
      prompt: 'A green field',
      response_format: 'b64_json',
      ...(edit
        ? {
            images: [
              { image_url: `data:image/png;base64,${png}` },
            ],
          }
        : {}),
    })
    expect(result?.content[0]).toMatchObject({
      mimeType: 'image/png',
      data: Buffer.from(png, 'base64'),
    })
  })

  it('does not send a request if disabled, the file picker is dismissed or the request is cancelled', async () => {
    const { invoke, fetch, cancellation } = setup()
    vscodeMock.settings.delete(setting)
    await expect(invoke()).rejects.toThrow('Select an image model')
    vscodeMock.settings.set(setting, model)
    await expect(invoke(true)).resolves.toBeUndefined()
    cancellation.cancel()
    await expect(invoke()).resolves.toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects non-image files before upload and missing image responses', async () => {
    const { invoke, fetch } = setup()
    window.showOpenDialog.mockResolvedValueOnce([
      Uri.file('/not-an-image.png'),
    ])
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('not an image'))
    await expect(invoke(true)).rejects.toThrow('Expected a PNG')
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockResolvedValueOnce(Response.json({ data: [] }))
    await expect(invoke()).rejects.toThrow('no image')
  })
})
