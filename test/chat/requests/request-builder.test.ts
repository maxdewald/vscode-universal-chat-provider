import { Buffer } from 'node:buffer'
import { buildRequest, convertMessage, isHistoryCutAtMarker, reasoningMarkerPart, reasoningThinkingMetadata } from '@src/chat/requests/request-builder'
import { describe, expect, it } from 'vitest'
import {
  LanguageModelChatMessageRole,
  LanguageModelChatToolMode,
  LanguageModelDataPart,
  LanguageModelTextPart,
  LanguageModelToolCallPart,
  LanguageModelToolResultPart,
} from 'vscode'
import { createProviderModel, userTextMessage } from '../../support/chat'
import { LanguageModelThinkingPart } from '../../support/vscode'

const model = createProviderModel({
  proxyModelId: 'proxy-model',
  maxOutputTokens: 4096,
  reasoningLevels: ['low', 'high'],
  supportsParallelToolCalls: true,
  supportsWebSearch: true,
})

const PNG_BYTES = new Uint8Array([
  0x89,
  0x50,
  0x4E,
  0x47,
  0x0D,
  0x0A,
  0x1A,
  0x0A,
  0,
  0,
  0,
  13,
  0x49,
  0x48,
  0x44,
  0x52,
])
const PDF_BYTES = new Uint8Array([
  0x25,
  0x50,
  0x44,
  0x46,
  0x2D,
  0x31,
  0x2E,
  0x34,
])

async function convertAll(messages: Parameters<typeof convertMessage>[0][], modelId?: string) {
  return (await Promise.all(messages.map(async message => convertMessage(message, modelId)))).flat()
}

