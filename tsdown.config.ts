import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'

export default defineConfig({
  tsconfig: true,
  entry: [
    'src/index.ts',
  ],
  format: ['cjs'],
  shims: false,
  copy: {
    from: 'node_modules/@picovoice/pvrecorder-node/lib/{mac,linux,windows}/**/*.node',
    to: 'dist/native',
    flatten: false,
  },
  dts: false,
  alias: {
    // Its UMD main hides its own submodules behind a runtime require that the bundler cannot follow.
    'jsonc-parser': fileURLToPath(new URL('./node_modules/jsonc-parser/lib/esm/main.js', import.meta.url)),
  },
  deps: {
    neverBundle: ['vscode'],
    alwaysBundle: id => id !== 'vscode' && !id.startsWith('node:'),
    // Silences tsdown's "unintended bundling" hint; bundling is deliberate here.
    onlyBundle: false,
  },
  hooks(hooks) {
    hooks.hookOnce('build:prepare', () => {
      execSync('pnpm generate', { stdio: 'inherit' })
    })
  },
})
