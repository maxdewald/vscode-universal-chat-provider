import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { builtinModules } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'tsdown'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const MODULES_RESOLVED_AT_RUNTIME = new Set([
  'vscode',
  // debug probes for it inside a try/catch and does without.
  'supports-color',
])

function vscodeStub(bundleSource: string): string {
  const referencedNames = new Set([
    ...bundleSource.matchAll(/\bvscode\.(\w+)/g),
  ].flatMap(([, captured]) => captured ?? []))
  return `
const stub = new Proxy(function () {}, {
  get: (_target, key) => key === Symbol.toPrimitive ? () => '' : stub,
  apply: () => stub,
  construct: () => stub,
})
module.exports = Object.fromEntries(${JSON.stringify([...referencedNames])}.map(name => [name, stub]))
`
}

let extensionDirectory: string
let bundlePath: string

beforeAll(async () => {
  extensionDirectory = await mkdtemp(join(tmpdir(), 'ucp-bundle-'))
  const outDir = join(extensionDirectory, 'dist')
  await build({
    config: fileURLToPath(new URL('../tsdown.config.ts', import.meta.url)),
    outDir,
    copy: [],
    logLevel: 'silent',
  })
  bundlePath = join(outDir, 'index.cjs')
  const vscodeStubDirectory = join(extensionDirectory, 'node_modules', 'vscode')
  await mkdir(vscodeStubDirectory, { recursive: true })
  await writeFile(join(vscodeStubDirectory, 'index.js'), vscodeStub(await readFile(bundlePath, 'utf8')))
}, 60_000)

afterAll(async () => {
  await rm(extensionDirectory, { recursive: true, force: true })
})

describe('packaged bundle', () => {
  it('requires nothing but Node built-ins and the modules VS Code provides', async () => {
    const source = await readFile(bundlePath, 'utf8')
    const required = new Set([
      ...source.matchAll(/\brequire\$?\d*\(\s*["']([^"']+)["']\s*\)/g),
    ].flatMap(([, captured]) => captured ?? []))
    const builtins = new Set(builtinModules)
    const unbundled = [...required].filter(id =>
      !id.startsWith('node:') && !builtins.has(id) && !MODULES_RESOLVED_AT_RUNTIME.has(id))

    expect(unbundled).toEqual([])
  })

  it('loads without node_modules, as the packaged extension does', async () => {
    const load = promisify(execFile)(process.execPath, ['-e', `require(${JSON.stringify(bundlePath)})`], {
      cwd: extensionDirectory,
    })

    await expect(load).resolves.toBeDefined()
  })
})
