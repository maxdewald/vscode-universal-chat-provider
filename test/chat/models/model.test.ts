import type { CatalogModel } from '@src/chat/models/catalog'
import type { ModelMappingOptions, ProxyModelListEntry, ProxyModelMetadata } from '@src/chat/models/model'
import { mapProxyModels as mapModels } from '@src/chat/models/model'
import { describe, expect, it } from 'vitest'

function mapProxyModels(
  available: readonly ProxyModelListEntry[],
  metadata: readonly ProxyModelMetadata[],
  catalog: Map<string, CatalogModel>,
  options: ModelMappingOptions,
) {
  return mapModels(available, metadata, { router: catalog, modelsDev: catalog }, options)
}

describe('model mapping', () => {
  it.each([
    ['devin/swe-2', 'cognition', 'SWE-2'],
    ['muse-spark-1.3', 'meta', 'Muse Spark 1.3'],
  ])('keeps %s using proxy metadata without external catalogs', (id, owner, name) => {
    const models = mapProxyModels(
      [
        {
          id,
          owned_by: owner,
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
      ],
      [
        {
          slug: id,
          display_name: name,
          input_modalities: ['text', 'image'],
        },
      ],
      new Map(),
      {},
    )

    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      proxyModelId: id,
      proxyOwner: owner,
      name,
      maxInputTokens: 128_000,
      maxOutputTokens: 8192,
      capabilities: { imageInput: true, toolCalling: true },
    })
  })

  it('keeps one Antigravity CLI model per base model with an effort picker', () => {
    const owned_by = 'google-antigravity-cli'
    const catalog = new Map([
      [
        'gemini-3.8-flash',
        {
          id: 'gemini-3.8-flash',
          display_name: 'Gemini 3.8 Flash',
          context_length: 1_048_576,
          max_completion_tokens: 65_536,
          thinking: {
            levels: ['low', 'medium', 'high'],
          },
        },
      ],
    ])
    const models = mapProxyModels(
      [
        'agy/default',
        'gemini-3.8-flash',
        'gemini-3.8-flash-high',
        'gemini-3.8-flash-low',
      ].map(id => ({ id, owned_by })),
      [],
      catalog,
      {},
    )

    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      proxyModelId: 'gemini-3.8-flash',
      detail: 'Antigravity',
      reasoningLevels: ['low', 'medium', 'high'],
    })
  })

  it('names discovered agy/ models without duplicates or raw IDs', () => {
    const owned_by = 'google-antigravity-cli'
    const catalog = new Map([
      [
        'gemini-3.8-flash',
        {
          id: 'gemini-3.8-flash',
          display_name: 'Gemini 3.8 Flash',
          context_length: 1_048_576,
          max_completion_tokens: 65_536,
        },
      ],
      [
        'gemini-4-hydrogen',
        {
          id: 'gemini-4-hydrogen',
          display_name: 'Gemini 4 Hydrogen',
          context_length: 1_048_576,
          max_completion_tokens: 65_536,
        },
      ],
    ])
    const ids = [
      'agy/default',
      'gemini-3.8-flash',
      'gemini-3.8-flash-high',
      'agy/gemini-3.8-flash',
      'agy/gemini-3.8-flash-low',
      'agy/gemini-4-hydrogen',
      'agy/gemini-4-hydrogen-high',
      'agy/gemini-4-hydrogen-xhigh',
      'agy/gemini-4-hydrogen-max',
    ]
    const levels = [
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ].map(effort => ({ effort }))
    const collisions: string[] = []
    const models = mapProxyModels(
      ids.map(id => ({ id, owned_by })),
      ids.map(slug => ({ slug, supported_reasoning_levels: levels })),
      catalog,
      {
        onCollision: message => collisions.push(message),
      },
    )

    expect(collisions).toEqual([])
    expect(models.map(model => [model.proxyModelId, model.name])).toEqual([
      ['agy/gemini-3.8-flash', 'Gemini 3.8 Flash'],
      ['agy/gemini-4-hydrogen', 'Gemini 4 Hydrogen'],
    ])
    expect(models[1]!.reasoningLevels).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ])
  })

  it('uses models.dev exclusively for OpenAI-compatible models', () => {
    const [model] = mapModels(
      [
        { id: 'opencode.ai/deepseek-v4-flash', owned_by: 'opencode.ai', context_length: 272_000 },
      ],
      [
        {
          slug: 'opencode.ai/deepseek-v4-flash',
          input_modalities: ['text', 'image'],
        },
      ],
      {
        router: new Map([
          [
            'deepseek-v4-flash',
            {
              id: 'deepseek-v4-flash',
              display_name: 'Router DeepSeek',
              context_length: 272_000,
              max_completion_tokens: 16_000,
              supportedInputModalities: ['text', 'image'],
            },
          ],
        ]),
        modelsDev: new Map([
          [
            'opencode.ai/deepseek-v4-flash',
            {
              id: 'deepseek-v4-flash',
              display_name: 'DeepSeek V4 Flash (New)',
              context_length: 616_000,
              max_completion_tokens: 384_000,
              supportedInputModalities: ['text'],
              supported_parameters: ['tools'],
            },
          ],
        ]),
      },
      {},
    )

    expect(model).toMatchObject({
      name: 'DeepSeek V4 Flash (New)',
      maxInputTokens: 616_000,
      maxOutputTokens: 384_000,
      capabilities: { imageInput: false, toolCalling: true },
    })
  })

  it('ignores models.dev for OAuth models', () => {
    const [model] = mapModels(
      [
        {
          id: 'gpt-5.4',
          owned_by: 'openai',
          context_length: 272_000,
          max_completion_tokens: 128_000,
        },
      ],
      [
        {
          slug: 'gpt-5.4',
          display_name: 'CLIProxy GPT',
          input_modalities: ['text', 'image'],
        },
      ],
      {
        router: new Map([
          [
            'gpt-5.4',
            { id: 'gpt-5.4', display_name: 'Router GPT' },
          ],
        ]),
        modelsDev: new Map([
          [
            'gpt-5.4',
            {
              id: 'gpt-5.4',
              display_name: 'models.dev GPT',
              context_length: 1,
              max_completion_tokens: 1,
              supportedInputModalities: ['text'],
              supported_parameters: [],
            },
          ],
        ]),
      },
      {},
    )

    expect(model).toMatchObject({
      name: 'CLIProxy GPT',
      maxInputTokens: 272_000,
      maxOutputTokens: 128_000,
      capabilities: { imageInput: true, toolCalling: true },
    })
  })

  it('creates one entry with a reasoning-effort selector', () => {
    const models = mapProxyModels(
      [
        { id: 'gpt-5.4', owned_by: 'openai' },
      ],
      [
        {
          slug: 'gpt-5.4',
          display_name: 'GPT-5.4',
          context_window: 272_000,
          max_context_window: 921_000,
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'medium' },
            { effort: 'high' },
            { effort: 'xhigh' },
            { effort: 'max' },
            { effort: 'ultra' },
          ],
          default_reasoning_level: 'medium',
          input_modalities: ['text', 'image'],
        },
      ],
      new Map([
        [
          'gpt-5.4',
          {
            id: 'gpt-5.4',
            max_completion_tokens: 128_000,
            supported_parameters: ['tools'],
          },
        ],
      ]),
      {},
    )

    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      id: 'gpt-5.4',
      name: 'GPT-5.4',
      proxyModelId: 'gpt-5.4',
      family: 'gpt-5.4',
      maxInputTokens: 921_000,
      maxOutputTokens: 128_000,
      capabilities: { imageInput: true, toolCalling: true },
      reasoningLevels: [
        'low',
        'medium',
        'high',
        'xhigh',
        'max',
        'ultra',
      ],
      reasoningEffort: 'medium',
    })
    expect(models[0]?.configurationSchema).toEqual({
      properties: {
        contextSize: {
          type: 'number',
          enum: [272_000, 921_000],
          enumItemLabels: ['400K', '1M'],
          default: 272_000,
          description: 'Context Size',
          group: 'tokens',
        },
        reasoningEffort: {
          type: 'string',
          enum: [
            'low',
            'medium',
            'high',
            'xhigh',
            'max',
            'ultra',
          ],
          enumItemLabels: [
            'Low',
            'Medium',
            'High',
            'Extra High',
            'Max',
            'Ultra',
          ],
          default: 'medium',
          description: 'Thinking Effort',
          group: 'navigation',
        },
      },
    })
  })

  it('honors the proxy default reasoning level when it names an offered level', () => {
    const [model] = mapProxyModels(
      [
        {
          id: 'gpt-5.4',
          owned_by: 'openai',
          context_length: 400_000,
          max_completion_tokens: 128_000,
        },
      ],
      [
        {
          slug: 'gpt-5.4',
          display_name: 'GPT-5.4',
          default_reasoning_level: 'low',
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'medium' },
            { effort: 'high' },
          ],
        },
      ],
      new Map(),
      {},
    )

    expect(model?.reasoningEffort).toBe('low')
    expect(model?.configurationSchema?.properties.reasoningEffort?.default).toBe('low')
  })

  it('keeps every provider model while filtering media-only endpoints', () => {
    const models = mapProxyModels(
      [
        {
          id: 'claude-sonnet',
          owned_by: 'anthropic',
          context_length: 200_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'grok-code',
          owned_by: 'xai',
          context_length: 256_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'image-generation',
          owned_by: 'openai',
          context_length: 4096,
          max_completion_tokens: 8192,
        },
      ],
      [],
      new Map([
        [
          'mai',
          { id: 'mai', context_length: 128_000, max_completion_tokens: 8192 },
        ],
        [
          'mystery',
          { id: 'mystery', context_length: 128_000, max_completion_tokens: 8192 },
        ],
      ]),
      {},
    )

    expect(models.map(model => model.id)).toEqual(['claude-sonnet', 'grok-code'])
  })

  it('skips unsupported models that have no proxy or catalog limits', () => {
    const skipped: { id: string, reason: string }[] = []
    const models = mapProxyModels(
      [
        { id: 'vendor/unknown-model', owned_by: 'openrouter.ai' },
      ],
      [],
      new Map(),
      {
        onSkipped: (id, reason) => skipped.push({ id, reason }),
      },
    )

    expect(models).toEqual([])
    expect(skipped).toEqual([
      {
        id: 'vendor/unknown-model',
        reason: 'model is not supported: models.dev metadata is unavailable',
      },
    ])
  })

  it('adds an advertised Fast variant while preserving canonical model identity', () => {
    const models = mapProxyModels(
      [
        {
          id: 'gpt-5.6-sol',
          owned_by: 'openai',
          context_length: 372_000,
          max_completion_tokens: 128_000,
        },
      ],
      [
        {
          slug: 'gpt-5.6-sol',
          display_name: 'GPT-5.6 Sol',
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'high' },
          ],
          default_reasoning_level: 'low',
        },
      ],
      new Map([
        [
          'gpt-5.6-sol',
          { id: 'gpt-5.6-sol', fastCostMultiplier: 2 },
        ],
      ]),
      {},
    )

    expect(models).toHaveLength(2)
    expect(models.map(model => ({
      id: model.id,
      name: model.name,
      detail: model.detail,
      family: model.family,
      proxyModelId: model.proxyModelId,
      serviceTier: model.serviceTier,
    }))).toEqual([
      {
        id: 'gpt-5.6-sol',
        name: 'GPT-5.6 Sol',
        detail: 'Codex',
        family: 'gpt-5.6-sol',
        proxyModelId: 'gpt-5.6-sol',
        serviceTier: undefined,
      },
      {
        id: 'gpt-5.6-sol:fast',
        name: 'GPT-5.6 Sol (Fast Mode)',
        detail: '2x usage · Codex',
        family: 'gpt-5.6-sol',
        proxyModelId: 'gpt-5.6-sol',
        serviceTier: 'priority',
      },
    ])
    expect(models[1]?.configurationSchema).toEqual(models[0]?.configurationSchema)
    expect(models[1]?.reasoningLevels).toEqual(models[0]?.reasoningLevels)
  })

  it('adds a Fast variant for Claude models, which advertise no service tier', () => {
    const models = mapProxyModels(
      [
        {
          id: 'claude-opus-5',
          owned_by: 'anthropic',
          context_length: 1_000_000,
          max_completion_tokens: 128_000,
        },
      ],
      [
        { slug: 'claude-opus-5', display_name: 'Claude Opus 5' },
      ],
      new Map([
        [
          'claude-opus-5',
          { id: 'claude-opus-5', fastCostMultiplier: 2 },
        ],
      ]),
      {},
    )

    expect(models.map(model => ({ id: model.id, detail: model.detail, serviceTier: model.serviceTier }))).toEqual([
      { id: 'claude-opus-5', detail: 'Claude Code', serviceTier: undefined },
      { id: 'claude-opus-5:fast', detail: 'Usage credits, 2x price · Claude Code', serviceTier: 'priority' },
    ])
  })

  it('makes only superseded releases non-selectable when latestOnly is set', () => {
    const models = mapProxyModels(
      [
        'gpt-5.6-sol',
        'gpt-6.1-sol',
        'gpt-5.6-terra',
        'gpt-6-luna',
      ]
        .map(id => ({
          id,
          owned_by: 'openai',
          context_length: 272_000,
          max_completion_tokens: 128_000,
        })),
      [],
      new Map([
        [
          'gpt-5.6-sol',
          { id: 'gpt-5.6-sol', release_date: '2026-07-09' },
        ],
        [
          'gpt-6.1-sol',
          { id: 'gpt-6.1-sol', release_date: '2026-10-01' },
        ],
        [
          'gpt-5.6-terra',
          { id: 'gpt-5.6-terra', release_date: '2026-07-09' },
        ],
      ]),
      { latestOnly: true },
    )

    expect(models.filter(model => model.isUserSelectable !== false).map(model => model.id).sort())
      .toEqual(['gpt-5.6-terra', 'gpt-6-luna', 'gpt-6.1-sol'])
    expect(models.find(model => model.id === 'gpt-5.6-sol')).toMatchObject({
      isUserSelectable: false,
      proxyModelId: 'gpt-5.6-sol',
    })
  })

  it('does not add a Fast variant when no fast mode is advertised', () => {
    const models = mapProxyModels(
      [
        {
          id: 'gpt-5.4-mini',
          owned_by: 'openai',
          context_length: 272_000,
          max_completion_tokens: 128_000,
        },
      ],
      [
        { slug: 'gpt-5.4-mini' },
      ],
      new Map(),
      {},
    )

    expect(models.map(model => model.id)).toEqual(['gpt-5.4-mini'])
  })

  it.each([
    [
      'supported OpenAI route',
      'openai',
      true,
      'text_and_image',
      true,
    ],
    [
      'text-only OpenAI route',
      'openai',
      true,
      'text',
      true,
    ],
    [
      'supported Anthropic route',
      'anthropic',
      true,
      'text_and_image',
      true,
    ],
    [
      'disabled upstream',
      'openai',
      false,
      'text_and_image',
      false,
    ],
    [
      'missing support flag',
      'openai',
      undefined,
      'text_and_image',
      false,
    ],
    [
      'missing tool type',
      'openai',
      true,
      undefined,
      false,
    ],
    [
      'unknown tool type',
      'openai',
      true,
      'future_search',
      false,
    ],
  ] as const)('maps hosted search capability for %s', (_name, owner, supportsSearchTool, webSearchToolType, expected) => {
    const [model] = mapProxyModels(
      [
        {
          id: 'search-model',
          owned_by: owner,
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
      ],
      [
        {
          slug: 'search-model',
          ...(supportsSearchTool === undefined
            ? {}
            : { supports_search_tool: supportsSearchTool }),
          ...(webSearchToolType === undefined
            ? {}
            : { web_search_tool_type: webSearchToolType }),
        },
      ],
      new Map(),
      {},
    )

    expect(model?.supportsWebSearch).toBe(expected)
  })

  it('advertises exact model identities independently of provider categories', () => {
    const entries = [
      {
        id: 'gpt-5.6-sol',
        owned_by: 'openai',
        context_length: 372_000,
        max_completion_tokens: 128_000,
      },
      {
        id: 'claude-fable-5',
        owned_by: 'anthropic',
        context_length: 1_000_000,
        max_completion_tokens: 128_000,
      },
      {
        id: 'gemini-3.5-flash',
        owned_by: 'google',
        context_length: 1_048_576,
        max_completion_tokens: 65_536,
      },
      {
        id: 'grok-code-fast-1',
        owned_by: 'xai',
        context_length: 256_000,
        max_completion_tokens: 65_536,
      },
      {
        id: 'claude-opus-4-6-thinking',
        owned_by: 'antigravity',
        context_length: 200_000,
        max_completion_tokens: 64_000,
      },
      {
        id: 'vendor/model',
        owned_by: 'custom-proxy',
        context_length: 128_000,
        max_completion_tokens: 8192,
      },
    ]
    const catalog = new Map(entries.map(entry => [
      entry.id,
      {
        id: entry.id,
        type: entry.owned_by,
        display_name: entry.id,
        context_length: entry.context_length,
        max_completion_tokens: entry.max_completion_tokens,
      },
    ]))

    const models = mapProxyModels(entries, [], catalog, {})
    const identities = Object.fromEntries(models.map(model => [
      model.id,
      {
        family: model.family,
        proxyOwner: model.proxyOwner,
      },
    ]))

    expect(identities).toEqual(Object.fromEntries(entries.map(entry => [
      entry.id,
      {
        family: entry.id === 'vendor/model'
          ? 'model'
          : entry.id,
        proxyOwner: entry.owned_by,
      },
    ])))
  })

  it('keeps reasoning aliases and shows their full ids when names conflict', () => {
    const levels = [
      { effort: 'low' },
      { effort: 'high' },
    ]
    const models = mapProxyModels(
      [
        {
          id: 'atlas-3-pro-high',
          owned_by: 'antigravity',
          context_length: 1_000_000,
          max_completion_tokens: 65_536,
        },
        {
          id: 'atlas-3-pro-low',
          owned_by: 'antigravity',
          context_length: 1_000_000,
          max_completion_tokens: 65_536,
        },
        {
          id: 'claude-opus-thinking',
          owned_by: 'antigravity',
          context_length: 200_000,
          max_completion_tokens: 64_000,
        },
      ],
      [
        {
          slug: 'atlas-3-pro-high',
          display_name: 'Atlas 3 Pro (High)',
          supported_reasoning_levels: levels,
        },
        {
          slug: 'atlas-3-pro-low',
          display_name: 'Atlas 3 Pro (Low)',
          supported_reasoning_levels: levels,
        },
        {
          slug: 'claude-opus-thinking',
          display_name: 'Claude Opus (Thinking)',
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'medium' },
            { effort: 'high' },
          ],
        },
      ],
      new Map(),
      {},
    )

    expect(models.map(model => model.name)).toEqual([
      'atlas-3-pro-high',
      'atlas-3-pro-low',
      'Claude Opus',
    ])
    expect(models.map(model => model.reasoningLevels)).toEqual([
      ['low', 'high'],
      ['low', 'high'],
      ['low', 'medium', 'high'],
    ])
    expect(models.filter(model => model.name.startsWith('atlas-3-pro')).map(model => model.proxyModelId)).toEqual([
      'atlas-3-pro-high',
      'atlas-3-pro-low',
    ])
  })

  it('keeps a suffixed alias alongside an unsuffixed sibling', () => {
    const levels = [
      { effort: 'low' },
      { effort: 'medium' },
      { effort: 'high' },
    ]
    const models = mapProxyModels(
      [
        {
          id: 'atlas-3-flash-agent',
          owned_by: 'antigravity',
          context_length: 1_000_000,
          max_completion_tokens: 65_536,
        },
        {
          id: 'atlas-3.5-flash-low',
          owned_by: 'antigravity',
          context_length: 1_000_000,
          max_completion_tokens: 65_536,
        },
      ],
      [
        { slug: 'atlas-3-flash-agent', display_name: 'Atlas 3.5 Flash', supported_reasoning_levels: levels },
        { slug: 'atlas-3.5-flash-low', display_name: 'Atlas 3.5 Flash (Low)', supported_reasoning_levels: levels },
      ],
      new Map(),
      {},
    )

    expect(models.map(model => model.name)).toEqual(['atlas-3-flash-agent', 'atlas-3.5-flash-low'])
    expect(models).toHaveLength(2)
    expect(models).toEqual(expect.arrayContaining([
      expect.objectContaining({ proxyModelId: 'atlas-3-flash-agent' }),
      expect.objectContaining({ proxyModelId: 'atlas-3.5-flash-low' }),
    ]))
  })

  it('logs display-name collisions and keeps every candidate', () => {
    const collisions: string[] = []
    const levels = [
      { effort: 'low' },
      { effort: 'high' },
    ]
    const models = mapProxyModels(
      [
        {
          id: 'model-a',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'model-b',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
      ],
      [
        { slug: 'model-a', display_name: 'Model (Low)', supported_reasoning_levels: levels },
        { slug: 'model-b', display_name: 'Model (High)', supported_reasoning_levels: levels },
      ],
      new Map(),
      {
        onCollision: message => collisions.push(message),
      },
    )

    expect(models.map(model => model.proxyModelId)).toEqual(['model-a', 'model-b'])
    expect(models.map(model => model.name)).toEqual(['model-a', 'model-b'])
    expect(collisions).toEqual([
      'Model display collision for Codex "Model": model-a, model-b; showing full IDs.',
    ])
  })

  it('keeps fixed reasoning names when no selector can be offered', () => {
    const [model] = mapProxyModels(
      [
        {
          id: 'fixed-high',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
      ],
      [
        {
          slug: 'fixed-high',
          display_name: 'Fixed Model (High)',
          supported_reasoning_levels: [
            { effort: 'high' },
          ],
        },
      ],
      new Map(),
      {},
    )

    expect(model?.name).toBe('Fixed Model (High)')
    expect(model?.reasoningEffort).toBeUndefined()
    expect(model?.configurationSchema).toEqual({
      properties: {
        contextSize: {
          type: 'number',
          enum: [128_000],
          enumItemLabels: ['136.2K'],
          default: 128_000,
          description: 'Context Size',
          group: 'tokens',
        },
      },
    })
  })

  it('keeps distinct aliases when their reasoning choices differ', () => {
    const models = mapProxyModels(
      [
        {
          id: 'model-high',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'model-low',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
      ],
      [
        {
          slug: 'model-high',
          display_name: 'Model (High)',
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'high' },
          ],
        },
        {
          slug: 'model-low',
          display_name: 'Model (Low)',
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'medium' },
            { effort: 'high' },
          ],
        },
      ],
      new Map(),
      {},
    )

    expect(models).toHaveLength(2)
    expect(new Set(models.map(model => model.proxyModelId))).toEqual(new Set(['model-high', 'model-low']))
    expect(new Set(models.map(model => model.name))).toEqual(new Set(['model-high', 'model-low']))
  })

  it('humanizes ids only when no display name is available', () => {
    const [model] = mapProxyModels(
      [
        {
          id: 'mystery-model_low',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
      ],
      [],
      new Map([
        [
          'mai',
          { id: 'mai', context_length: 128_000, max_completion_tokens: 8192 },
        ],
        [
          'mystery',
          { id: 'mystery', context_length: 128_000, max_completion_tokens: 8192 },
        ],
      ]),
      {},
    )

    expect(model?.name).toBe('Mystery Model Low')
  })

  it('keeps the provider prefix out of names while requests use the prefixed id', () => {
    const models = mapProxyModels(
      [
        {
          id: 'claude/claude-sonnet-4-6',
          owned_by: 'anthropic',
          context_length: 200_000,
          max_completion_tokens: 64_000,
        },
        {
          id: 'antigravity/claude-sonnet-4-6',
          owned_by: 'antigravity',
          context_length: 200_000,
          max_completion_tokens: 64_000,
        },
        {
          id: 'codex/mystery-model',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
      ],
      [
        { slug: 'claude/claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' },
      ],
      new Map(),
      {},
    )

    expect(models.map(model => [
      model.id,
      model.proxyModelId,
      model.name,
      model.detail,
    ])).toEqual([
      [
        'antigravity/claude-sonnet-4-6',
        'antigravity/claude-sonnet-4-6',
        'Claude Sonnet 4 6',
        'Antigravity',
      ],
      [
        'claude/claude-sonnet-4-6',
        'claude/claude-sonnet-4-6',
        'Claude Sonnet 4.6',
        'Claude Code',
      ],
      [
        'codex/mystery-model',
        'codex/mystery-model',
        'Mystery Model',
        'Codex',
      ],
    ])
  })

  it('shows the CLI app in model details and tooltips', () => {
    const models = mapProxyModels(
      [
        {
          id: 'gpt',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'atlas',
          owned_by: 'antigravity',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'sonnet',
          owned_by: 'anthropic',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'gemini',
          owned_by: 'google',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'kimi',
          owned_by: 'moonshot',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'mai',
          owned_by: 'microsoft',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'grok',
          owned_by: 'xai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
        {
          id: 'mystery',
          owned_by: 'acme-labs',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
      ],
      [],
      new Map([
        [
          'mai',
          { id: 'mai', context_length: 128_000, max_completion_tokens: 8192 },
        ],
        [
          'mystery',
          { id: 'mystery', context_length: 128_000, max_completion_tokens: 8192 },
        ],
      ]),
      {},
    )

    const detail = Object.fromEntries(models.map(model => [model.id, model.detail]))
    expect(detail).toMatchObject({
      gpt: 'Codex',
      atlas: 'Antigravity',
      sonnet: 'Claude Code',
      gemini: 'Google',
      kimi: 'Moonshot',
      mai: 'Microsoft',
      grok: 'Grok',
      mystery: 'Acme-labs',
    })
    expect(models.find(model => model.id === 'gpt')?.tooltip).toContain('Codex via CLIProxyAPI')
    expect(Object.fromEntries(models.map(model => [model.id, model.statusIcon?.id]))).toEqual({
      atlas: undefined,
      gemini: 'chat-model-provider-gemini',
      gpt: 'chat-model-provider-openai',
      grok: undefined,
      kimi: 'chat-model-provider-kimi',
      mai: 'chat-model-provider-microsoft',
      mystery: undefined,
      sonnet: 'chat-model-provider-claude',
    })
  })

  it('leads the tooltip with the model description and a compact spec line', () => {
    const [model] = mapProxyModels(
      [
        {
          id: 'claude-opus',
          owned_by: 'antigravity',
          context_length: 200_000,
          max_completion_tokens: 64_000,
        },
      ],
      [
        {
          slug: 'claude-opus',
          display_name: 'Claude Opus 4.6',
          description: 'Premium model combining maximum intelligence with practical performance',
          input_modalities: ['text', 'image'],
          supports_parallel_tool_calls: true,
        },
      ],
      new Map(),
      {},
    )

    expect(model?.tooltip).toBe(
      'Premium model combining maximum intelligence with practical performance.\n\n'
      + 'Antigravity via CLIProxyAPI\n\n'
      + '64K max output · Vision · Tools',
    )
    expect(model?.tooltip).not.toContain('Claude Opus 4.6')
    expect(model?.tooltip).not.toContain('200K')
  })

  it('omits the description line when it merely restates the model name', () => {
    const [model] = mapProxyModels(
      [
        {
          id: 'atlas-flash',
          owned_by: 'antigravity',
          context_length: 1_000_000,
          max_completion_tokens: 65_536,
        },
      ],
      [
        {
          slug: 'atlas-flash',
          display_name: 'Atlas 3.1 Flash Lite',
          description: 'Atlas 3.1 Flash Lite',
          input_modalities: ['text', 'image'],
          supports_parallel_tool_calls: true,
        },
      ],
      new Map(),
      {},
    )

    expect(model?.tooltip).toBe('Antigravity via CLIProxyAPI\n\n65.5K max output · Vision · Tools')
  })

  it('omits descriptions that restate the name with a reasoning suffix', () => {
    const [model] = mapProxyModels(
      [
        {
          id: 'claude-opus-4-6-thinking',
          owned_by: 'antigravity',
          context_length: 200_000,
          max_completion_tokens: 64_000,
        },
      ],
      [
        {
          slug: 'claude-opus-4-6-thinking',
          display_name: 'Claude Opus 4.6 (Thinking)',
          description: 'Claude Opus 4.6 (Thinking)',
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'medium' },
            { effort: 'high' },
          ],
          input_modalities: ['text', 'image'],
          supports_parallel_tool_calls: true,
        },
      ],
      new Map(),
      {},
    )

    expect(model?.name).toBe('Claude Opus 4.6')
    expect(model?.tooltip).toBe('Antigravity via CLIProxyAPI\n\n64K max output · Vision · Tools')
  })

  it('falls back to the spec lines when no description is available', () => {
    const [model] = mapProxyModels(
      [
        {
          id: 'mystery',
          owned_by: 'openai',
          context_length: 128_000,
          max_completion_tokens: 8192,
        },
      ],
      [],
      new Map(),
      {},
    )

    expect(model?.tooltip).toBe('Codex via CLIProxyAPI\n\n8.2K max output · Tools')
  })

  it('deduplicates IDs, applies safe numeric fallbacks, and filters catalog media models', () => {
    const models = mapProxyModels(
      [
        { id: '' },
        { id: 'tiny', context_length: 128_000 },
        { id: 'tiny', context_length: 128_000 },
        { id: 'picture' },
        { id: 'audio-only' },
      ],
      [
        { slug: 'tiny', context_window: -1, max_context_window: Number.NaN },
      ],
      new Map([
        [
          'tiny',
          {
            id: 'tiny',
            context_length: 128_000,
            max_completion_tokens: -5,
            outputTokenLimit: 8,
          },
        ],
        [
          'picture',
          { id: 'picture', type: 'openai-image' },
        ],
        [
          'audio-only',
          {
            id: 'audio-only',
            supportedOutputModalities: ['audio'],
          },
        ],
      ]),
      {},
    )

    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      id: 'tiny',
      maxInputTokens: 128_000,
      maxOutputTokens: 8,
    })
  })

  it('ignores invalid, equal, and smaller maximum context windows', () => {
    const models = mapProxyModels(
      ['invalid', 'equal', 'smaller'].map(id => ({
        id,
        owned_by: 'openai',
        context_length: 128_000,
        max_completion_tokens: 8,
      })),
      [
        { slug: 'invalid', max_context_window: Number.NaN },
        { slug: 'equal', max_context_window: 128_000 },
        { slug: 'smaller', max_context_window: 64_000 },
      ],
      new Map(),
      {},
    )

    expect(Object.fromEntries(models.map(model => [
      model.id,
      {
        maxInputTokens: model.maxInputTokens,
        contextSizes: model.configurationSchema?.properties.contextSize.enum,
      },
    ]))).toEqual({
      invalid: {
        maxInputTokens: 128_000,
        contextSizes: [128_000],
      },
      equal: {
        maxInputTokens: 128_000,
        contextSizes: [128_000],
      },
      smaller: {
        maxInputTokens: 128_000,
        contextSizes: [128_000],
      },
    })
  })

  it('prefers the proxy context window and drops models with none, reporting the skip', () => {
    const skipped: string[] = []
    const models = mapProxyModels(
      [
        {
          id: 'sized',
          owned_by: 'openai',
          context_length: 256_000,
          max_completion_tokens: 32_000,
        },
        { id: 'unsized', owned_by: 'openai' },
      ],
      [
        { slug: 'sized', context_window: 999 },
      ],
      new Map(),
      {
        onSkipped: id => skipped.push(id),
      },
    )

    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      id: 'sized',
      maxOutputTokens: 32_000,
      maxInputTokens: 256_000,
    })
    expect(skipped).toEqual(['unsized'])
  })

  it('drops models with no output token limit, reporting the skip', () => {
    const skipped: { id: string, reason: string }[] = []
    const models = mapProxyModels(
      [
        {
          id: 'sized',
          owned_by: 'openai',
          context_length: 256_000,
          max_completion_tokens: 32_000,
        },
        { id: 'no-output', owned_by: 'openai', context_length: 256_000 },
      ],
      [],
      new Map(),
      {
        onSkipped: (id, reason) => skipped.push({ id, reason }),
      },
    )

    expect(models.map(model => model.id)).toEqual(['sized'])
    expect(skipped).toEqual([
      {
        id: 'no-output',
        reason: 'model is not supported: context window and output tokens must be supplied manually',
      },
    ])
  })

  it('only uses Codex catalog visibility and API support to filter Codex models', () => {
    const skipped: { id: string, reason: string }[] = []
    const models = mapProxyModels(
      [
        {
          id: 'listed',
          owned_by: 'openai',
          context_length: 256_000,
          max_completion_tokens: 32_000,
        },
        {
          id: 'codex-auto-review',
          owned_by: 'openai',
          context_length: 256_000,
          max_completion_tokens: 32_000,
        },
        {
          id: 'spark',
          owned_by: 'openai',
          context_length: 256_000,
          max_completion_tokens: 32_000,
        },
        {
          id: 'claude-sonnet',
          owned_by: 'anthropic',
          context_length: 200_000,
          max_completion_tokens: 32_000,
        },
        {
          id: 'gemini-pro',
          owned_by: 'google',
          context_length: 200_000,
          max_completion_tokens: 32_000,
        },
      ],
      [
        { slug: 'listed', visibility: 'list', supported_in_api: true },
        { slug: 'codex-auto-review', visibility: 'hide', supported_in_api: true },
        { slug: 'spark', visibility: 'list', supported_in_api: false },
        { slug: 'claude-sonnet', visibility: 'list', supported_in_api: false },
        { slug: 'gemini-pro', visibility: 'hide', supported_in_api: true },
      ],
      new Map(),
      {
        onSkipped: (id, reason) => skipped.push({ id, reason }),
      },
    )

    expect(models.map(model => model.id)).toEqual(['claude-sonnet', 'gemini-pro', 'listed'])
    expect(skipped).toEqual([
      { id: 'codex-auto-review', reason: 'model is hidden upstream' },
      { id: 'spark', reason: 'model is hidden upstream' },
    ])
  })

  it('advertises the full context window as input regardless of the reported output cap', () => {
    const [haiku, over] = mapProxyModels(
      [
        {
          id: 'claude-haiku',
          owned_by: 'antigravity',
          context_length: 200_000,
          max_completion_tokens: 200_000,
        },
        {
          id: 'over-reported',
          owned_by: 'antigravity',
          context_length: 100_000,
          max_completion_tokens: 500_000,
        },
      ],
      [],
      new Map(),
      {},
    )

    expect(haiku).toMatchObject({ id: 'claude-haiku', maxInputTokens: 200_000 })
    expect(over).toMatchObject({ id: 'over-reported', maxInputTokens: 100_000 })
  })
})

