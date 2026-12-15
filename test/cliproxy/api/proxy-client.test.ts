import type { ProxyRequestBody } from '@src/chat/requests/request-builder'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const emptyBody = {} as ProxyRequestBody

beforeEach(() => {
  vi.resetModules()
})

describe('cLIProxyClient', () => {
  it('discovers models and tolerates optional metadata failure', async () => {
    const fetchMock = vi.fn(async (request: Request) => {
      if (request.url === 'http://proxy/v1/models') {
        return Response.json({
          data: [
            { id: 'model-a' },
          ],
        })
      }
      if (request.url.includes('client_version'))
        return new Response('optional unavailable', { status: 503 })
      throw new Error(`Unexpected URL ${request.url}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')
    const client = new CLIProxyClient('http://proxy', 'secret')

    const result = await client.discover()

    expect(result.available).toEqual([
      { id: 'model-a' },
    ])
    expect(result.metadata).toEqual([])
    expect(fetchMock.mock.calls.map(([request]) => request.url)).toContain('http://proxy/v1/models?client_version=latest')
    const modelsRequest = fetchMock.mock.calls.find(([request]) => request.url === 'http://proxy/v1/models')?.[0]
    expect(modelsRequest?.method).toBe('GET')
    expect(modelsRequest?.headers.get('authorization')).toBe('Bearer secret')
    expect(modelsRequest?.headers.get('content-type')).toBe('application/json')
  })

  it('reports JSON and plain-text HTTP errors', async () => {
    const fetchMock = vi.fn(async (request: Request) => {
      if (request.url.includes('client_version'))
        return Response.json({ models: [] })
      return Response.json({
        error: { message: 'bad key' },
      }, { status: 401 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')
    const { ProxyHttpError } = await import('@src/cliproxy/api/errors')
    const client = new CLIProxyClient('http://proxy', 'key')

    await expect(client.discover()).rejects.toMatchObject({
      message: 'bad key',
      status: 401,
    })

    fetchMock.mockResolvedValueOnce(new Response('proxy unavailable', { status: 503 }))
    await expect(client.streamResponse(emptyBody, callbacks(), new AbortController().signal))
      .rejects
      .toEqual(new ProxyHttpError('proxy unavailable', 503))
  })

  it.each([
    ['seconds', '30', 30_000],
    ['garbage', 'soon', undefined],
  ])('reads Retry-After given as %s', async (_name, header, retryAfterMs) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('slow down', {
      status: 429,
      headers: { 'retry-after': header },
    })))
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')

    await expect(new CLIProxyClient('http://proxy', 'key')
      .streamResponse(emptyBody, callbacks(), new AbortController().signal))
      .rejects
      .toMatchObject({ status: 429, retryAfterMs })
  })

  it('keeps the upstream error code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      error: { message: 'OAuth access token has expired.', code: 'upstream_authentication_required' },
    }, { status: 401 })))
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')

    await expect(new CLIProxyClient('http://proxy', 'key')
      .streamResponse(emptyBody, callbacks(), new AbortController().signal))
      .rejects
      .toMatchObject({ status: 401, code: 'upstream_authentication_required' })
  })

  it('reports a top-level JSON HTTP error message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      type: 'error',
      code: 'invalid_request_error',
      message: 'actual proxy reason',
    }, { status: 400 })))
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')
    const { ProxyHttpError } = await import('@src/cliproxy/api/errors')

    await expect(new CLIProxyClient('http://proxy', 'key')
      .streamResponse(emptyBody, callbacks(), new AbortController().signal))
      .rejects
      .toEqual(new ProxyHttpError('actual proxy reason', 400))
  })

  it('ignores an empty top-level JSON HTTP error message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: '   ' }, { status: 400 })))
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')
    const { ProxyHttpError } = await import('@src/cliproxy/api/errors')

    await expect(new CLIProxyClient('http://proxy', 'key')
      .streamResponse(emptyBody, callbacks(), new AbortController().signal))
      .rejects
      .toEqual(new ProxyHttpError('CLIProxyAPI request failed with HTTP 400.', 400))
  })

  it('streams text, thinking, usage, and assembled tool calls exactly once', async () => {
    const events = [
      event({ type: 'response.output_text.delta', delta: 'hello' }),
      'data: not-json\n\n',
      event({ type: 'response.reasoning_summary_text.delta', delta: 'think' }),
      event({
        type: 'response.output_item.added',
        item_id: 'item-1',
        item: {
          type: 'function_call',
          call_id: 'call-1',
          name: 'lookup',
          arguments: '{"q":',
        },
      }),
      event({ type: 'response.function_call_arguments.delta', item_id: 'item-1', delta: '"x"}' }),
      event({
        type: 'response.output_item.done',
        item_id: 'item-1',
        item: { type: 'function_call', call_id: 'call-1', name: 'lookup' },
      }),
      event({
        type: 'response.completed',
        response: {
          error: null,
          incomplete_details: null,
          usage: { input_tokens: 10, output_tokens: 2 },
        },
      }),
      'data: [DONE]\n\n',
      event({
        type: 'response.output_item.done',
        item: {
          type: 'function_call',
          call_id: 'ignored',
          name: 'late',
          arguments: '{}',
        },
      }),
    ].join('')
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>().mockResolvedValue(new Response(events, {
      headers: { 'content-type': 'text/event-stream' },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')
    const handlers = callbacks()
    const signal = new AbortController().signal

    await new CLIProxyClient('http://proxy', 'key').streamResponse({ model: 'x' } as ProxyRequestBody, handlers, signal)

    const request = fetchMock.mock.calls[0]![0]
    expect(request.url).toBe('http://proxy/v1/responses')
    expect(request.method).toBe('POST')
    expect(request.headers.get('authorization')).toBe('Bearer key')
    expect(request.headers.get('content-type')).toBe('application/json')
    expect(request.headers.has('x-session-id')).toBe(false)
    expect(handlers.onText).toHaveBeenCalledWith('hello')
    expect(handlers.onThinking.mock.calls).toEqual([
      ['think', 'output-unknown:0'],
      ['', 'output-unknown:0'],
    ])
    expect(handlers.onToolCall).toHaveBeenCalledTimes(1)
    expect(handlers.onToolCall).toHaveBeenCalledWith('call-1', 'lookup', { q: 'x' })
    expect(handlers.onUsage).toHaveBeenCalledWith({ input_tokens: 10, output_tokens: 2 })
  })

  it.each([
    {
      completion: 'content part',
      partDone: true,
      itemDone: false,
      itemId: 'message-1',
    },
    {
      completion: 'message item',
      partDone: false,
      itemDone: true,
      itemId: 'message-1',
    },
    {
      completion: 'both events',
      partDone: true,
      itemDone: true,
      itemId: 'message-1',
    },
    {
      completion: 'output index fallback',
      partDone: false,
      itemDone: true,
      itemId: undefined,
    },
  ])('renders citation markers once on $completion completion', async ({ partDone, itemDone, itemId }) => {
    const { setJsonValidationErrorReporter } = await import('@src/shared/json')
    const reportValidationError = vi.fn()
    setJsonValidationErrorReporter(reportValidationError)
    const prefix = 'Release notes. '
    const marker = '\uE200cite\uE202turn2view2\uE201'
    const part = {
      type: 'output_text',
      text: `${prefix}${marker} More details.`,
      annotations: [
        {
          type: 'url_citation',
          start_index: prefix.length,
          end_index: prefix.length + marker.length,
          url: 'https://example.com/release',
          title: 'Release notes',
        },
      ],
    }
    const location = { item_id: itemId, output_index: 0, content_index: 0 }
    const body = [
      event({ type: 'response.output_text.delta', ...location, delta: `${prefix}\uE200ci` }),
      event({ type: 'response.output_text.delta', ...location, delta: 'te\uE202turn2view2\uE201 More details.' }),
      partDone
        ? event({ type: 'response.content_part.done', ...location, part })
        : '',
      itemDone
        ? event({
            type: 'response.output_item.done',
            output_index: 0,
            item: {
              id: itemId,
              type: 'message',
              content: [part],
            },
          })
        : '',
      event({ type: 'response.completed', response: {} }),
    ].join('')
    const handlers = callbacks()

    await stream(body, handlers)

    expect(handlers.onText.mock.calls.flat()).toEqual([
      prefix,
      '[Release notes](<https://example.com/release>) More details.',
    ])
    expect(reportValidationError).not.toHaveBeenCalled()
  })

  it('keeps citation metadata scoped to its content part', async () => {
    const marker = '\uE200cite\uE202turn2view2\uE201'
    const location = { item_id: 'message-1', output_index: 0 }
    const content = ['First', 'Second'].map(title => ({
      type: 'output_text',
      text: marker,
      annotations: [
        {
          type: 'url_citation',
          start_index: 0,
          end_index: marker.length,
          url: `https://example.com/${title.toLowerCase()}`,
          title,
        },
      ],
    }))
    const body = [
      ...content.map((part, contentIndex) => event({
        type: 'response.output_text.delta',
        ...location,
        content_index: contentIndex,
        delta: part.text,
      })),
      event({
        type: 'response.output_item.done',
        output_index: 0,
        item: { id: 'message-1', type: 'message', content },
      }),
    ].join('')
    const handlers = callbacks()

    await stream(body, handlers)

    expect(handlers.onText.mock.calls.flat()).toEqual([
      '[First](<https://example.com/first>)',
      '[Second](<https://example.com/second>)',
    ])
  })

  it('appends deduplicated Claude search sources after the text', async () => {
    const { setJsonValidationErrorReporter } = await import('@src/shared/json')
    const reportValidationError = vi.fn()
    setJsonValidationErrorReporter(reportValidationError)
    const location = { item_id: 'message-1', output_index: 0, content_index: 0 }
    const source = (url: string, title: string) => ({
      type: 'web_search_result_location',
      url,
      title,
      cited_text: 'x',
    })
    const body = [
      event({ type: 'response.output_text.delta', ...location, delta: 'Node 26 is out.' }),
      event({
        type: 'response.content_part.done',
        ...location,
        part: {
          type: 'output_text',
          text: 'Node 26 is out.',
          annotations: [
            source('https://nodejs.org/blog', 'Node [Blog]'),
            source('https://nodejs.org/blog', 'Node [Blog]'),
            source('javascript:alert(1)', 'Bad'),
          ],
        },
      }),
    ].join('')
    const handlers = callbacks()

    await stream(body, handlers)

    expect(handlers.onText.mock.calls.flat()).toEqual([
      'Node 26 is out.',
      '\n\n[Node \\[Blog\\]](<https://nodejs.org/blog>)',
    ])
    expect(reportValidationError).not.toHaveBeenCalled()
  })

  it.each([
    ['end of stream', ''],
    ['DONE sentinel', 'data: [DONE]\n\n'],
    [
      'completed response',
      event({ type: 'response.completed', response: {} }),
    ],
    [
      'output limit',
      event({
        type: 'response.incomplete',
        response: {
          incomplete_details: { reason: 'max_output_tokens' },
        },
      }),
    ],
  ])('preserves unannotated buffered text on %s', async (_name, ending) => {
    const text = 'Answer. \uE200cite\uE202turn2view2\uE201 More details.'
    const handlers = callbacks()

    await stream(event({ type: 'response.output_text.delta', delta: text }) + ending, handlers)

    expect(handlers.onText.mock.calls.flat().join('')).toBe(text)
  })

  it('preserves buffered text when the stream fails', async () => {
    const text = 'Answer. \uE200cite\uE202turn2view2\uE201 More details.'
    const handlers = callbacks()
    const body = [
      event({ type: 'response.output_text.delta', delta: text }),
      event({
        type: 'response.failed',
        response: {
          error: { message: 'generation failed' },
        },
      }),
    ].join('')

    await expect(stream(body, handlers)).rejects.toThrow('generation failed')

    expect(handlers.onText.mock.calls.flat().join('')).toBe(text)
  })

  it('preserves the body cache key without duplicating it in a session header', async () => {
    const bodies: unknown[] = []
    const fetchMock = vi.fn(async (request: Request) => {
      bodies.push(await request.clone().json())
      return new Response('data: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')
    const client = new CLIProxyClient('http://proxy', 'key')

    const body = { ...emptyBody, prompt_cache_key: 'session-123' }
    await client.streamResponse(body, callbacks(), new AbortController().signal)
    await client.streamResponse(body, callbacks(), new AbortController().signal)
    await client.streamResponse(emptyBody, callbacks(), new AbortController().signal)

    expect(fetchMock.mock.calls.map(([request]) => request.headers.get('x-session-id')))
      .toEqual([null, null, null])
    expect(bodies).toEqual([body, body, emptyBody])
  })

  it('reports hosted image progress, skips previews and emits each completed image once', async () => {
    const first = { id: 'ig_1', type: 'image_generation_call', result: 'first' }
    const second = { id: 'ig_2', type: 'image_generation_call', result: 'second' }
    const handlers = callbacks()
    await stream([
      event({
        type: 'response.output_item.added',
        item: { type: first.type, id: first.id, result: null },
      }),
      event({ type: 'response.image_generation_call.in_progress', item_id: first.id }),
      event({ type: 'response.image_generation_call.partial_image', item_id: first.id, partial_image_b64: 'preview' }),
      event({ type: 'response.output_item.done', item: first }),
      event({ type: 'response.output_text.delta', delta: 'Here you go.' }),
      event({ type: 'response.image_generation_call.generating', item_id: second.id }),
      event({
        type: 'response.completed',
        response: {
          output: [first, second],
          usage: { output_tokens: 10 },
        },
      }),
    ].join(''), handlers)

    expect(handlers.onThinking.mock.calls).toEqual([
      ['Generating image…', 'ig_1'],
      ['', 'ig_1'],
      ['Generating image…', 'ig_2'],
      ['', 'ig_2'],
    ])
    expect(handlers.onImage.mock.calls).toEqual([
      ['first'],
      ['second'],
    ])
    expect(handlers.onImage).toHaveBeenCalledBefore(handlers.onText)
    expect(handlers.onText).toHaveBeenCalledExactlyOnceWith('Here you go.')
    expect(handlers.onUsage).toHaveBeenCalledWith({ output_tokens: 10 })
    expect(handlers.onToolCall).not.toHaveBeenCalled()
  })

  it('reports hosted search progress without emitting sources or a local tool call', async () => {
    const body = [
      event({
        type: 'response.output_item.added',
        output_index: 0,
        item: { id: 'ws_1', type: 'web_search_call', status: 'in_progress' },
      }),
      event({ type: 'response.web_search_call.searching', item_id: 'ws_1', output_index: 0 }),
      event({ type: 'response.web_search_call.completed', item_id: 'ws_1', output_index: 0 }),
      event({
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          id: 'ws_1',
          type: 'web_search_call',
          status: 'completed',
          action: {
            type: 'search',
            queries: ['current release'],
            sources: [
              { type: 'url', url: 'https://example.com/release' },
            ],
          },
        },
      }),
      event({ type: 'response.output_text.delta', delta: 'Version 2 shipped.' }),
      event({ type: 'response.completed', response: {} }),
    ].join('')
    const handlers = callbacks()

    await stream(body, handlers)

    expect(handlers.onResponseReasoning).not.toHaveBeenCalled()
    expect(handlers.onText).toHaveBeenCalledExactlyOnceWith('Version 2 shipped.')
    expect(handlers.onThinking.mock.calls).toEqual([
      ['Search: current release', 'ws_1'],
      ['', 'ws_1'],
    ])
    expect(handlers.onToolCall).not.toHaveBeenCalled()
  })

  it.each([
    [
      { type: 'open_page', url: 'https://example.com/docs' },
      'Open page: https://example.com/docs',
    ],
    [
      { type: 'search', query: ' current release ' },
      'Search: current release',
    ],
    [
      {
        type: 'search',
        queries: [' first query ', '', 'second query'],
      },
      'Search: first query, second query',
    ],
    [
      { type: 'find_in_page', url: 'https://example.com/docs', pattern: 'release' },
      'Find in page: https://example.com/docs, release',
    ],
    [
      { type: 'scroll_page', url: 'https://example.com/docs', lines: 20 },
      'Scroll page: https://example.com/docs, 20',
    ],
    [
      {
        type: 'inspect-page',
        options: { section: 'news' },
      },
      'Inspect page: {"section":"news"}',
    ],
    [
      { type: 'open_page', url: '  ', extra: null },
      'Open page',
    ],
    [
      {
        type: 'search',
        queries: [],
        sources: [
          { url: 'https://example.com' },
        ],
      },
      'Search',
    ],
    [
      {
        queries: ['legacy query'],
      },
      'Web Search: legacy query',
    ],
    [undefined, 'Web Search'],
    [null, 'Web Search'],
    ['invalid action', 'Web Search'],
  ])('displays hosted web action %j', async (action, expected) => {
    const handlers = callbacks()

    await stream(event({
      type: 'response.output_item.done',
      item: { type: 'web_search_call', status: 'completed', action },
    }), handlers)

    expect(handlers.onThinking.mock.calls).toEqual([
      [expected, 'output-unknown'],
      ['', 'output-unknown'],
    ])
    expect(handlers.onToolCall).not.toHaveBeenCalled()
  })

  it('does not validate absent actions on ordinary response items', async () => {
    const reportValidationError = vi.fn()
    const { setJsonValidationErrorReporter } = await import('@src/shared/json')
    setJsonValidationErrorReporter(reportValidationError)

    await stream(event({
      type: 'response.output_item.done',
      item: { type: 'message', content: [] },
    }), callbacks())

    expect(reportValidationError).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'preserves a trailing HTML comment',
      deltas: ['**Checking settings**\n\n<!-- -->'],
    },
    {
      name: 'preserves an HTML comment split across deltas',
      deltas: ['**Checking settings**\n\n<!-', '- -->'],
    },
    {
      name: 'preserves a literal HTML comment in prose',
      deltas: ['**Plan**\n\nUse `<!-- -->` in JSX.'],
    },
  ])('$name', async ({ deltas }) => {
    const body = [
      ...deltas.map(delta => event({ type: 'response.reasoning_summary_text.delta', delta })),
      event({ type: 'response.reasoning_summary_part.done' }),
      event({ type: 'response.completed' }),
    ].join('')
    const handlers = callbacks()

    await stream(body, handlers)

    expect(handlers.onThinking.mock.calls).toEqual([...deltas, ''].map(delta => [delta, 'output-unknown:0']))
  })

  it('streams full reasoning_text deltas as thinking', async () => {
    const body = [
      event({ type: 'response.reasoning_text.delta', delta: 'step one ' }),
      event({ type: 'response.reasoning_text.delta', delta: 'step two' }),
      event({ type: 'response.reasoning_text.done' }),
      event({ type: 'response.completed' }),
    ].join('')
    const handlers = callbacks()

    await stream(body, handlers)

    expect(handlers.onThinking.mock.calls).toEqual([
      ['step one ', 'output-unknown:0'],
      ['step two', 'output-unknown:0'],
      ['', 'output-unknown:0'],
    ])
  })

  it('streams all eight consecutive Astra summaries as one thinking block before the tool call', async () => {
    const items = [
      ['Evaluating release alternatives', 'Assessing source pinning', 'Evaluating release pinning'],
      ['Evaluating OCI catalog bundle', 'Selecting trimmed vendor source', 'Testing generated manifests'],
      ['Rendering manifests with overlays', 'Selecting a reproducible snapshot'],
    ]
    const handlers = callbacks()

    await stream([
      ...items.flatMap((titles, itemIndex) => titles.flatMap((title, summary_index) => {
        const part = { item_id: `rs_${itemIndex}`, summary_index }
        return [
          event({ ...part, type: 'response.reasoning_summary_text.delta', delta: `**${title}` }),
          event({ ...part, type: 'response.reasoning_summary_text.delta', delta: '**' }),
          event({ ...part, type: 'response.reasoning_summary_part.done' }),
        ]
      })),
      event({
        type: 'response.output_item.done',
        item: { type: 'function_call', id: 'tool_1', name: 'inspect' },
      }),
      event({ type: 'response.completed' }),
    ].join(''), handlers)

    const parts = handlers.onThinking.mock.calls
    expect(new Set(parts.map(([, id]) => id))).toEqual(new Set(['rs_0:0']))
    expect(parts.map(([delta]) => delta).join('')).toBe(items.flat().map(title => `**${title}**`).join('\n\n'))
    expect(parts.filter(([delta]) => delta === '')).toHaveLength(1)
    expect(parts.at(-1)).toEqual(['', 'rs_0:0'])
    expect(handlers.onThinking.mock.invocationCallOrder.at(-1)).toBeLessThan(handlers.onToolCall.mock.invocationCallOrder[0]!)
  })

  it('ends the thinking block with its encrypted reasoning before the tool call', async () => {
    const handlers = callbacks()

    await stream([
      event({
        type: 'response.reasoning_summary_text.delta',
        item_id: 'rs_1',
        summary_index: 0,
        delta: 'plan',
      }),
      event({
        type: 'response.output_item.done',
        item: {
          type: 'reasoning',
          id: 'rs_1',
          summary: [],
          encrypted_content: 'blob',
        },
      }),
      event({
        type: 'response.output_item.done',
        item: {
          type: 'function_call',
          id: 'fc_1',
          call_id: 'call_1',
          name: 'inspect',
        },
      }),
      event({ type: 'response.completed' }),
    ].join(''), handlers)

    expect(handlers.onThinking.mock.calls).toEqual([
      ['plan', 'rs_1:0'],
    ])
    expect(handlers.onReasoning).toHaveBeenCalledExactlyOnceWith(
      [
        {
          type: 'reasoning',
          id: 'rs_1',
          summary: [],
          encrypted_content: 'blob',
        },
      ],
      'rs_1:0',
    )
    expect(handlers.onReasoning.mock.invocationCallOrder[0]).toBeLessThan(handlers.onToolCall.mock.invocationCallOrder[0]!)
  })

  it.each([
    { results: undefined },
    {
      results: [
        { title: 'Reference', url: 'https://example.com', encrypted_content: 'opaque' },
      ],
    },
    { results: [] },
    {
      results: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' },
    },
  ])('keeps completed searches between reasoning items in both history channels: $results', async ({ results }) => {
    const reasoning = (id: string, encrypted_content?: string) => event({
      type: 'response.output_item.done',
      item: {
        type: 'reasoning',
        id,
        summary: [],
        encrypted_content,
      },
    })
    const handlers = callbacks()
    const search = {
      type: 'web_search_call',
      id: 'ws_1',
      status: 'completed',
      action: { type: 'search', query: 'x' },
      results,
    }

    await stream([
      reasoning('rs_1', 'blob-1'),
      event({ type: 'response.output_item.done', item: search }),
      event({
        type: 'response.output_item.done',
        item: { ...search, id: 'ws_2', status: 'failed' },
      }),
      event({
        type: 'response.output_item.done',
        item: { ...search, id: 'ws_3', action: null },
      }),
      event({
        type: 'response.output_item.done',
        item: { ...search, id: 'ws_4', results: 'invalid' },
      }),
      reasoning('rs_2', 'blob-2'),
      reasoning('rs_3'),
      event({
        type: 'response.output_item.done',
        item: {
          type: 'function_call',
          id: 'fc_1',
          call_id: 'call_1',
          name: 'inspect',
        },
      }),
      event({ type: 'response.completed' }),
    ].join(''), handlers, {
      ...emptyBody,
      tools: [
        { type: 'web_search' },
      ],
    })

    const item = (id: string, blob: string) => ({
      type: 'reasoning',
      id,
      summary: [],
      encrypted_content: blob,
    })
    expect(handlers.onReasoning.mock.calls).toEqual([
      [
        [
          item('rs_1', 'blob-1'),
        ],
        'rs_1',
      ],
      [
        [search],
        'ws_1',
      ],
      [
        [
          item('rs_2', 'blob-2'),
        ],
        'rs_2',
      ],
    ])
    expect(handlers.onResponseReasoning).toHaveBeenCalledExactlyOnceWith([
      item('rs_1', 'blob-1'),
      search,
      item('rs_2', 'blob-2'),
    ])
  })

  it('does not emit an empty thinking block for an empty part', async () => {
    const body = [
      event({ type: 'response.reasoning_summary_text.delta', delta: '' }),
      event({ type: 'response.reasoning_summary_part.done' }),
      event({ type: 'response.completed' }),
    ].join('')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)))
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')
    const handlers = callbacks()

    await new CLIProxyClient('http://proxy', 'key')
      .streamResponse(emptyBody, handlers, new AbortController().signal)

    expect(handlers.onThinking).not.toHaveBeenCalled()
  })

  it('forwards prompt cache keys in the request body without a redundant session header', async () => {
    let requestBody: unknown
    const fetchMock = vi.fn<(request: Request) => Promise<Response>>()
      .mockImplementation(async (request) => {
        requestBody = await request.clone().json()
        return new Response(event({ type: 'response.completed' }))
      })
    vi.stubGlobal('fetch', fetchMock)
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')

    await new CLIProxyClient('http://proxy', 'key').streamResponse({ model: 'x', prompt_cache_key: 'universal-chat-provider-cache-key' } as ProxyRequestBody, callbacks(), new AbortController().signal)

    const request = fetchMock.mock.calls[0]![0]
    const { headers } = request
    expect(headers.get('authorization')).toBe('Bearer key')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('session-id')).toBeNull()
    expect(headers.get('session_id')).toBeNull()
    expect(requestBody).toMatchObject({
      prompt_cache_key: 'universal-chat-provider-cache-key',
    })
  })

  it.each([
    ['response.output_item.added', '{"q":"private'],
    ['response.output_item.done', '{bad'],
    ['response.output_item.done', '42'],
    ['response.output_item.done', '[]'],
  ])('rejects invalid tool arguments on %s without forwarding them', async (type, raw) => {
    const handlers = callbacks()
    const body = event({
      type,
      item: { type: 'function_call', name: 'lookup', arguments: raw },
    })
    + event({ type: 'response.completed' })

    await expect(stream(body, handlers)).rejects.toThrow(/^Invalid tool arguments for lookup: expected a JSON object\.$/)
    expect(handlers.onToolCall).not.toHaveBeenCalled()
  })

  it('uses the final argument snapshot rather than a partial delta when flushing a pending call', async () => {
    const handlers = callbacks()
    const body = [
      event({
        type: 'response.output_item.added',
        item_id: 'id',
        item: { type: 'function_call', name: 'lookup', call_id: 'call' },
      }),
      event({ type: 'response.function_call_arguments.delta', item_id: 'id', delta: '{"q":' }),
      event({ type: 'response.function_call_arguments.done', item_id: 'id', arguments: '{"q":"x"}' }),
      event({ type: 'response.completed' }),
    ].join('')

    await stream(body, handlers)
    expect(handlers.onToolCall).toHaveBeenCalledExactlyOnceWith('call', 'lookup', { q: 'x' })
  })

  it('keeps calls without arguments when the response completes', async () => {
    const handlers = callbacks()
    const body = [
      event({
        type: 'response.output_item.added',
        item: {
          type: 'function_call',
          name: 'inspect',
          call_id: 'call',
          arguments: '',
        },
      }),
      event({ type: 'response.completed' }),
    ].join('')

    await stream(body, handlers)
    expect(handlers.onToolCall).toHaveBeenCalledExactlyOnceWith('call', 'inspect', {})
  })

  it.each(['', 'data: [DONE]\n\n'])('rejects a stream cut off during a tool call', async (ending) => {
    const handlers = callbacks()
    const body = event({
      type: 'response.output_item.added',
      item: { type: 'function_call', name: 'lookup', arguments: '{' },
    }) + ending

    await expect(stream(body, handlers)).rejects.toThrow('unfinished tool call')
    expect(handlers.onToolCall).not.toHaveBeenCalled()
  })

  it('preserves partial output and usage when the maximum output token limit is reached', async () => {
    const usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 }
    const body = [
      event({ type: 'response.output_text.delta', delta: 'partial answer' }),
      event({ type: 'response.reasoning_summary_text.delta', delta: 'final thought' }),
      event({
        type: 'response.output_item.added',
        item_id: 'partial-item',
        item: {
          type: 'function_call',
          call_id: 'partial-call',
          name: 'partial_tool',
          arguments: '{"value":',
        },
      }),
      event({
        type: 'response.output_item.done',
        item_id: 'partial-item',
        item: {
          type: 'function_call',
          status: 'incomplete',
          call_id: 'partial-call',
          name: 'partial_tool',
          arguments: '{"value":',
        },
      }),
      event({
        type: 'response.incomplete',
        response: {
          incomplete_details: { reason: 'max_output_tokens' },
          usage,
        },
      }),
    ].join('')
    const handlers = callbacks()

    await expect(stream(body, handlers))
      .resolves
      .toBeUndefined()

    expect(handlers.onText).toHaveBeenCalledWith('partial answer')
    expect(handlers.onThinking.mock.calls).toEqual([
      ['final thought', 'output-unknown:0'],
      ['', 'output-unknown:0'],
    ])
    expect(handlers.onUsage).toHaveBeenCalledWith(usage)
    expect(handlers.onToolCall).not.toHaveBeenCalled()
  })

  it('reports usage and rejects content-filtered responses without flushing pending calls', async () => {
    const usage = { input_tokens: 8, output_tokens: 3, total_tokens: 11 }
    const body = [
      event({ type: 'response.output_text.delta', delta: 'visible prefix' }),
      event({
        type: 'response.output_item.done',
        item: {
          type: 'function_call',
          status: 'completed',
          call_id: 'complete-call',
          name: 'complete_tool',
          arguments: '{}',
        },
      }),
      event({
        type: 'response.output_item.added',
        item_id: 'pending-item',
        item: {
          type: 'function_call',
          call_id: 'pending-call',
          name: 'pending_tool',
          arguments: '{',
        },
      }),
      event({
        type: 'response.incomplete',
        response: {
          incomplete_details: { reason: 'content_filter' },
          usage,
        },
      }),
    ].join('')
    const handlers = callbacks()

    await expect(stream(body, handlers))
      .rejects
      .toThrow('The model provider\'s safety filter refused this response')

    expect(handlers.onText).toHaveBeenCalledWith('visible prefix')
    expect(handlers.onUsage).toHaveBeenCalledWith(usage)
    expect(handlers.onToolCall).toHaveBeenCalledTimes(1)
    expect(handlers.onToolCall).toHaveBeenCalledWith('complete-call', 'complete_tool', {})
  })

  it.each([
    [
      'unknown reason',
      { reason: 'safety_policy' },
      'incomplete response: safety_policy',
    ],
    ['missing reason', {}, 'incomplete response without a reason'],
  ])('rejects an incomplete response with an %s', async (_name, incompleteDetails, message) => {
    await expect(stream(event({
      type: 'response.incomplete',
      response: { incomplete_details: incompleteDetails },
    })))
      .rejects
      .toThrow(message)
  })

  it('rejects empty streaming bodies', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null)))
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')
    const client = new CLIProxyClient('http://proxy', 'key')

    await expect(client.streamResponse(emptyBody, callbacks(), new AbortController().signal))
      .rejects
      .toThrow('empty streaming response')
  })

  it.each([
    [
      'nested error',
      {
        type: 'error',
        error: { message: 'too long' },
      },
      'too long',
    ],
    [
      'failed response',
      {
        type: 'response.failed',
        response: {
          error: { message: 'generation failed' },
        },
      },
      'generation failed',
    ],
    [
      'top-level error',
      { type: 'error', message: 'upstream failed' },
      'upstream failed',
    ],
  ])('surfaces the %s message', async (_name, payload, message) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(event(payload))))
    const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')

    await expect(new CLIProxyClient('http://proxy', 'key')
      .streamResponse(emptyBody, callbacks(), new AbortController().signal))
      .rejects
      .toThrow(message)
  })
})

function callbacks() {
  return {
    onText: vi.fn(),
    onImage: vi.fn<(base64: string) => Promise<void>>().mockResolvedValue(undefined),
    onThinking: vi.fn<(delta: string, id: string) => void>(),
    onToolCall: vi.fn(),
    onUsage: vi.fn(),
    onReasoning: vi.fn(),
    onResponseReasoning: vi.fn(),
  }
}

async function stream(body: string, handlers = callbacks(), request = emptyBody): Promise<void> {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)))
  const { CLIProxyClient } = await import('@src/cliproxy/api/proxy-client')
  return new CLIProxyClient('http://proxy', 'key').streamResponse(request, handlers, new AbortController().signal)
}

function event(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}
