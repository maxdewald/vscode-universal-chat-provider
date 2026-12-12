import type { OutputChannel } from 'vscode'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CacheMetricsTracker, createContextUsagePart, formatUsageLine, normalizeUsage } from '@src/chat/diagnostics/cache-metrics'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageModelDataPart } from 'vscode'
import { decodeJsonDataPart } from '../../support/chat'
import { useTempDirectories } from '../../support/temp'
import { createExtensionContext, resetVSCodeMock, statusBarItemByPriority, vscodeMock } from '../../support/vscode'

const makeTempDirectory = useTempDirectories()

beforeEach(() => {
  resetVSCodeMock()
})

describe('normalizeUsage', () => {
  it.each([
    [
      'Anthropic-native usage where input_tokens is the uncached remainder',
      {
        input_tokens: 300,
        cache_read_input_tokens: 700,
        cache_creation_input_tokens: 200,
        output_tokens: 50,
      },
      {
        shape: 'anthropic',
        inputTokens: 1200,
        cacheReadTokens: 700,
        cacheWriteTokens: 200,
        uncachedInputTokens: 300,
        outputTokens: 50,
        hitRate: 700 / 1200,
      },
    ],
    [
      'OpenAI Responses usage where input_tokens is the total',
      {
        input_tokens: 1000,
        input_tokens_details: { cached_tokens: 700, cache_write_tokens: 200 },
        output_tokens: 40,
      },
      {
        shape: 'openai',
        inputTokens: 1000,
        cacheReadTokens: 700,
        cacheWriteTokens: 200,
        uncachedInputTokens: 100,
        outputTokens: 40,
        hitRate: 0.7,
      },
    ],
    [
      'Chat Completions field names',
      {
        prompt_tokens: 500,
        prompt_tokens_details: { cached_tokens: 100 },
        completion_tokens: 20,
      },
      {
        shape: 'openai',
        inputTokens: 500,
        cacheReadTokens: 100,
        cacheWriteTokens: 0,
        uncachedInputTokens: 400,
        outputTokens: 20,
        hitRate: 0.2,
      },
    ],
    [
      'unknown shape with no cache fields',
      { output_tokens: 3 },
      {
        shape: 'unknown',
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        uncachedInputTokens: 0,
        outputTokens: 3,
        hitRate: undefined,
      },
    ],
  ] as const)('reads %s', (_name, usage, expected) => {
    expect(normalizeUsage(usage)).toEqual(expected)
  })

  it('tolerates a missing or non-object usage value', () => {
    expect(normalizeUsage(undefined).shape).toBe('unavailable')
    expect(normalizeUsage(undefined).outputTokens).toBe(0)
    expect(normalizeUsage('nonsense').shape).toBe('unavailable')
    expect(normalizeUsage({}).shape).toBe('unavailable')
  })
})

describe('createContextUsagePart', () => {
  it('returns nothing when usage is unavailable', () => {
    expect(createContextUsagePart(undefined)).toBeUndefined()
    expect(createContextUsagePart({})).toBeUndefined()
  })

  it('omits cache details when the provider does not report them', () => {
    const part = createContextUsagePart({ input_tokens: 100, output_tokens: 10 })

    expect(decodeJsonDataPart(part!)).toEqual({
      prompt_tokens: 100,
      completion_tokens: 10,
      total_tokens: 110,
    })
  })

  it.each([
    [
      'Anthropic',
      {
        input_tokens: 300,
        cache_read_input_tokens: 700,
        cache_creation_input_tokens: 0,
        output_tokens: 50,
      },
      {
        prompt_tokens: 1000,
        completion_tokens: 50,
        total_tokens: 1050,
        prompt_tokens_details: { cached_tokens: 700 },
      },
    ],
    [
      'OpenAI',
      {
        input_tokens: 1000,
        input_tokens_details: { cached_tokens: 800 },
        output_tokens: 40,
      },
      {
        prompt_tokens: 1000,
        completion_tokens: 40,
        total_tokens: 1040,
        prompt_tokens_details: { cached_tokens: 800 },
      },
    ],
  ])('normalizes %s usage', (_name, usage, expected) => {
    const part = createContextUsagePart(usage)

    expect(part).toBeInstanceOf(LanguageModelDataPart)
    expect(part?.mimeType).toBe('usage')
    expect(decodeJsonDataPart(part!)).toEqual(expected)
  })
})

