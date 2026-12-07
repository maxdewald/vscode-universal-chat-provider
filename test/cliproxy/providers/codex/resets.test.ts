import { claimCodexReset, listCodexResets } from '@src/cliproxy/providers/codex/resets'
import { describe, expect, it } from 'vitest'
import { createManagementClientFake, queuedApiCallResponses } from '../../support/management'

describe('codex reset credits', () => {
  it.each([
    null,
    { used_percent: 100, limit_window_seconds: 604_800 },
  ])('lists the soonest available reset for each Codex account (secondary window %o)', async (secondaryWindow) => {
    const { client, callAs } = createManagementClientFake([
      {
        provider: 'codex',
        auth_index: 'codex-1',
        email: 'one@example.com',
        id_token: { chatgpt_account_id: 'acct-1' },
      },
      { type: 'claude', auth_index: 'claude-1' },
    ], queuedApiCallResponses([
      {
        statusCode: 200,
        body: JSON.stringify({
          available_count: 3,
          credits: [
            { id: 'never', status: 'available', expires_at: null },
            { id: 'later', status: 'available', expires_at: '2026-08-01T00:00:00Z' },
            { id: 'used', status: 'redeemed', expires_at: '2026-07-01T00:00:00Z' },
            { id: 'next', status: 'available', expires_at: '2026-07-20T00:00:00Z' },
          ],
        }),
      },
      {
        statusCode: 200,
        body: JSON.stringify({
          rate_limit: {
            primary_window: { used_percent: 75, limit_window_seconds: 18_000 },
            secondary_window: secondaryWindow,
          },
        }),
      },
    ]))

    await expect(listCodexResets(client)).resolves.toEqual([
      {
        account: { authIndex: 'codex-1', label: 'one@example.com', accountId: 'acct-1' },
        credit: {
          id: 'next',
          expiresAt: Date.parse('2026-07-20T00:00:00Z'),
        },
        availableCount: 3,
        hasRemainingUsage: true,
      },
    ])
    expect(callAs).toHaveBeenCalledTimes(2)
    expect(callAs.mock.calls[0]!.slice(0, 2)).toEqual([
      'codex-1',
      {
        url: 'https://chatgpt.com/backend-api/wham/rate-limit-reset-credits',
        header: {
          'Authorization': 'Bearer $TOKEN$',
          'Accept': 'application/json',
          'ChatGPT-Account-Id': 'acct-1',
          'OpenAI-Beta': 'codex-1',
          'originator': 'Codex Desktop',
        },
      },
    ])
    expect(callAs.mock.calls[1]!.slice(0, 2)).toMatchObject([
      'codex-1',
      {
        url: 'https://chatgpt.com/backend-api/wham/usage',
      },
    ])
  })

  it('omits accounts without an explicit available credit', async () => {
    const { client } = createManagementClientFake([
      { provider: 'codex', auth_index: 'codex-1', name: 'codex.json' },
      { provider: 'codex', name: 'missing-index.json' },
    ], queuedApiCallResponses([
      { statusCode: 200, body: '{"available_count":2,"credits":[]}' },
    ]))

    await expect(listCodexResets(client)).resolves.toEqual([])
  })

  it.each([
    [
      'malformed',
      { statusCode: 200, body: 'nope' },
    ],
    [
      'without credits',
      { statusCode: 200, body: '{}' },
    ],
    [
      'a failed request',
      { statusCode: 503, body: '' },
    ],
  ])('omits an account whose reset credits reply is %s', async (_name, reply) => {
    const { client } = createManagementClientFake(
      [
        { provider: 'codex', auth_index: 'codex-1' },
      ],
      queuedApiCallResponses([reply]),
    )

    await expect(listCodexResets(client)).resolves.toEqual([])
  })

  it.each([
    [
      'unknown usage',
      {
        statusCode: 200,
        body: JSON.stringify({
          rate_limit: {
            primary_window: { used_percent: null },
          },
        }),
      },
    ],
    [
      'a failed usage request',
      { statusCode: 503, body: '' },
    ],
  ])('counts usable credits and assumes no remaining usage for %s', async (_name, usage) => {
    const { client } = createManagementClientFake(
      [
        { provider: 'codex', auth_index: 'codex-1', account_id: 'acct-1' },
      ],
      queuedApiCallResponses([
        {
          statusCode: 200,
          body: JSON.stringify({
            credits: [
              { status: 'available' },
              { id: ' ' },
              { id: 'credit-1', expires_at: 'soon' },
              { id: 'credit-2' },
            ],
          }),
        },
        usage,
      ]),
    )

    await expect(listCodexResets(client)).resolves.toEqual([
      {
        account: { authIndex: 'codex-1', label: 'Codex account', accountId: 'acct-1' },
        credit: { id: 'credit-1' },
        availableCount: 2,
      },
    ])
  })

  it.each([
    ['reset', 'success'],
    ['already_redeemed', 'success'],
    ['nothing_to_reset', 'nothingToReset'],
    ['no_credit', 'noCredit'],
    ['unknown', 'failed'],
  ] as const)('maps the %s consume response to %s', async (code, outcome) => {
    const { client, callAs } = createManagementClientFake([], queuedApiCallResponses([
      {
        statusCode: 200,
        body: JSON.stringify({ code }),
      },
    ]))
    const option = {
      account: { authIndex: 'codex-1', label: 'one@example.com', accountId: 'acct-1' },
      credit: { id: 'credit-1' },
      availableCount: 1,
    }

    await expect(claimCodexReset(client, option, 'redeem-1')).resolves.toBe(outcome)
    expect(callAs).toHaveBeenCalledTimes(1)
    expect(callAs.mock.calls[0]!.slice(0, 2)).toEqual([
      'codex-1',
      {
        method: 'POST',
        url: 'https://chatgpt.com/backend-api/wham/rate-limit-reset-credits/consume',
        header: {
          'Authorization': 'Bearer $TOKEN$',
          'Accept': 'application/json',
          'OpenAI-Beta': 'codex-1',
          'originator': 'Codex Desktop',
          'Content-Type': 'application/json',
          'ChatGPT-Account-Id': 'acct-1',
        },
        data: JSON.stringify({ redeem_request_id: 'redeem-1', credit_id: 'credit-1' }),
      },
    ])
  })

  it('fails closed for transport, HTTP, and malformed responses', async () => {
    const option = {
      account: { authIndex: 'codex-1', label: 'one@example.com' },
      credit: { id: 'credit-1' },
      availableCount: 1,
    }
    await expect(claimCodexReset(createManagementClientFake([], queuedApiCallResponses([
      { statusCode: 503, body: '' },
    ])).client, option, 'redeem-1')).resolves.toBe('failed')
    await expect(claimCodexReset(createManagementClientFake([], queuedApiCallResponses([
      { statusCode: 200, body: 'nope' },
    ])).client, option, 'redeem-1')).resolves.toBe('failed')
  })
})
