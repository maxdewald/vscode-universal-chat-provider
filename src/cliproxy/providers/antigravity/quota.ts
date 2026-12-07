import type { Static } from '@sinclair/typebox'
import type { QuotaProvider, QuotaWindow } from '@src/cliproxy/providers/types'
import { Type } from '@sinclair/typebox'
import { upstreamModelId } from '@src/chat/models/model'
import { clamp, minRemaining, parseReset } from '@src/cliproxy/providers/types'
import { asValue } from '@src/shared/json'

const BodySchema = Type.Object({
  groups: Type.Optional(Type.Array(Type.Object({
    displayName: Type.Optional(Type.String()),
    buckets: Type.Optional(Type.Array(Type.Object({
      window: Type.Optional(Type.String()),
      remainingFraction: Type.Number(),
      resetTime: Type.Optional(Type.String()),
      description: Type.Optional(Type.String()),
    }))),
  }))),
})

type Bucket = NonNullable<NonNullable<Static<typeof BodySchema>['groups']>[number]['buckets']>[number]

const FILLER_WORDS = new Set(['and', 'models', 'model'])
const TIME_WINDOW = /^(?:weekly|daily|monthly|\d+[mhdw])$/i
const EFFORT_NAME_SUFFIX = /\s*\([^)]*\)$/
const EFFORT_ID_SUFFIX = /-(?:minimal|low|medium|high|xhigh|max)$/

// Quota comes from `agy /usage`, which the plugin reports per account through the host.
export const antigravityProvider: QuotaProvider = {
  source: 'the cliproxy-antigravity plugin',
  load: async (client, authIndex, signal) => client.pluginQuota('cliproxy-antigravity', authIndex, signal),
  apply: (report, data) => {
    report.windows = parseWindows(data)
  },
  owners: ['google-antigravity-cli'],
  // A group such as "Claude and GPT models" gates the models whose id starts with one of its names.
  remaining: (report, proxyModelId) => {
    const id = upstreamModelId(proxyModelId).toLowerCase()
    return minRemaining(report.windows.filter(window => window.key?.split(',').some(family => id.startsWith(family)) === true))
  },
}

function parseWindows(data: unknown): QuotaWindow[] {
  return (asValue(BodySchema, data)?.groups ?? []).flatMap((group) => {
    const buckets = group.buckets ?? []
    if (!buckets.every(bucket => TIME_WINDOW.test(bucket.window ?? '')))
      return modelWindows(group.displayName ?? 'All Models', buckets)
    const name = group.displayName?.trim() ?? ''
    const families = name.toLowerCase().split(/\s+/).filter(word => word !== '' && !FILLER_WORDS.has(word))
    const title = name.replace(/\s+models?$/i, '')
    return buckets.map(bucket => window(families.join(','), `${title} ${bucket.window?.trim() ?? ''} Quota`, bucket))
  })
}

// agy may instead list one bucket per model and effort; efforts share a pool, so models with equal quota and reset share a row.
function modelWindows(groupName: string, buckets: Bucket[]): QuotaWindow[] {
  const models = buckets.filter(bucket => bucket.window !== undefined).map(bucket => ({
    bucket,
    id: bucket.window!.replace(EFFORT_ID_SUFFIX, ''),
    name: (bucket.description ?? bucket.window!).replace(EFFORT_NAME_SUFFIX, ''),
  }))
  const pools = [
    ...Map.groupBy(models, ({ bucket }) => `${Math.round(bucket.remainingFraction * 100)}|${parseReset(bucket.resetTime)}`).values(),
  ]
  return pools.map(pool => window(
    [
      ...new Set(pool.map(model => model.id)),
    ].join(','),
    pools.length === 1
      ? groupName
      : [
          ...new Set(pool.map(model => model.name)),
        ].join(', '),
    pool[0]!.bucket,
  ))
}

function window(key: string, label: string, bucket: Bucket): QuotaWindow {
  const resetsAt = parseReset(bucket.resetTime)
  return {
    key,
    label,
    remainingPercent: clamp(bucket.remainingFraction * 100, 0, 100),
    ...(resetsAt === undefined
      ? {}
      : { resetsAt }),
  }
}