describe('formatUsageLine', () => {
  it('rounds the hit rate for a recognized shape', () => {
    const summary = normalizeUsage({
      input_tokens: 300,
      cache_read_input_tokens: 700,
      cache_creation_input_tokens: 200,
      output_tokens: 50,
    })
    expect(formatUsageLine('claude', summary)).toBe(
      '[usage] claude: input=1200 cached=700 write=200 output=50 hit=58%',
    )
  })

  it('appends the raw object for an unrecognized shape so fields can be inspected', () => {
    const raw = { output_tokens: 3 }
    expect(formatUsageLine('model-a', normalizeUsage(raw), raw)).toBe(
      '[usage] model-a: input=0 cached=n/a write=0 output=3 hit=n/a raw={"output_tokens":3}',
    )
  })

  it('marks missing usage as unavailable', () => {
    expect(formatUsageLine('model-a', normalizeUsage(undefined))).toBe(
      '[usage] model-a: input=n/a cached=n/a write=n/a output=n/a hit=n/a (unavailable)',
    )
  })

  it('includes the reasoning effort sent to the proxy', () => {
    expect(formatUsageLine('model-a', normalizeUsage(undefined), undefined, 'xhigh')).toBe(
      '[usage] model-a: effort=xhigh input=n/a cached=n/a write=n/a output=n/a hit=n/a (unavailable)',
    )
  })
})