describe('catalog model mapping', () => {
  it('matches catalog limits by stripped vendor prefix, colon variants, and dotted versions', () => {
    const catalog = new Map([
      [
        'gpt-5.5',
        {
          id: 'gpt-5.5',
          display_name: 'GPT-5.5',
          context_length: 400_000,
          max_completion_tokens: 128_000,
        },
      ],
      [
        'claude-opus-4-8',
        {
          id: 'claude-opus-4-8',
          display_name: 'Claude Opus 4.8',
          context_length: 200_000,
          max_completion_tokens: 64_000,
        },
      ],
    ])

    const models = mapProxyModels(
      [
        { id: 'openai/gpt-5.5:free', owned_by: 'openrouter.ai' },
        { id: 'anthropic/claude-opus-4.8', owned_by: 'openrouter.ai' },
        { id: 'anthropic/claude-opus-4.8:thinking', owned_by: 'openrouter.ai' },
      ],
      [],
      catalog,
      {},
    )

    expect(models.map(model => [
      model.id,
      model.family,
      model.proxyModelId,
      model.name,
      model.maxInputTokens,
    ])).toEqual([
      [
        'anthropic/claude-opus-4.8',
        'claude-opus-4-8',
        'anthropic/claude-opus-4.8',
        'anthropic/claude-opus-4.8',
        200_000,
      ],
      [
        'anthropic/claude-opus-4.8:thinking',
        'claude-opus-4-8',
        'anthropic/claude-opus-4.8:thinking',
        'anthropic/claude-opus-4.8:thinking',
        200_000,
      ],
      [
        'openai/gpt-5.5:free',
        'gpt-5.5',
        'openai/gpt-5.5:free',
        'GPT-5.5',
        400_000,
      ],
    ])
  })

  it('strips provider and routing prefixes from models.dev model families', () => {
    const [model] = mapProxyModels(
      [
        {
          id: 'openai/gpt-next:free',
          owned_by: 'openrouter.ai',
          context_length: 128_000,
          max_completion_tokens: 16_000,
        },
      ],
      [],
      new Map([
        [
          'openai/gpt-next:free',
          {
            id: 'openai/gpt-next:free',
            context_length: 128_000,
            max_completion_tokens: 16_000,
          },
        ],
      ]),
      {},
    )

    expect(model).toMatchObject({
      id: 'openai/gpt-next:free',
      proxyModelId: 'openai/gpt-next:free',
      family: 'gpt-next',
    })
  })

  it('canonicalizes prefixed Kimi and Grok OAuth model families', () => {
    const models = mapProxyModels(
      [
        { id: 'work/kimi-k2.5', owned_by: 'moonshot' },
        { id: 'team/grok-4.20-0309-reasoning', owned_by: 'xai' },
      ],
      [],
      new Map([
        [
          'kimi-k2.5',
          {
            id: 'kimi-k2.5',
            type: 'kimi',
            context_length: 262_144,
            max_completion_tokens: 32_768,
          },
        ],
        [
          'grok-4.20-0309-reasoning',
          {
            id: 'grok-4.20-0309-reasoning',
            type: 'xai',
            context_length: 2_000_000,
            max_completion_tokens: 65_536,
          },
        ],
      ]),
      {},
    )

    expect(models.map(model => [
      model.id,
      model.family,
      model.proxyModelId,
      model.proxyOwner,
    ])).toEqual([
      [
        'team/grok-4.20-0309-reasoning',
        'grok-4.20-0309-reasoning',
        'team/grok-4.20-0309-reasoning',
        'xai',
      ],
      [
        'work/kimi-k2.5',
        'kimi-k2.5',
        'work/kimi-k2.5',
        'moonshot',
      ],
    ])
  })

  it('matches New API-style catalog variants for limits and display names', () => {
    const models = mapProxyModels(
      [
        { id: 'gpt-5.5-openai-compact', owned_by: 'codegate.dev' },
        { id: 'claude-opus-4-8-thinking', owned_by: 'codegate.dev' },
        { id: 'claude-opus-4-8-high', owned_by: 'codegate.dev' },
        { id: 'gemini-3.5-flash-nothinking', owned_by: 'codegate.dev' },
      ],
      [
        { slug: 'gpt-5.5-openai-compact', display_name: 'gpt-5.5-openai-compact' },
      ],
      new Map([
        [
          'gpt-5.5',
          {
            id: 'gpt-5.5',
            display_name: 'GPT-5.5',
            context_length: 272_000,
            max_completion_tokens: 128_000,
          },
        ],
        [
          'claude-opus-4-8',
          {
            id: 'claude-opus-4-8',
            display_name: 'Claude Opus 4.8',
            context_length: 200_000,
            max_completion_tokens: 64_000,
          },
        ],
        [
          'gemini-3.5-flash',
          {
            id: 'gemini-3.5-flash',
            display_name: 'Gemini 3.5 Flash',
            context_length: 1_000_000,
            max_completion_tokens: 65_536,
          },
        ],
      ]),
      {},
    )

    expect(models.map(model => [
      model.id,
      model.family,
      model.name,
      model.maxInputTokens,
    ])).toEqual([
      [
        'claude-opus-4-8-high',
        'claude-opus-4-8',
        'claude-opus-4-8-high',
        200_000,
      ],
      [
        'claude-opus-4-8-thinking',
        'claude-opus-4-8',
        'claude-opus-4-8-thinking',
        200_000,
      ],
      [
        'gemini-3.5-flash-nothinking',
        'gemini-3.5-flash',
        'Gemini 3.5 Flash',
        1_000_000,
      ],
      [
        'gpt-5.5-openai-compact',
        'gpt-5.5',
        'GPT-5.5',
        272_000,
      ],
    ])
  })

  it('keeps provider-scoped aliases distinct with the same catalog display name', () => {
    const models = mapProxyModels(
      [
        { id: 'claude-opus-4-8', owned_by: 'anthropic' },
        { id: 'codegate.dev/claude-opus-4-8', owned_by: 'codegate.dev' },
      ],
      [],
      new Map([
        [
          'claude-opus-4-8',
          {
            id: 'claude-opus-4-8',
            display_name: 'Claude Opus 4.8',
            context_length: 1_000_000,
            max_completion_tokens: 128_000,
          },
        ],
      ]),
      {},
    )

    expect(models.map(model => [model.id, model.name, model.proxyOwner])).toEqual([
      ['claude-opus-4-8', 'Claude Opus 4.8', 'anthropic'],
      ['codegate.dev/claude-opus-4-8', 'Claude Opus 4.8', 'codegate.dev'],
    ])
  })

  it('derives reasoning levels and capability fallbacks from the catalog', () => {
    const models = mapProxyModels(
      [
        { id: 'vendor/model' },
      ],
      [],
      new Map([
        [
          'vendor/model',
          {
            id: 'vendor/model',
            type: 'vendor',
            display_name: 'Catalog Model',
            version: 'v1',
            inputTokenLimit: 1_000_000,
            outputTokenLimit: 50_000,
            supportedInputModalities: ['TEXT', 'IMAGE'],
            supported_parameters: [],
            thinking: {
              zero_allowed: true,
              dynamic_allowed: true,
              max: 10,
            },
          },
        ],
      ]),
      {},
    )

    const model = models[0]
    expect(models).toHaveLength(1)
    expect(model).toMatchObject({
      name: 'Catalog Model',
      family: 'model',
      version: 'v1',
      maxInputTokens: 1_000_000,
      maxOutputTokens: 50_000,
      reasoningLevels: [
        'none',
        'low',
        'medium',
        'high',
        'auto',
      ],
      reasoningEffort: 'high',
      detail: 'Vendor',
      capabilities: {
        imageInput: true,
        toolCalling: false,
      },
    })
  })
})