describe('response request conversion', () => {
  it('preserves Copilot system messages as Responses API system input', async () => {
    const systemRole = 3 as LanguageModelChatMessageRole
    const messages = [
      {
        role: systemRole,
        content: [
          new LanguageModelTextPart('You are a coding agent.'),
        ],
        name: undefined,
      },
    ]

    expect(await convertAll(messages)).toEqual([
      {
        role: 'system',
        content: [
          { type: 'input_text', text: 'You are a coding agent.' },
        ],
      },
    ])
    expect((await buildRequest(model, messages, { toolMode: LanguageModelChatToolMode.Auto })).prompt_cache_key)
      .toMatch(/^[a-f0-9]{32}$/)
  })

  it('drops empty text beside assistant tool calls', async () => {
    const messages = [
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          new LanguageModelTextPart(''),
          new LanguageModelTextPart(' '),
          new LanguageModelToolCallPart('call-1', 'lookup', { q: 'x' }),
        ],
        name: undefined,
      },
    ]

    expect(await convertAll(messages)).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'output_text', text: ' ' },
        ],
      },
      {
        type: 'function_call',
        call_id: 'call-1',
        name: 'lookup',
        arguments: '{"q":"x"}',
      },
    ])
  })

  it('replays only this model\'s reasoning markers, ahead of the assistant message they belong to', async () => {
    const reasoning = (id: string) => ({
      type: 'reasoning',
      id,
      summary: [],
      encrypted_content: 'blob',
    })
    // Copilot Chat replays a marker prefixed with the current chat model's id, not the one it was reported with.
    const replayed = (part: { data: Uint8Array }) => LanguageModelDataPart.text(`ucp-fast-model:fast\\${new TextDecoder().decode(part.data).split('\\')[1]}`, 'stateful_marker')
    const request = await buildRequest(model, [
      userTextMessage('hello'),
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          replayed(reasoningMarkerPart('other-model', [
            reasoning('rs_other'),
          ])),
          new LanguageModelToolCallPart('call-1', 'lookup', {}),
        ],
        name: undefined,
      },
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          LanguageModelDataPart.text('gpt-5\\resp_copilot', 'stateful_marker'),
          new LanguageModelTextPart('checking'),
          new LanguageModelToolCallPart('call-2', 'lookup', {}),
          replayed(reasoningMarkerPart('proxy-model', [
            reasoning('rs_own'),
          ])),
        ],
        name: undefined,
      },
    ], { toolMode: LanguageModelChatToolMode.Auto })

    expect(request.input.slice(1)).toEqual([
      {
        type: 'function_call',
        call_id: 'call-1',
        name: 'lookup',
        arguments: '{}',
      },
      reasoning('rs_own'),
      {
        role: 'assistant',
        content: [
          { type: 'output_text', text: 'checking' },
        ],
      },
      {
        type: 'function_call',
        call_id: 'call-2',
        name: 'lookup',
        arguments: '{}',
      },
    ])
  })

  it('never prefixes the marker with a model id, which the Agent Host would read as a previous_response_id', () => {
    const marker = new TextDecoder().decode(reasoningMarkerPart('proxy-model', []).data)

    expect(marker.split('\\')[0]).toBe('universal-chat-provider')
  })

  it('replays reasoning from thinking metadata as the Agent Host hands it back, for this model only', async () => {
    const reasoning = (id: string) => ({
      type: 'reasoning',
      id,
      summary: [],
      encrypted_content: 'blob',
    })
    const request = await buildRequest(model, [
      userTextMessage('hello'),
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          new LanguageModelThinkingPart('summary', 'rs_other', reasoningThinkingMetadata('other-model', [
            reasoning('rs_other'),
          ])),
          new LanguageModelToolCallPart('call-1', 'lookup', {}),
        ],
        name: undefined,
      },
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          new LanguageModelThinkingPart('summary', 'rs_2', reasoningThinkingMetadata('proxy-model', [
            reasoning('rs_1'),
            reasoning('rs_2'),
          ])),
          new LanguageModelThinkingPart('summary', 'rs_0:0', {}),
          new LanguageModelToolCallPart('call-2', 'lookup', {}),
        ],
        name: undefined,
      },
    ], { toolMode: LanguageModelChatToolMode.Auto })

    expect(request.input.slice(1)).toEqual([
      {
        type: 'function_call',
        call_id: 'call-1',
        name: 'lookup',
        arguments: '{}',
      },
      reasoning('rs_1'),
      reasoning('rs_2'),
      {
        type: 'function_call',
        call_id: 'call-2',
        name: 'lookup',
        arguments: '{}',
      },
    ])
  })

  it('replays reasoning once when a round carries both its thinking metadata and its marker', async () => {
    const items = [
      {
        type: 'reasoning',
        id: 'rs_1',
        summary: [],
        encrypted_content: 'blob',
      },
    ]
    const [replayed] = await convertAll([
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          new LanguageModelThinkingPart('', 'rs_1', reasoningThinkingMetadata('proxy-model', items)),
          new LanguageModelToolCallPart('call-1', 'lookup', {}),
          reasoningMarkerPart('proxy-model', items),
        ],
        name: undefined,
      },
    ], 'proxy-model')

    expect(replayed).toEqual(items[0])
  })

  it('recognises a history cut down to a leading marker', () => {
    const marker = LanguageModelDataPart.text('proxy-model\\resp_1', 'stateful_marker')

    expect(isHistoryCutAtMarker([
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [marker],
        name: undefined,
      },
      userTextMessage('tool output'),
    ])).toBe(true)
    expect(isHistoryCutAtMarker([
      userTextMessage('hello'),
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [marker],
        name: undefined,
      },
    ])).toBe(false)
    expect(isHistoryCutAtMarker([
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          new LanguageModelTextPart('hi'),
          marker,
        ],
        name: undefined,
      },
    ])).toBe(false)
    expect(isHistoryCutAtMarker([])).toBe(false)
  })

  it('serializes text, image, data, tool calls, and tool results in order', async () => {
    const messages = [
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          new LanguageModelTextPart('answer'),
          LanguageModelDataPart.text('cited'),
          new LanguageModelToolCallPart('call-1', 'lookup', { q: 'x' }),
        ],
        name: undefined,
      },
      {
        role: LanguageModelChatMessageRole.User,
        content: [
          new LanguageModelDataPart(PNG_BYTES, 'image/png'),
          LanguageModelDataPart.text('notes', 'text/plain'),
          new LanguageModelToolResultPart('call-1', [
            new LanguageModelTextPart('done'),
            LanguageModelDataPart.text('details'),
            new LanguageModelDataPart(new Uint8Array([3]), 'application/octet-stream'),
            { value: 1 },
          ]),
        ],
        name: undefined,
      },
    ]

    expect(await convertAll(messages)).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'output_text', text: 'answer' },
          { type: 'output_text', text: 'cited' },
        ],
      },
      {
        type: 'function_call',
        call_id: 'call-1',
        name: 'lookup',
        arguments: '{"q":"x"}',
      },
      {
        role: 'user',
        content: [
          { type: 'input_image', image_url: `data:image/png;base64,${Buffer.from(PNG_BYTES).toString('base64')}` },
          { type: 'input_text', text: 'notes' },
        ],
      },
      {
        type: 'function_call_output',
        call_id: 'call-1',
        output: 'done\ndetails\n[application/octet-stream data]\n{"value":1}',
      },
    ])
  })

  it('keeps tool screenshots on their call, interleaved with text and other images', async () => {
    const image = new LanguageModelDataPart(PNG_BYTES, 'image/jpeg')
    const result = new LanguageModelToolResultPart('screenshot', [
      new LanguageModelTextPart('before'),
      image,
      LanguageModelDataPart.text('after'),
      image,
      { value: 1 },
    ])
    const input = await convertMessage({
      role: LanguageModelChatMessageRole.User,
      content: [result],
      name: undefined,
    })
    const expectedImage = { type: 'input_image', image_url: `data:image/png;base64,${Buffer.from(PNG_BYTES).toString('base64')}` }
    expect(input).toEqual([
      {
        type: 'function_call_output',
        call_id: 'screenshot',
        output: [
          { type: 'input_text', text: 'before' },
          expectedImage,
          { type: 'input_text', text: 'after' },
          expectedImage,
          { type: 'input_text', text: '{"value":1}' },
        ],
      },
    ])
  })

  it('corrects a mislabelled image mime type from the actual bytes', async () => {
    const messages = [
      {
        role: LanguageModelChatMessageRole.User,
        content: [
          new LanguageModelDataPart(PNG_BYTES, 'image/jpeg'),
        ],
        name: undefined,
      },
    ]

    expect(await convertAll(messages)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'input_image', image_url: `data:image/png;base64,${Buffer.from(PNG_BYTES).toString('base64')}` },
        ],
      },
    ])
  })

  it('sends recognised non-image binaries as files instead of decoded text', async () => {
    const messages = [
      {
        role: LanguageModelChatMessageRole.User,
        content: [
          new LanguageModelDataPart(PDF_BYTES, 'application/pdf'),
        ],
        name: undefined,
      },
    ]

    expect(await convertAll(messages)).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'input_file',
            filename: 'document.pdf',
            file_data: `data:application/pdf;base64,${Buffer.from(PDF_BYTES).toString('base64')}`,
          },
        ],
      },
    ])
  })

  it('keeps text-based formats such as svg as readable text', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect /></svg>'
    const messages = [
      {
        role: LanguageModelChatMessageRole.User,
        content: [
          new LanguageModelDataPart(new TextEncoder().encode(svg), 'image/svg+xml'),
        ],
        name: undefined,
      },
    ]

    expect(await convertAll(messages)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'input_text', text: svg },
        ],
      },
    ])
  })

  it('strips Copilot cache_control marker parts from content and tool results', async () => {
    const messages = [
      {
        role: LanguageModelChatMessageRole.User,
        content: [
          new LanguageModelTextPart('hi'),
          new LanguageModelDataPart(new Uint8Array([1]), 'cache_control'),
          new LanguageModelToolResultPart('call-1', [
            new LanguageModelTextPart('result'),
            new LanguageModelDataPart(new Uint8Array([2]), 'cache_control'),
          ]),
        ],
        name: undefined,
      },
    ]

    expect(await convertAll(messages)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'input_text', text: 'hi' },
        ],
      },
      { type: 'function_call_output', call_id: 'call-1', output: 'result' },
    ])
  })

  it('adds supported reasoning and tool options', async () => {
    const request = await buildRequest(
      model,
      [
        userTextMessage('hello'),
      ],
      {
        toolMode: LanguageModelChatToolMode.Required,
        tools: [
          {
            name: 'lookup',
            description: 'Look up a value',
            inputSchema: {
              $comment: 'tool metadata',
              type: 'object',
              properties: {
                q: {
                  type: 'string',
                  enumDescriptions: ['Query text'],
                },
              },
            },
          },
        ],
      },
      { reasoningEffort: 'high' },
    )

    expect(request).toEqual({
      model: 'proxy-model',
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'hello' },
          ],
        },
      ],
      stream: true,
      max_output_tokens: 4096,
      prompt_cache_key: expect.stringMatching(/^[a-f0-9]{32}$/) as unknown,
      reasoning: { effort: 'high', summary: 'concise' },
      tools: [
        {
          type: 'function',
          name: 'lookup',
          description: 'Look up a value',
          parameters: {
            $comment: 'tool metadata',
            type: 'object',
            properties: {
              q: {
                type: 'string',
                enumDescriptions: ['Query text'],
              },
            },
          },
          strict: false,
        },
      ],
      tool_choice: 'required',
      parallel_tool_calls: true,
    })
  })

  it('adds priority service tier only for Fast variants', async () => {
    const messages = [
      userTextMessage('hello'),
    ]
    const options = { toolMode: LanguageModelChatToolMode.Auto }
    const standard = await buildRequest(model, messages, options)
    const fast = await buildRequest({ ...model, serviceTier: 'priority' }, messages, options)

    expect(standard).not.toHaveProperty('service_tier')
    expect(fast).toHaveProperty('service_tier', 'priority')
    expect(fast.model).toBe('proxy-model')
    expect(fast.prompt_cache_key).toBe(standard.prompt_cache_key)
  })

  it('offers hosted web search automatically without requiring a search', async () => {
    const request = await buildRequest(model, [
      userTextMessage('latest news'),
    ], {
      toolMode: LanguageModelChatToolMode.Auto,
    }, { webSearch: true })

    expect(request).toMatchObject({
      tools: [
        { type: 'web_search' },
      ],
      tool_choice: 'auto',
    })
    expect(request).not.toHaveProperty('parallel_tool_calls')
  })

  it('combines hosted search with local tools in automatic mode', async () => {
    const request = await buildRequest(model, [
      userTextMessage('research this'),
    ], {
      toolMode: LanguageModelChatToolMode.Auto,
      tools: [
        { name: 'lookup', description: 'Look up a value' },
      ],
    }, { webSearch: true })

    expect(request.tools).toEqual([
      expect.objectContaining({ type: 'function', name: 'lookup' }),
      { type: 'web_search' },
    ])
    expect(request.tool_choice).toBe('auto')
    expect(request.parallel_tool_calls).toBe(true)
  })

  it('replays a hosted search once before the local call only when the same Codex model still offers search', async () => {
    const search = {
      id: 'ws_1',
      type: 'web_search_call',
      status: 'completed',
      action: { type: 'search', query: 'HTTP Semantics' },
    }
    const messages = [
      userTextMessage('look up the RFC'),
      {
        role: LanguageModelChatMessageRole.Assistant,
        name: undefined,
        content: [
          new LanguageModelThinkingPart('', search.id, reasoningThinkingMetadata(model.proxyModelId, [search])),
          new LanguageModelToolCallPart('call-1', 'lookup', {}),
          reasoningMarkerPart(model.proxyModelId, [search]),
        ],
      },
    ]
    const options = {
      toolMode: LanguageModelChatToolMode.Auto,
      tools: [
        { name: 'lookup', description: 'Look up a value' },
      ],
    }
    const enabled = { webSearch: true }
    const request = await buildRequest(model, messages, options, enabled)
    expect(request.input.slice(1)).toEqual([
      search,
      expect.objectContaining({ type: 'function_call' }),
    ])

    for (const other of [
      await buildRequest(model, messages, options, { webSearch: false }),
      await buildRequest(model, messages, options, { ...enabled, omitTools: true }),
      await buildRequest(model, messages, { ...options, toolMode: LanguageModelChatToolMode.Required }, enabled),
      await buildRequest({ ...model, proxyModelId: 'other' }, messages, options, enabled),
      await buildRequest({ ...model, proxyOwner: 'anthropic' }, messages, options, enabled),
    ]) {
      expect(other.input.slice(1)).toEqual([
        expect.objectContaining({ type: 'function_call' }),
      ])
    }
  })

  it('keeps Required mode scoped to caller-provided function tools', async () => {
    const request = await buildRequest(model, [
      userTextMessage('look up this value'),
    ], {
      toolMode: LanguageModelChatToolMode.Required,
      tools: [
        { name: 'lookup', description: 'Look up a value' },
      ],
    }, { webSearch: true })

    expect(request.tools).toEqual([
      expect.objectContaining({ type: 'function', name: 'lookup' }),
    ])
    expect(request.tool_choice).toBe('required')
  })

  it('keeps prompt cache keys stable across turns in the same chat seed', async () => {
    const firstTurn = [
      userTextMessage('hello'),
    ]
    const secondTurn = [
      ...firstTurn,
      {
        role: LanguageModelChatMessageRole.Assistant,
        content: [
          new LanguageModelTextPart('hi'),
        ],
        name: undefined,
      },
      userTextMessage('next'),
    ]

    const options = { toolMode: LanguageModelChatToolMode.Auto }
    const key = (await buildRequest(model, firstTurn, options)).prompt_cache_key

    expect(key).toMatch(/^[a-f0-9]{32}$/)
    expect((await buildRequest(model, secondTurn, options)).prompt_cache_key).toBe(key)
  })

  it('keys the prompt cache on every non-marker part of the opening messages', async () => {
    const options = { toolMode: LanguageModelChatToolMode.Auto }
    const keyFor = async (...content: Parameters<typeof convertMessage>[0]['content']) =>
      (await buildRequest(model, [
        { role: LanguageModelChatMessageRole.User, content, name: undefined },
      ], options)).prompt_cache_key
    const base = [
      new LanguageModelTextPart('hello'),
      LanguageModelDataPart.text('notes'),
      new LanguageModelDataPart(PNG_BYTES, 'image/png'),
      new LanguageModelToolResultPart('call-1', [
        new LanguageModelTextPart('done'),
      ]),
      new LanguageModelToolCallPart('call-2', 'lookup', { q: 'x' }),
    ]
    const key = await keyFor(...base)

    await expect(keyFor(...base, new LanguageModelDataPart(new Uint8Array([1]), 'cache_control'), { unknown: true })).resolves.toBe(key)
    for (const [index, changed] of [
      [
        1,
        LanguageModelDataPart.text('other notes'),
      ],
      [
        2,
        new LanguageModelDataPart(PDF_BYTES, 'image/png'),
      ],
      [
        3,
        new LanguageModelToolResultPart('call-1', [
          new LanguageModelTextPart('failed'),
        ]),
      ],
      [
        4,
        new LanguageModelToolCallPart('call-2', 'lookup', { q: 'y' }),
      ],
    ] as const)
      await expect(keyFor(...base.with(index, changed))).resolves.not.toBe(key)
    await expect(keyFor()).resolves.toBeUndefined()
  })

  it('keys a chat that opens with an assistant turn on its first user message', async () => {
    const options = { toolMode: LanguageModelChatToolMode.Auto }
    const greeting = {
      role: LanguageModelChatMessageRole.Assistant,
      content: [
        new LanguageModelTextPart('Hi!'),
      ],
      name: undefined,
    }
    const key = (await buildRequest(model, [
      greeting,
      userTextMessage('hello'),
    ], options)).prompt_cache_key

    expect(key).toMatch(/^[a-f0-9]{32}$/)
    expect((await buildRequest(model, [
      greeting,
      userTextMessage('bye'),
    ], options)).prompt_cache_key).not.toBe(key)
  })

  it('uses model-scoped conversation ids independently of prompt content', async () => {
    const options = {
      toolMode: LanguageModelChatToolMode.Auto,
      modelOptions: { _conversationId: 'chat-1' },
    }
    const key = (await buildRequest(model, [
      userTextMessage('hello'),
    ], options)).prompt_cache_key

    expect(key).toMatch(/^[a-f0-9]{32}$/)
    expect((await buildRequest(model, [
      userTextMessage('rewritten context'),
    ], options)).prompt_cache_key).toBe(key)
    expect((await buildRequest(model, [], options)).prompt_cache_key).toBe(key)
    expect((await buildRequest({ ...model, proxyModelId: 'other-model' }, [], options)).prompt_cache_key).not.toBe(key)
    expect((await buildRequest(model, [
      userTextMessage('hello'),
    ], {
      ...options,
      modelOptions: { _conversationId: 'chat-2' },
    })).prompt_cache_key).not.toBe(key)
  })

  it.each([undefined, null, '', '   ', 42, false])('preserves content-based keys for invalid conversation id %s', async (conversationId) => {
    const messages = [
      userTextMessage('hello'),
    ]
    const options = { toolMode: LanguageModelChatToolMode.Auto }
    const key = (await buildRequest(model, messages, options)).prompt_cache_key

    expect(key).toBeDefined()
    expect((await buildRequest(model, messages, {
      ...options,
      modelOptions: { _conversationId: conversationId },
    })).prompt_cache_key).toBe(key)
  })

  it('falls back to a supported reasoning level and supplies a default tool schema', async () => {
    const request = await buildRequest(model, [], {
      toolMode: LanguageModelChatToolMode.Auto,
      tools: [
        { name: 'empty', description: 'No input' },
      ],
    }, { reasoningEffort: 'medium' })

    expect(request).toHaveProperty('reasoning', { effort: 'low', summary: 'concise' })
    expect(request).not.toHaveProperty('prompt_cache_key')
    expect(request).toMatchObject({
      tools: [
        {
          name: 'empty',
          parameters: { type: 'object', properties: {} },
        },
      ],
      tool_choice: 'auto',
    })
  })

  it('omits reasoning for models without reasoning levels', async () => {
    const plainModel = { ...model, reasoningLevels: [] }
    const request = await buildRequest(plainModel, [], { toolMode: LanguageModelChatToolMode.Auto })

    expect(request).not.toHaveProperty('reasoning')
  })

  it('drops every tool field when tools are omitted', async () => {
    const request = await buildRequest(model, [
      userTextMessage('hello'),
    ], {
      toolMode: LanguageModelChatToolMode.Required,
      tools: [
        { name: 'lookup', description: 'Look up a value' },
      ],
    }, { reasoningEffort: 'low', omitTools: true })

    expect(request).not.toHaveProperty('tools')
    expect(request).not.toHaveProperty('tool_choice')
    expect(request).not.toHaveProperty('parallel_tool_calls')
    expect(request).toHaveProperty('reasoning', { effort: 'low', summary: 'concise' })
  })
})