describe('cacheMetricsTracker', () => {
  let directory: string

  beforeEach(async () => {
    vscodeMock.settings.set('universalChatProvider.debugLevel', 'diagnostics')
    directory = await makeTempDirectory('ucp-cache-metrics-')
  })

  function tracker(): CacheMetricsTracker {
    return new CacheMetricsTracker(
      createExtensionContext({ globalStoragePath: directory }),
      vscodeMock.output as unknown as OutputChannel,
    )
  }

  function cacheStatusBar() {
    return statusBarItemByPriority(99)!
  }

  function record(metrics: CacheMetricsTracker, usage: unknown, context: Parameters<CacheMetricsTracker['start']>[0]): void {
    metrics.start(context)(usage)
  }

  interface Entry {
    model: string
    promptCacheKey?: string
    shape: string
    inputTokens: number
    cacheReadTokens: number
    hitRate: number | null
    crossTurn: {
      stablePrefixLen: number
      totalItems: number
      diverged: { index: number, before: string, after: string }[]
    } | null
  }

  async function entries(): Promise<Entry[]> {
    const lines = (await readFile(join(directory, 'debug.jsonl'), 'utf8')).trim().split('\n')
    return lines.map(line => JSON.parse(line) as Entry)
  }

  it('logs the summary but writes nothing and hides the status bar while disabled', async () => {
    vscodeMock.settings.set('universalChatProvider.debugLevel', 'off')
    const metrics = tracker()
    record(metrics, { output_tokens: 3 }, { model: 'model-a' })
    await metrics.flush()

    expect(vscodeMock.output.appendLine).toHaveBeenCalledWith(
      '[usage] model-a: input=0 cached=n/a write=0 output=3 hit=n/a raw={"output_tokens":3}',
    )
    expect(cacheStatusBar().show).not.toHaveBeenCalled()
    expect(cacheStatusBar().hide).toHaveBeenCalled()
    await expect(readFile(join(directory, 'debug.jsonl'), 'utf8')).rejects.toThrow()
  })

  it('records a JSONL line and a status-bar hit rate when enabled', async () => {
    const metrics = tracker()
    record(metrics, {
      input_tokens: 300,
      cache_read_input_tokens: 700,
      cache_creation_input_tokens: 0,
      output_tokens: 50,
    }, { model: 'claude-opus', promptCacheKey: 'session-1' })
    await metrics.flush()

    expect(cacheStatusBar().show).toHaveBeenCalled()
    expect(cacheStatusBar().text).toBe('$(database) 70% cached')

    const logged = await entries()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatchObject({
      model: 'claude-opus',
      promptCacheKey: 'session-1',
      shape: 'anthropic',
      inputTokens: 1000,
      cacheReadTokens: 700,
      hitRate: 0.7,
    })
  })

  it('averages the last three cache reports with equal weight', async () => {
    const metrics = tracker()
    const reports = [
      {
        input_tokens: 100,
        input_tokens_details: { cached_tokens: 0 },
      },
      {
        input_tokens: 1000,
        input_tokens_details: { cached_tokens: 600 },
      },
      {
        input_tokens: 200,
        input_tokens_details: { cached_tokens: 180 },
      },
      {
        input_tokens: 500,
        input_tokens_details: { cached_tokens: 150 },
      },
    ]
    const expectedRates = ['0%', '30%', '50%', '60%']

    for (const [index, usage] of reports.entries()) {
      record(metrics, usage, { model: 'model-a' })
      expect(cacheStatusBar().text).toBe(`$(database) ${expectedRates[index]} cached`)
      const count = Math.min(index + 1, 3)
      expect(cacheStatusBar().tooltip).toContain(`last ${count} report${count === 1
        ? ''
        : 's'}`)
    }
    await metrics.flush()

    expect((await entries()).map(entry => entry.hitRate)).toEqual([0, 0.6, 0.9, 0.3])
  })

  it('does not let missing or zero-input cache reports displace valid rates', async () => {
    const metrics = tracker()
    record(metrics, {
      input_tokens: 100,
      input_tokens_details: { cached_tokens: 80 },
    }, { model: 'model-a' })
    record(metrics, undefined, { model: 'model-a' })
    record(metrics, { input_tokens: 100 }, { model: 'model-a' })
    record(metrics, {
      input_tokens: 0,
      input_tokens_details: { cached_tokens: 0 },
    }, { model: 'model-a' })
    await metrics.flush()

    expect(cacheStatusBar().text).toBe('$(database) 80% cached')
    expect(cacheStatusBar().tooltip).toContain('last 1 report')
  })

  it('excludes usage without cache details from the average hit rate', async () => {
    const metrics = tracker()
    record(metrics, {
      input_tokens: 300,
      cache_read_input_tokens: 700,
      cache_creation_input_tokens: 0,
    }, { model: 'claude-opus' })
    record(metrics, { input_tokens: 900, output_tokens: 50 }, { model: 'unknown-provider' })
    await metrics.flush()

    expect(cacheStatusBar().text).toBe('$(database) 70% cached')
  })

  it('shows an unavailable average hit rate until cache details are received', async () => {
    const metrics = tracker()
    record(metrics, { input_tokens: 900, output_tokens: 50 }, { model: 'unknown-provider' })
    await metrics.flush()

    expect(cacheStatusBar().text).toBe('$(database) n/a cached')
  })

  it('logs unavailable requests without changing the average', async () => {
    const metrics = tracker()
    record(metrics, undefined, { model: 'codex' })
    record(metrics, {
      input_tokens: 300,
      cache_read_input_tokens: 700,
      cache_creation_input_tokens: 0,
      output_tokens: 50,
    }, { model: 'claude' })
    await metrics.flush()

    expect(cacheStatusBar().text).toBe('$(database) 70% cached')
    expect((await entries()).map(entry => entry.hitRate)).toEqual([null, 0.7])
  })

  it('reports the stable prefix and the divergent tail across turns', async () => {
    const metrics = tracker()
    const system = { role: 'system', content: 'you are a helper' }
    record(metrics, {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }, {
      model: 'm',
      promptCacheKey: 'session-1',
      inputItems: [
        system,
        { role: 'user', content: 'first' },
      ],
    })
    record(metrics, {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }, {
      model: 'm',
      promptCacheKey: 'session-1',
      inputItems: [
        system,
        { role: 'user', content: 'second' },
      ],
    })
    await metrics.flush()

    const logged = await entries()
    const first = logged[0]!
    const second = logged[1]!
    expect(second.crossTurn!.stablePrefixLen).toBe(1)
    expect(second.crossTurn!.diverged[0]!.index).toBe(1)
    expect(second.crossTurn!.diverged[0]!.before).toContain('first')
    expect(second.crossTurn!.diverged[0]!.after).toContain('second')
    expect(first.crossTurn).toBeNull() // first turn has no predecessor
  })

  it('windows a divergence on the change, not the start, so a long shared head does not hide it', async () => {
    const metrics = tracker()
    const head = 'x'.repeat(20_000)
    record(metrics, {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }, {
      model: 'm',
      promptCacheKey: 'session-1',
      inputItems: [
        { role: 'user', content: `${head}BEFORE_MARKER` },
      ],
    })
    record(metrics, {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }, {
      model: 'm',
      promptCacheKey: 'session-1',
      inputItems: [
        { role: 'user', content: `${head}AFTER_MARKER` },
      ],
    })
    await metrics.flush()

    const logged = await entries()
    const { before, after } = logged[1]!.crossTurn!.diverged[0]!
    expect(before).toContain('BEFORE_MARKER')
    expect(after).toContain('AFTER_MARKER')
    expect(before).toMatch(/^…\(\+\d+\)/)
    expect(before.length).toBeLessThan(head.length)
  })

  it('isolates prefix comparisons by prompt cache key', async () => {
    const metrics = tracker()
    const usage = {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }
    const systemA = { role: 'system', content: 'session a' }
    const systemB = { role: 'system', content: 'session b' }

    record(metrics, usage, {
      model: 'm',
      promptCacheKey: 'a',
      inputItems: [systemA],
    })
    record(metrics, usage, {
      model: 'm',
      promptCacheKey: 'b',
      inputItems: [systemB],
    })
    record(metrics, usage, {
      model: 'm',
      promptCacheKey: 'a',
      inputItems: [
        systemA,
        { role: 'user', content: 'next' },
      ],
    })
    await metrics.flush()

    const logged = await entries()
    expect(logged[0]!.crossTurn).toBeNull()
    expect(logged[1]!.crossTurn).toBeNull()
    expect(logged[2]!.crossTurn).toMatchObject({ stablePrefixLen: 1, totalItems: 2 })
  })

  it('forgets the least recently used prompt cache key beyond 32 conversations', async () => {
    const metrics = tracker()
    const usage = {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }
    const system = { role: 'system', content: 'stable' }
    const turn = (promptCacheKey: string): void => record(metrics, usage, {
      model: 'm',
      promptCacheKey,
      inputItems: [system],
    })

    turn('oldest')
    turn('recent')
    for (let index = 1; index <= 30; index++)
      turn(`key-${index}`)
    turn('recent')
    turn('key-31')
    turn('oldest')
    await metrics.flush()

    expect((await entries()).slice(-3).map(entry => entry.crossTurn?.stablePrefixLen ?? null)).toEqual([1, null, null])
  })

  it('tracks interleaved threads that share a prompt cache key separately', async () => {
    const metrics = tracker()
    const usage = {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }
    const parent = { role: 'system', content: 'parent' }
    const parentResult = {
      toJSON: vi.fn(() => 'large tool result'),
    }
    const subagent = { role: 'system', content: 'subagent' }

    record(metrics, usage, {
      model: 'm',
      promptCacheKey: 'a',
      inputItems: [parent],
    })
    record(metrics, usage, {
      model: 'm',
      promptCacheKey: 'a',
      inputItems: [subagent],
    })
    record(metrics, usage, {
      model: 'm',
      promptCacheKey: 'a',
      inputItems: [parent, parentResult],
    })
    record(metrics, usage, {
      model: 'm',
      promptCacheKey: 'a',
      inputItems: [
        subagent,
        { role: 'user', content: 's' },
      ],
    })
    await metrics.flush()

    const logged = await entries()
    expect(logged[1]!.crossTurn).toMatchObject({ stablePrefixLen: 0 })
    expect(logged[2]!.crossTurn).toMatchObject({ stablePrefixLen: 1, totalItems: 2, diverged: [] })
    expect(logged[3]!.crossTurn).toMatchObject({ stablePrefixLen: 1, totalItems: 2, diverged: [] })
    expect(parentResult.toJSON).not.toHaveBeenCalled()
  })

  it('keeps every thread when one continues at the per-key thread cap', async () => {
    const metrics = tracker()
    const usage = {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }
    const roots = Array.from({ length: 8 }, (_, index) => ({ role: 'system', content: `thread ${index}` }))

    for (const root of roots) {
      record(metrics, usage, {
        model: 'm',
        promptCacheKey: 'a',
        inputItems: [root],
      })
    }
    record(metrics, usage, {
      model: 'm',
      promptCacheKey: 'a',
      inputItems: [
        roots[7]!,
        { role: 'user', content: 'x' },
      ],
    })
    record(metrics, usage, {
      model: 'm',
      promptCacheKey: 'a',
      inputItems: [
        roots[0]!,
        { role: 'user', content: 'y' },
      ],
    })
    await metrics.flush()

    expect((await entries()).at(-1)!.crossTurn).toMatchObject({ stablePrefixLen: 1 })
  })

  it('keeps invocation order when same-key requests complete in reverse order', async () => {
    const metrics = tracker()
    const usage = {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }
    const system = { role: 'system', content: 'stable' }
    const first = metrics.start({
      model: 'm',
      promptCacheKey: 'session-1',
      inputItems: [system],
    })
    const second = metrics.start({
      model: 'm',
      promptCacheKey: 'session-1',
      inputItems: [
        system,
        { role: 'user', content: 'next' },
      ],
    })

    second(usage)
    first(usage)
    await metrics.flush()

    const logged = await entries()
    expect(logged[0]!.crossTurn).toMatchObject({ stablePrefixLen: 1, totalItems: 2 })
    expect(logged[1]!.crossTurn).toBeNull()
  })

  it('does not compare requests without a prompt cache key', async () => {
    const metrics = tracker()
    const usage = {
      input_tokens: 1,
      prompt_tokens_details: { cached_tokens: 0 },
    }

    record(metrics, usage, {
      model: 'm',
      inputItems: [
        { role: 'system', content: 'first' },
      ],
    })
    record(metrics, usage, {
      model: 'm',
      inputItems: [
        { role: 'system', content: 'second' },
      ],
    })
    await metrics.flush()

    const logged = await entries()
    expect(logged.map(entry => entry.crossTurn)).toEqual([null, null])
  })
})
