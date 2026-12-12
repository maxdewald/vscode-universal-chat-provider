import type { ProxyRequestBody } from '@src/chat/requests/request-builder'
import type { OutputChannel } from 'vscode'
import { UniversalChatProvider } from '@src/chat/provider'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CancellationTokenSource, LanguageModelChatMessageRole, LanguageModelChatToolMode, LanguageModelTextPart, LanguageModelToolCallPart, LanguageModelToolResultPart } from 'vscode'
import { createProviderModel, userTextMessage } from '../../support/chat'
import { createExtensionContext, resetVSCodeMock, vscodeMock } from '../../support/vscode'

const capsule = { type: 'compaction', encrypted_content: 'sealed' }
const overflow = { code: 'context_length_exceeded', message: 'over budget' }
const failure = `data: ${JSON.stringify({
  type: 'response.failed',
  response: { error: overflow },
})}\n\n`
const fetchMock = vi.fn<typeof fetch>()
const messages = [
  {
    ...userTextMessage('instructions'),
    role: 3 as LanguageModelChatMessageRole,
  },
  userTextMessage('past request'),
  {
    ...userTextMessage('past reply'),
    role: LanguageModelChatMessageRole.Assistant,
  },
  userTextMessage('current request'),
]

beforeEach(() => {
  resetVSCodeMock()
  vscodeMock.secrets.set('universalChatProvider.apiKey', 'secret')
  vi.stubGlobal('fetch', fetchMock.mockReset())
})

async function run(proxyOwner = 'openai', input = messages, cancellation = new CancellationTokenSource()) {
  const provider = new UniversalChatProvider(createExtensionContext(), vscodeMock.output as unknown as OutputChannel, {
    ensureReady: async () => {},
    baseUrl: () => 'http://proxy',
  })
  const report = vi.fn()
  try {
    await provider.provideLanguageModelChatResponse(createProviderModel({ proxyOwner }), input, {
      toolMode: LanguageModelChatToolMode.Auto,
      tools: [
        { name: 'lookup', description: 'Look up' },
      ],
    }, { report }, cancellation.token)
    return report
  }
  finally {
    provider.dispose()
  }
}

describe('context overflow recovery', () => {
  it.each([
    'openai',
    'anthropic',
    'xai',
    'antigravity',
  ])('compacts only older turns and replays all output on %s', async (owner) => {
    const output = [
      { role: 'user', content: 'retained' },
      capsule,
    ]
    const requests: Request[] = []
    const responses = [
      Response.json({ error: overflow }, { status: 400 }),
      Response.json({ output }),
      new Response('data: {"type":"response.output_text.delta","delta":"answer"}\n\n'),
    ]
    fetchMock.mockImplementation(async (request) => {
      requests.push((request as Request).clone())
      return responses.shift()!
    })

    const report = await run(owner)
    expect(report).toHaveBeenCalledWith(new LanguageModelTextPart('answer'))
    expect(requests.map(request => request.url)).toEqual([
      'http://proxy/v1/responses',
      'http://proxy/v1/responses/compact',
      'http://proxy/v1/responses',
    ])
    const original = await requests[0]!.json() as ProxyRequestBody
    expect(await requests[1]!.json()).toEqual({
      model: original.model,
      input: original.input.slice(1, 3),
    })
    expect(await requests[2]!.json()).toEqual({
      ...original,
      input: [original.input[0], ...output, original.input[3]],
    })
  })

  it('retries an early stream overflow only once', async () => {
    fetchMock.mockResolvedValueOnce(new Response(`data: {"type":"response.created"}\n\n${failure}`))
      .mockResolvedValueOnce(Response.json({
        output: [capsule],
      }))
      .mockResolvedValueOnce(new Response(failure))
    await expect(run()).rejects.toThrow('over budget')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('does not repeat partial output', async () => {
    fetchMock.mockResolvedValueOnce(new Response(`data: {"type":"response.output_text.delta","delta":"partial"}\n\n${failure}`))
    await expect(run()).rejects.toThrow('over budget')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    'google',
    'google-antigravity-cli',
    'copilot',
    'unknown',
  ])('does not probe %s', async (owner) => {
    fetchMock.mockResolvedValueOnce(new Response(failure))
    await expect(run(owner)).rejects.toThrow('over budget')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    new Response('', { status: 501 }),
    Response.json({
      output: [
        { type: 'message' },
      ],
    }),
  ])('keeps the original error if compact is unavailable or unusable', async (response) => {
    fetchMock.mockResolvedValueOnce(Response.json({
      error: { message: 'prompt is too long: 123 tokens' },
    }, { status: 400 }))
      .mockResolvedValueOnce(response)
    await expect(run('anthropic')).rejects.toThrow('prompt is too long')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not compact a lone request or a Copilot summary', async () => {
    fetchMock.mockImplementation(async () => new Response(failure))
    await expect(run('openai', [
      userTextMessage('oversized'),
    ])).rejects.toThrow('over budget')
    await expect(run('openai', [
      ...messages,
      userTextMessage('The history is being compacted so moving forward, all conversation history will be removed'),
    ])).rejects.toThrow('over budget')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not split a tool call from a result bundled with the next user message', async () => {
    fetchMock.mockResolvedValueOnce(new Response(failure))
    await expect(run('openai', [
      ...messages,
      {
        ...userTextMessage(''),
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          new LanguageModelToolCallPart('id', 'lookup', {}),
        ],
      },
      {
        ...userTextMessage(''),
        content: [
          new LanguageModelTextPart('continue'),
          new LanguageModelToolResultPart('id', []),
        ],
      },
    ])).rejects.toThrow('over budget')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops if cancelled during compaction', async () => {
    const cancellation = new CancellationTokenSource()
    fetchMock.mockResolvedValueOnce(new Response(failure)).mockImplementationOnce(async () => {
      cancellation.cancel()
      return Response.json({
        output: [capsule],
      })
    })
    await expect(run('openai', messages, cancellation)).resolves.toBeDefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
