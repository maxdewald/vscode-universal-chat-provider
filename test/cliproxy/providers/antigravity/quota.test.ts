import type { QuotaReport } from '@src/cliproxy/quota/quota'
import { antigravityProvider } from '@src/cliproxy/providers/antigravity/quota'
import { describe, expect, it } from 'vitest'

function windowsFor(data: unknown): QuotaReport['windows'] {
  const report: QuotaReport = { provider: 'antigravity', windows: [] }
  antigravityProvider.apply(report, data)
  return report.windows
}

describe('antigravity quota', () => {
  it.each([
    undefined,
    'not json',
    {
      groups: [
        { displayName: 'Gemini' },
      ],
    },
  ])('shows no windows for %o', (data) => {
    expect(windowsFor(data)).toEqual([])
  })

  it('names unnamed per-model pools after their model ids and skips buckets without one', () => {
    expect(windowsFor({
      groups: [
        {
          buckets: [
            { remainingFraction: 0.1 },
            { window: 'gemini-3.8-flash-high', remainingFraction: 1.2 },
            { window: 'claude-opus-5-5-max', remainingFraction: -0.1 },
          ],
        },
      ],
    })).toEqual([
      { key: 'gemini-3.8-flash', label: 'gemini-3.8-flash-high', remainingPercent: 100 },
      { key: 'claude-opus-5-5', label: 'claude-opus-5-5-max', remainingPercent: 0 },
    ])
  })
})
