import { Type } from '@sinclair/typebox'
import { asValue, setJsonValidationErrorReporter } from '@src/shared/json'
import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('json schema validation', () => {
  const report = vi.fn()

  beforeEach(() => {
    report.mockReset()
    setJsonValidationErrorReporter(report)
  })

  it('reports the failing path and type without the payload', () => {
    const schema = Type.Object({
      name: Type.String(),
      email: Type.String(),
    })

    expect(asValue(schema, { name: 42, email: 'me@example.com' })).toBeUndefined()
    expect(report).toHaveBeenCalledExactlyOnceWith('TypeBox validation failed: /name Expected string, got number')
  })

  it('does not report valid values', () => {
    const value = { name: 'Claude' }

    expect(asValue(Type.Object({
      name: Type.String(),
    }), value)).toBe(value)
    expect(report).not.toHaveBeenCalled()
  })
})
