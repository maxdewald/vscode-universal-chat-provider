import type { Static, TSchema } from '@sinclair/typebox'
import type { TypeCheck } from '@sinclair/typebox/compiler'
import { TypeCompiler } from '@sinclair/typebox/compiler'
import { Value } from '@sinclair/typebox/value'

let reportValidationError: ((message: string) => void) | undefined
const compiledSchemas = new WeakMap<TSchema, TypeCheck<TSchema>>()

export function setJsonValidationErrorReporter(reporter: (message: string) => void): void {
  reportValidationError = reporter
}

export function asValue<T extends TSchema>(schema: T, value: unknown): Static<T> | undefined {
  let compiled = compiledSchemas.get(schema)
  if (compiled === undefined)
    compiledSchemas.set(schema, compiled = TypeCompiler.Compile(schema))
  if (compiled.Check(value))
    return value

  const errors = [
    ...Value.Errors(schema, value),
  ].map(error => `${error.path || '/'} ${error.message}, got ${error.value === null
    ? 'null'
    : typeof error.value}`)
  reportValidationError?.(`TypeBox validation failed: ${errors.join('; ')}`)
  return undefined
}

export function asJsonValue<T extends TSchema>(schema: T, value: unknown): Static<T> | undefined {
  if (typeof value !== 'string')
    return undefined
  try {
    return asValue(schema, JSON.parse(value))
  }
  catch {
    return undefined
  }
}
