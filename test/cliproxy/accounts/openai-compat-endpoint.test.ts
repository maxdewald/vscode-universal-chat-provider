import { buildOpenAICompatibilityProvider, promptOpenAICompatibilityEndpoint, withSessionHeaderDefaults } from '@src/cliproxy/accounts/openai-compat-endpoint'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetVSCodeMock, window } from '../../support/vscode'

describe('openai-compatible endpoint prompt', () => {
  beforeEach(() => {
    resetVSCodeMock()
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({})))
  })

  it('validates each answer before accepting it', async () => {
    window.showInputBox
      .mockResolvedValueOnce('https://example.com/v1')
      .mockResolvedValueOnce('sk')
      .mockResolvedValueOnce('a,\nb, a')

    expect(await promptOpenAICompatibilityEndpoint()).toEqual({
      baseUrl: 'https://example.com/v1',
      apiKey: 'sk',
      modelIds: ['a', 'b'],
    })

    const [baseUrl, apiKey, models] = window.showInputBox.mock.calls.map(([options]) => options!.validateInput!)
    for (const invalid of [' ', 'ftp://example.com', 'example.com'])
      expect(baseUrl!(invalid)).toBe('Enter an http(s) base URL.')
    expect(baseUrl!(' https://example.com/v1 ')).toBeUndefined()
    expect(apiKey!(' ')).toBe('API key is required.')
    expect(apiKey!('sk')).toBeUndefined()
    expect(models!(' , ')).toBe('Enter at least one model ID.')
    expect(models!('a')).toBeUndefined()
  })

  it.each([
    ['the base URL', []],
    [
      'the API key',
      ['https://example.com/v1'],
    ],
    [
      'the model list',
      ['https://example.com/v1', 'sk'],
    ],
  ])('stops when the user dismisses %s', async (_step, answers) => {
    for (const answer of answers)
      window.showInputBox.mockResolvedValueOnce(answer)

    expect(await promptOpenAICompatibilityEndpoint()).toBeUndefined()
    expect(window.showInputBox).toHaveBeenCalledTimes(answers.length + 1)
  })

  it('stops when the model list has no ids', async () => {
    window.showInputBox
      .mockResolvedValueOnce('https://example.com/v1')
      .mockResolvedValueOnce('sk')
      .mockResolvedValueOnce(' , ')

    expect(await promptOpenAICompatibilityEndpoint()).toBeUndefined()
  })
})

describe('openai-compatible endpoint provider', () => {
  it.each([
    ['https://opencode.ai/zen/v1', 'x-opencode-session'],
    ['https://OPENCODE.AI/zen/go/v1/', 'x-opencode-session'],
    ['https://openrouter.ai/api/v1', 'x-session-id'],
  ])('adds a dynamic session header for %s', (baseUrl, header) => {
    const provider = buildOpenAICompatibilityProvider({
      baseUrl,
      apiKey: 'test',
      modelIds: ['model'],
    }, [])
    expect(provider.headers).toEqual({ [header]: '$CPA-SESSION-ID' })
    expect(withSessionHeaderDefaults(provider)).toBe(provider)
  })

  it.each([
    'https://example.com/v1',
    'https://opencode.ai.example.com/v1',
    'https://sub.openrouter.ai/v1',
    'https://example.com/openrouter.ai',
    'not a URL',
    'ftp://opencode.ai/v1',
  ])('leaves unrelated or invalid endpoints unchanged: %s', (baseUrl) => {
    const provider = { 'name': 'opencode.ai', 'base-url': baseUrl }
    expect(withSessionHeaderDefaults(provider)).toBe(provider)
  })

  it.each([
    ['opencode.ai', 'X-OpenCode-Session'],
    ['openrouter.ai', 'X-Session-ID'],
  ])('preserves explicit header overrides for %s', (hostname, header) => {
    for (const value of ['custom-session', '', '$X-Session-ID']) {
      const provider = {
        'name': 'custom',
        'base-url': `https://${hostname}/v1`,
        'headers': { [header]: value },
      }
      expect(withSessionHeaderDefaults(provider)).toBe(provider)
    }
  })

  it('preserves unrelated headers without mutating stored providers', () => {
    const provider = {
      'name': 'custom',
      'base-url': 'https://openrouter.ai/api/v1',
      'headers': { 'X-Custom': 'value' },
    }
    expect(withSessionHeaderDefaults(provider).headers).toEqual({
      'X-Custom': 'value',
      'x-session-id': '$CPA-SESSION-ID',
    })
    expect(provider.headers).toEqual({ 'X-Custom': 'value' })
  })

  it('builds a provider with a case-insensitive unique hostname', () => {
    const provider = buildOpenAICompatibilityProvider({
      baseUrl: 'https://www.CodeGate.dev/v1',
      apiKey: 'sk-test',
      modelIds: ['gpt-5.5', 'custom-model'],
    }, [
      { 'name': 'codegate.dev', 'base-url': 'https://codegate.dev/v1' },
      { 'name': 'CODEGATE.DEV-2', 'base-url': 'https://codegate.dev/v1' },
    ])

    expect(provider).toEqual({
      'name': 'codegate.dev-3',
      'base-url': 'https://www.CodeGate.dev/v1',
      'keys': [
        { 'api-key': 'sk-test' },
      ],
      'models': [
        { name: 'gpt-5.5', alias: 'codegate.dev-3/gpt-5.5' },
        { name: 'custom-model', alias: 'codegate.dev-3/custom-model' },
      ],
    })
  })
})
