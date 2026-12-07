/* eslint-disable no-console */

import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { access, cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import process from 'node:process'

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..')
const TEMP_DIR = join(ROOT, 'temp', 'showcase')
const PROFILE_DIR = join(ROOT, '.cache', 'showcase-profile')
const EXTENSIONS_DIR = join(ROOT, '.cache', 'showcase-extensions')
const OUTPUT = join(ROOT, 'media', 'showcase.avif')
const COMPOSER = join(ROOT, 'media', 'compose-showcase.py')
const VIEWPORT = { width: 1280, height: 800, scale: 2 }
const COMPOSE_SIZE = { width: 1600, height: 1000 }
const OUTPUT_SIZE = { width: 1440, height: 900 }
const FPS = 30
const CURSOR_SETTLE_MS = 300
const ACTION_HOLD_MS = 450
const QUICK_HOLD_MS = 180
const TYPING_DELAY_MS = 38
const CHAT_WIDTH = 460
const CHAT_MODEL = { search: 'opus 5.5', name: 'Claude Opus 5.5' }
const UTILITY_MODEL = { search: 'gpt 6.0 luna', label: 'GPT 6.0 Luna (Fast Mode),', name: 'GPT 6.0 Luna (Fast Mode)' }
const SPOKEN_PROMPT = 'Summarize this workspace in one sentence'
const SCENES = 6
const COMMAND_TIMEOUT_MS = 5 * 60_000
const LONG_COMMAND_TIMEOUT_MS = 20 * 60_000
const DICTATION_VOICE = 'Samantha'
const FAKE_RECORDER = join(ROOT, 'media', 'showcase-recorder.c')
const EXTENSION_ID = 'maxdewald.universal-chat-provider'
const CODE_EXECUTABLE = '/Applications/Visual Studio Code.app/Contents/MacOS/Code'
const VSCODE_USER_DIR = join(homedir(), 'Library', 'Application Support')

const args = new Set(process.argv.slice(2))
const setup = args.has('--setup')
const keepTemp = args.has('--keep-temp')

if (args.has('--help')) {
  console.log(`Usage: node media/generate-showcase.mjs [--setup] [--keep-temp]

Records media/showcase.avif from an isolated VS Code profile that reuses your signed-in accounts.
Needs macOS with VS Code, uv, ffmpeg (with libsvtav1), sqlite3, and clang.

  --setup      Open the isolated profile once to sign in to GitHub (Copilot needs it for commit messages)
  --keep-temp  Keep temp/showcase (frames, diagnostics) after the run

Set UCP_SHOWCASE_STORAGE to use extension storage other than your default VS Code profile.
`)
  process.exit(0)
}

async function main() {
  for (const command of [
    'pnpm',
    'code',
    'git',
    'ffmpeg',
    'uv',
    'sqlite3',
    'say',
    'clang',
  ]) {
    if (spawnSync('which', [command], { stdio: 'ignore' }).status !== 0)
      throw new Error(`Required command not found: ${command}`)
  }
  const storage = await findStorage()
  const accounts = (await readdir(join(storage, 'auth'))).filter(name => name.endsWith('.json'))
  if (accounts.length === 0)
    throw new Error(`No signed-in accounts found in ${join(storage, 'auth')}`)
  const environment = { storage, binary: await findNewestBinary(join(storage, 'bin')), dictationEngine: await userDictationEngine() }
  console.log(`Recording ${OUTPUT} with ${accounts.length} accounts from ${storage}`)
  await runShowcase(environment)
}

async function runShowcase(environment) {
  await rm(TEMP_DIR, { recursive: true, force: true })
  const userDataDir = PROFILE_DIR
  const extensionsDir = EXTENSIONS_DIR
  const diagnosticsDir = join(TEMP_DIR, 'diagnostics')
  const demoDir = join(TEMP_DIR, 'workspace')
  await Promise.all([
    mkdir(join(userDataDir, 'User'), { recursive: true }),
    mkdir(extensionsDir, { recursive: true }),
    mkdir(diagnosticsDir, { recursive: true }),
    mkdir(demoDir, { recursive: true }),
  ])
  await prepareDemoRepository(demoDir)
  await seedManagedStorage(environment, userDataDir)
  await resetChatState(userDataDir)
  await writeFile(join(userDataDir, 'User', 'settings.json'), JSON.stringify(showcaseSettings(environment), null, 2))

  const vsix = await packageExtension()
  installExtension(vsix, userDataDir, extensionsDir)
  await installFakeRecorder(extensionsDir)
  const dictationAudio = await synthesizePrompt()

  const port = await availablePort()
  const copilotHome = join(TEMP_DIR, 'copilot-home')
  await mkdir(copilotHome, { recursive: true })
  const code = spawn(CODE_EXECUTABLE, [
    demoDir,
    '--new-window',
    '--sync=off',
    '--skip-add-to-recently-opened',
    '--locale=en-US',
    `--user-data-dir=${userDataDir}`,
    `--extensions-dir=${extensionsDir}`,
    `--remote-debugging-port=${port}`,
    '--start-maximized',
    '--disable-workspace-trust',
  ], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, COPILOT_HOME: copilotHome, UCP_SHOWCASE_DICTATION_AUDIO: dictationAudio },
  })
  const stderr = []
  code.stderr.on('data', chunk => stderr.push(chunk))

  if (setup) {
    console.log('Isolated showcase profile opened with Settings Sync disabled. Sign in to GitHub Copilot, then close the window.')
    await new Promise(resolveExit => code.once('exit', resolveExit))
    return
  }

  let cdp
  try {
    const target = await waitForWorkbench(port)
    cdp = new CdpClient(target.webSocketDebuggerUrl)
    await cdp.connect()
    await waitFor(async () => Boolean(await cdp.evaluate('document.querySelector(".monaco-workbench")')), 20_000, 'VS Code workbench')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: VIEWPORT.scale,
      mobile: false,
    })
    await waitFor(() => cdp.evaluate(`window.innerWidth === ${VIEWPORT.width}`), 5000, 'emulated viewport')
    await waitFor(() => cdp.isVisible('.model-picker-section'), 20_000, 'chat model picker')
    await prepareWorkbench(cdp)
    await cdp.installCursor()
    await prepareChat(cdp)
    const framesDir = join(TEMP_DIR, 'frames')
    const stopRecording = await cdp.startRecording(framesDir)
    await recordScenes(cdp)
    await composeShowcase(framesDir, await stopRecording(), cdp.timeline)
    console.log(`Showcase recorded: ${OUTPUT}`)
  }
  catch (error) {
    if (cdp !== undefined) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }).catch(() => ({}))
      if (data)
        await writeFile(join(diagnosticsDir, 'failure.png'), Buffer.from(data, 'base64'))
      const html = await cdp.evaluate('document.documentElement.outerHTML').catch(() => '')
      if (html)
        await writeFile(join(diagnosticsDir, 'failure.html'), html)
    }
    if (stderr.length > 0)
      await writeFile(join(diagnosticsDir, 'vscode-stderr.log'), Buffer.concat(stderr).toString())
    throw error
  }
  finally {
    cdp?.close()
    code.kill('SIGTERM')
    await waitForExit(code, 5000)
    await returnRefreshedTokens(environment, userDataDir)
    if (!keepTemp)
      await rm(TEMP_DIR, { recursive: true, force: true })
  }
}

async function seedManagedStorage(environment, userDataDir) {
  const target = join(userDataDir, 'User', 'globalStorage', EXTENSION_ID)
  await rm(target, { recursive: true, force: true })
  await Promise.all([
    copyAccountFiles(join(environment.storage, 'auth'), join(target, 'auth')),
    cp(dirname(environment.binary), join(target, 'bin', basename(dirname(environment.binary))), { recursive: true }),
    cp(join(environment.storage, 'plugins'), join(target, 'plugins'), { recursive: true }).catch(() => {}),
  ])
}

async function copyAccountFiles(source, target) {
  await mkdir(target, { recursive: true })
  const files = (await readdir(source, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.endsWith('.json'))
  await Promise.all(files.map(entry => cp(join(source, entry.name), join(target, entry.name))))
}

// Providers rotate refresh tokens, so tokens refreshed while recording must replace the originals.
async function returnRefreshedTokens(environment, userDataDir) {
  const seeded = join(userDataDir, 'User', 'globalStorage', EXTENSION_ID, 'auth')
  for (const name of await readdir(seeded).catch(() => [])) {
    if (!name.endsWith('.json'))
      continue
    const [copy, original] = await Promise.all([
      seeded,
      join(environment.storage, 'auth'),
    ].map(dir => readFile(join(dir, name), 'utf8').then(JSON.parse, () => undefined)))
    if (copy?.last_refresh && original?.last_refresh && Date.parse(copy.last_refresh) > Date.parse(original.last_refresh)) {
      await cp(join(seeded, name), join(environment.storage, 'auth', name))
      console.log(`Returned refreshed token: ${name}`)
    }
  }
}

// Earlier runs leave the selected model, effort levels, and chat history behind, which would change what the recording shows.
async function resetChatState(userDataDir) {
  await Promise.all([
    ...['chatLanguageModels.json', 'workspaceStorage', 'History'].map(name => join(userDataDir, 'User', name)),
    ...[
      'agent-host.db',
      'agent-host.db-wal',
      'agent-host.db-shm',
      'agent-host-storage.json',
    ].map(name => join(userDataDir, 'User', 'globalStorage', name)),
  ].map(path => rm(path, { recursive: true, force: true })))
  const state = join(userDataDir, 'User', 'globalStorage', 'state.vscdb')
  if (await exists(state))
    runIn(ROOT, 'sqlite3', [state, `DELETE FROM ItemTable WHERE key LIKE 'chat.currentLanguageModel.%' OR key LIKE 'chat.modelConfiguration.%' OR key LIKE 'chat.tip%'`])
}

async function prepareDemoRepository(demoDir) {
  const readme = join(demoDir, 'README.md')
  await writeFile(readme, '# Universal Chat Provider\n\nUse subscription models directly in Copilot Chat.\n')
  runIn(demoDir, 'git', ['init', '-b', 'main'])
  runIn(demoDir, 'git', ['config', 'user.name', 'Showcase'])
  runIn(demoDir, 'git', ['config', 'user.email', 'showcase@example.invalid'])
  runIn(demoDir, 'git', ['add', 'README.md'])
  runIn(demoDir, 'git', ['commit', '-m', 'docs: add project overview'])
  await writeFile(readme, '# Universal Chat Provider\n\nUse subscription models directly in Copilot Chat.\n\nNo API keys required.\n')
  runIn(demoDir, 'git', ['add', 'README.md'])
}

async function prepareWorkbench(cdp) {
  const importAvailable = await waitForOptional(() => cdp.hasVisibleText('Import API Key'), 10_000)
  if (importAvailable) {
    await cdp.clickText('Import API Key')
    await waitFor(async () => !(await cdp.hasVisibleText('Import API Key')), 20_000, 'CLIProxyAPI key import')
  }
  for (const label of ['Continue without Signing In', 'Later'])
    await cdp.clickText(label).catch(() => {})
  for (const [part, key] of [
    ['sidebar', 'b'],
    ['panel', 'j'],
  ]) {
    const selector = `#workbench\\.parts\\.${part}`
    if (await cdp.isVisible(selector)) {
      await cdp.pressWithMeta(key)
      await waitFor(async () => !(await cdp.isVisible(selector)), 5000, `${part} to close`)
    }
  }
  await cdp.resizeChat(CHAT_WIDTH)
  await cdp.clearNotifications()
}

async function prepareChat(cdp) {
  await cdp.press('Escape')
  await cdp.selectModel('gpt 6.0 luna', 'GPT 6.0 Luna')
  await clearChatInput(cdp)
}

async function recordScenes(cdp) {
  const statusItem = '[id="maxdewald.universal-chat-provider"][aria-label*="Universal Chat Provider"] .statusbar-item-label'
  const dictationItem = '[id="maxdewald.universal-chat-provider"]:not([aria-label*="Universal Chat Provider"]) .statusbar-item-label'
  const chatPanel = '#workbench\\.parts\\.auxiliarybar'
  const scene = (step, title) => cdp.mark('caption', { step, total: SCENES, title })

  await cdp.moveCursor(VIEWPORT.width * 0.42, VIEWPORT.height * 0.45, 1)
  await visualPause(500)
  await scene(1, 'Sign in with OAuth, no API keys')
  await cdp.moveAndClickSelector(statusItem)
  await waitFor(() => cdp.hasVisibleAria('Add Account (Login)'), 5000, 'management menu')
  await cdp.focusOn('.quick-input-widget')
  await cdp.moveAndClickAria('Add Account (Login)')
  await waitFor(() => cdp.hasVisibleAria('OpenAI Codex'), 5000, 'account provider list')
  for (const provider of ['OpenAI Codex', 'Anthropic Claude', 'Antigravity'])
    await cdp.hoverAria(provider, 260)
  await visualPause(300)
  await cdp.press('Escape')
  await waitFor(async () => !(await cdp.hasVisibleAria('OpenAI Codex')), 5000, 'account provider list to close')
  await cdp.press('Escape')
  await waitFor(async () => !(await cdp.isVisible('.quick-input-widget')), 5000, 'management menu to close')

  await scene(2, 'Pick any model')
  await cdp.moveAndClickSelector('.model-picker-section')
  if (!(await waitForOptional(() => cdp.isVisible('.action-widget'), 1500)))
    await cdp.fastClickSelector('.model-picker-section')
  await waitFor(() => cdp.isVisible('.action-widget'), 5000, 'model picker')
  await cdp.focusOn('.action-widget')
  await cdp.quickMoveAndClickSelector('.action-widget [aria-label="Search Models"]')
  await waitFor(() => cdp.isFocused('.action-list-filter-input'), 5000, 'model search')
  await cdp.typeText(CHAT_MODEL.search)
  await waitFor(() => cdp.isVisible(`.action-widget [aria-label^="${CHAT_MODEL.name} Details"]`), 5000, `${CHAT_MODEL.name} search result`)
  await visualPause(300)
  await cdp.quickMoveAndClickSelector(`.action-widget [aria-label^="${CHAT_MODEL.name} Details"]`)
  await waitFor(() => cdp.isVisible('.action-widget [aria-label^="High, "]'), 5000, 'effort levels')
  await visualPause(350)
  await cdp.quickMoveAndClickSelector('.action-widget [aria-label^="High, "]')
  await visualPause(500)
  await cdp.quickMoveAndClickSelector('.action-widget [aria-label^="Back to Models"]')
  await waitFor(() => cdp.isVisible(`.action-widget .monaco-list-row[aria-label^="${CHAT_MODEL.name},"]`), 5000, 'model list')
  await cdp.quickMoveAndClickSelector(`.action-widget .monaco-list-row[aria-label^="${CHAT_MODEL.name},"]`)
  await waitFor(() => cdp.hasAttribute('.model-picker-section', 'aria-label', `Models, ${CHAT_MODEL.name}`), 5000, `${CHAT_MODEL.name} selection`)

  await scene(3, 'Dictate your prompt')
  await cdp.focusOn([chatPanel, dictationItem])
  await cdp.quickMoveAndClickSelector('.interactive-input-editor .native-edit-context')
  await cdp.focusElement('.interactive-input-editor .native-edit-context')
  await cdp.moveAndClickSelector(dictationItem)
  await waitFor(() => cdp.hasVisibleSelectorText('[id="maxdewald.universal-chat-provider"]', 'Dictating'), 8000, 'dictation to start')
  await visualPause(2200)
  await cdp.moveAndClickSelector(dictationItem)
  await waitFor(async () => (await cdp.chatInputText()).trim().length > 0, 20_000, 'dictated prompt')
  await cdp.moveCursor(VIEWPORT.width * 0.86, VIEWPORT.height * 0.72, 500)
  await visualPause(500)
  await waitFor(() => cdp.isAriaEnabled('Send'), 5000, 'chat send button')
  await cdp.quickMoveAndClickSelector('.interactive-input-part [aria-label^="Send"]')
  await cdp.mark('speed', { factor: 4 })
  await waitFor(() => cdp.hasVisibleSelectorText('.interactive-response', `/${CHAT_MODEL.name}`), 90_000, 'chat response')
  await cdp.mark('speed', { factor: 1 })
  await cdp.hoverSelector('.interactive-response .rendered-markdown')
  await visualPause(1200)

  await scene(4, 'Check your quota')
  await cdp.hoverSelector(statusItem)
  await waitFor(() => cdp.hasVisibleSelectorText('.monaco-hover-content', 'Quota'), 8000, 'quota tooltip')
  await cdp.focusOn(['.monaco-hover-content', statusItem])
  await visualPause(2000)
  await cdp.moveCursor(VIEWPORT.width * 0.55, VIEWPORT.height * 0.5)

  await scene(5, 'Choose a utility model')
  await cdp.moveAndClickSelector(statusItem)
  await waitFor(() => cdp.hasVisibleAria('Set Utility Model,'), 5000, 'management menu')
  await cdp.focusOn('.quick-input-widget')
  await cdp.moveAndClickAria('Set Utility Model,')
  await waitFor(() => cdp.isVisible('.quick-input-widget .monaco-list-row'), 5000, 'utility model picker')
  await cdp.typeText(UTILITY_MODEL.search)
  await waitFor(() => cdp.hasVisibleAria(UTILITY_MODEL.label), 5000, `${UTILITY_MODEL.name} utility entry`)
  await visualPause(300)
  await cdp.quickMoveAndClickAria(UTILITY_MODEL.label)
  await waitFor(() => cdp.hasVisibleExactAria('Low, low'), 5000, 'utility thinking effort')
  await visualPause(300)
  await cdp.quickMoveAndClickAria('Low, low', true)
  await waitFor(() => cdp.hasVisibleSelectorText('.notification-list-item', `${UTILITY_MODEL.name} (Low)`), 5000, 'utility model confirmation')
  // Closing the picker returns focus to the status bar item, which would reopen the quota hover over the confirmation.
  await cdp.focusElement('.interactive-input-editor .native-edit-context')
  await cdp.moveCursor(VIEWPORT.width * 0.6, VIEWPORT.height * 0.45, 400)
  await cdp.focusOn('.notification-toast')
  await visualPause(1100)

  await scene(6, 'Generate commit messages')
  await cdp.clearNotifications()
  await cdp.openSourceControl()
  await waitFor(() => cdp.hasVisibleAria('Generate Commit Message'), 5000, 'Generate Commit Message control')
  await cdp.focusOn('#workbench\\.parts\\.sidebar')
  await cdp.moveAndClickAria('Generate Commit Message')
  await cdp.moveCursor(VIEWPORT.width * 0.4, VIEWPORT.height * 0.3, 400)
  await cdp.mark('speed', { factor: 3 })
  await waitFor(async () => (await cdp.scmInputText()).trim().length > 0, 30_000, 'generated commit message')
  await cdp.mark('speed', { factor: 1 })
  await visualPause(1400)
  await cdp.focusOn(null)
  await visualPause(500)
}

async function clearChatInput(cdp) {
  const selector = '.interactive-input-editor .native-edit-context'
  await waitFor(() => cdp.isVisible(selector), 5000, 'chat input before recording')
  for (let attempt = 0; attempt < 3; attempt++) {
    await cdp.fastClickSelector(selector)
    await cdp.selectAllAndDelete()
    if (await waitForOptional(async () => (await cdp.chatInputText()).trim() === '' && !(await cdp.isAriaEnabled('Send')), 1500))
      return
  }
  throw new Error(`Could not clear chat input before recording: ${JSON.stringify(await cdp.chatInputText())}`)
}

function showcaseSettings(environment) {
  return {
    'workbench.colorTheme': 'Dark 2026',
    'workbench.startupEditor': 'none',
    'workbench.welcomePage.walkthroughs.openOnInstall': false,
    'workbench.editor.enablePreview': false,
    'workbench.activityBar.location': 'top',
    'window.commandCenter': false,
    'workbench.layoutControl.enabled': false,
    'workbench.navigationControl.enabled': false,
    'chat.commandCenter.enabled': false,
    'window.titleBarStyle': 'custom',
    'window.zoomLevel': 0,
    'editor.fontSize': 17,
    'editor.minimap.enabled': false,
    'editor.stickyScroll.enabled': false,
    'chat.fontSize': 14,
    'chat.tips.enabled': false,
    'chat.agentSessions.archiveNudge.enabled': false,
    'workbench.tips.enabled': false,
    'git.openRepositoryInParentFolders': 'never',
    'telemetry.telemetryLevel': 'off',
    'update.mode': 'none',
    'extensions.autoUpdate': false,
    'extensions.autoCheckUpdates': false,
    'security.workspace.trust.enabled': false,
    'universalChatProvider.server.mode': 'managed',
    'universalChatProvider.configPath': '',
    'universalChatProvider.autoDetectConfig': false,
    'universalChatProvider.server.updatePolicy': 'manual',
    'universalChatProvider.server.version': basename(dirname(environment.binary)),
    'universalChatProvider.dictation.engine': environment.dictationEngine,
    'universalChatProvider.dictation.language': 'en',
    'dictation.showButton': false,
  }
}

// Dictation reads the synthesized prompt instead of the microphone, so nothing is played or recorded.
async function installFakeRecorder(extensionsDir) {
  const [extension] = (await readdir(extensionsDir)).filter(name => name.startsWith(`${EXTENSION_ID}-`))
  const libDir = join(extensionsDir, extension, 'dist', 'native', '@picovoice', 'pvrecorder-node', 'lib')
  const target = join(libDir, 'mac', process.arch === 'arm64'
    ? 'arm64'
    : 'x86_64', 'pv_recorder.node')
  const nodeInclude = join(dirname(process.execPath), '..', 'include', 'node')
  run('clang', [
    '-O2',
    '-bundle',
    '-undefined',
    'dynamic_lookup',
    '-DNODE_GYP_MODULE_NAME=showcase_recorder',
    `-I${nodeInclude}`,
    FAKE_RECORDER,
    '-o',
    target,
  ])
}

async function synthesizePrompt() {
  const wav = join(TEMP_DIR, 'dictation.wav')
  const pcm = join(TEMP_DIR, 'dictation.pcm')
  run('say', [
    '-v',
    DICTATION_VOICE,
    '-r',
    '175',
    '-o',
    wav,
    '--data-format=LEI16@16000',
    '--channels=1',
    SPOKEN_PROMPT,
  ])
  const audio = await readFile(wav)
  const dataOffset = audio.indexOf('data') + 8
  await writeFile(pcm, audio.subarray(dataOffset))
  return pcm
}

async function packageExtension() {
  run('pnpm', ['ext:package'])
  const { version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  return join(ROOT, `universal-chat-provider-${version}.vsix`)
}

function installExtension(vsix, userDataDir, extensionsDir) {
  run('code', [
    `--user-data-dir=${userDataDir}`,
    `--extensions-dir=${extensionsDir}`,
    '--sync=off',
    '--install-extension',
    vsix,
    '--force',
  ])
}

function run(command, args, timeout) {
  runIn(ROOT, command, args, timeout)
}

function runIn(cwd, command, args, timeout = COMMAND_TIMEOUT_MS) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: ['ignore', 'inherit', 'inherit'],
    timeout,
    killSignal: 'SIGKILL',
  })
  if (result.error?.code === 'ETIMEDOUT')
    throw new Error(`${command} timed out after ${timeout / 1000}s`)
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status}`)
}

async function availablePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null
        ? address.port
        : undefined
      server.close(error => error === undefined && port !== undefined
        ? resolvePort(port)
        : reject(error ?? new Error('No port assigned')))
    })
  })
}

async function waitForWorkbench(port) {
  let targets = []
  await waitFor(async () => {
    targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json()).catch(() => [])
    return targets.some(target => target.type === 'page' && target.webSocketDebuggerUrl)
  }, 30_000, 'VS Code debug target')
  return targets.find(target => target.type === 'page' && target.url.includes('workbench'))
    ?? targets.find(target => target.type === 'page' && target.webSocketDebuggerUrl)
}

async function waitForExit(child, timeout) {
  if (child.exitCode !== null)
    return
  await Promise.race([
    new Promise(resolveExit => child.once('exit', resolveExit)),
    new Promise(resolveTimeout => setTimeout(resolveTimeout, timeout)),
  ])
  if (child.exitCode === null)
    child.kill('SIGKILL')
}

async function waitFor(check, timeout, description) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check())
      return
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw new Error(`Timed out waiting for ${description}`)
}

async function waitForOptional(check, timeout) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check())
      return true
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  return false
}

function visualPause(duration) {
  return new Promise(resolve => setTimeout(resolve, duration))
}

async function composeShowcase(framesDir, records, timeline) {
  const origin = records[0].timestamp
  const jobPath = join(TEMP_DIR, 'compose-job.json')
  await writeFile(jobPath, JSON.stringify({
    framesDir,
    output: OUTPUT,
    viewport: VIEWPORT,
    size: COMPOSE_SIZE,
    outputSize: OUTPUT_SIZE,
    fps: FPS,
    records: records.map(record => ({ filename: record.filename, timestamp: record.timestamp - origin })),
    timeline: timeline.map(event => ({ ...event, time: event.time - origin })),
  }))
  run('uv', ['run', '--quiet', COMPOSER, jobPath], LONG_COMMAND_TIMEOUT_MS)
}

class CdpClient {
  constructor(url) {
    this.url = url
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
    this.timeline = []
  }

  mark(type, details = {}) {
    this.timeline.push({ type, time: Date.now() / 1000, ...details })
  }

  async focusOn(selectors) {
    if (selectors === null) {
      this.mark('camera')
      return
    }
    const rects = await Promise.all([selectors].flat().map(selector => this.elementBounds(selector)))
    const left = Math.min(...rects.map(rect => rect.left))
    const top = Math.min(...rects.map(rect => rect.top))
    const right = Math.max(...rects.map(rect => rect.left + rect.width))
    const bottom = Math.max(...rects.map(rect => rect.top + rect.height))
    this.mark('camera', {
      rect: {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      },
    })
  }

  async typeText(text) {
    for (const char of text) {
      await this.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: char,
        text: char,
        unmodifiedText: char,
      })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: char })
      await visualPause(TYPING_DELAY_MS + (char === ' '
        ? 30
        : Math.random() * 30))
    }
  }

  async focusElement(selector) {
    const focused = await this.evaluate(`(() => {
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(candidate => candidate.getClientRects().length > 0)
      element?.focus()
      return Boolean(element) && document.activeElement === element
    })()`)
    if (!focused)
      throw new Error(`Could not focus selector ${selector}`)
  }

  isFocused(selector) {
    return this.evaluate(`document.activeElement?.matches(${JSON.stringify(selector)}) ?? false`)
  }

  async hoverAria(label, hold) {
    const point = await this.ariaCenter(label)
    await this.moveCursor(point.x, point.y, 320)
    await visualPause(hold)
  }

  async resizeChat(width) {
    const sash = await this.evaluate(`(() => {
      const chat = document.getElementById('workbench.parts.auxiliarybar')?.getBoundingClientRect()
      if (!chat) return undefined
      const rect = [...document.querySelectorAll('.monaco-sash.vertical:not(.disabled)')]
        .map(candidate => candidate.getBoundingClientRect())
        .find(candidate => Math.abs(candidate.left + candidate.width / 2 - chat.left) < 8)
      return rect && { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, current: chat.width }
    })()`)
    if (sash === undefined)
      throw new Error('Could not find the Chat view sash')
    const target = sash.x - (width - sash.current)
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sash.x, y: sash.y })
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: sash.x,
      y: sash.y,
      button: 'left',
      clickCount: 1,
    })
    for (let step = 1; step <= 10; step++) {
      await this.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: sash.x + (target - sash.x) * step / 10,
        y: sash.y,
        button: 'left',
        buttons: 1,
      })
    }
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: target,
      y: sash.y,
      button: 'left',
      clickCount: 1,
    })
    await waitFor(() => this.evaluate(`Math.abs(document.getElementById('workbench.parts.auxiliarybar').getBoundingClientRect().width - ${width}) < 12`), 5000, 'Chat view to resize')
  }

  async clearNotifications() {
    await this.evaluate(`[...document.querySelectorAll('.notification-toast [aria-label^="Clear Notification"]')].forEach(button => button.click())`)
    await waitForOptional(async () => !(await this.isVisible('.notification-toast')), 2000)
  }

  async selectModel(search, name) {
    await this.fastClickSelector('.model-picker-section')
    await waitFor(() => this.isVisible('.action-widget [aria-label="Search Models"]'), 5000, 'model picker')
    await this.fastClickSelector('.action-widget [aria-label="Search Models"]')
    await waitFor(() => this.isFocused('.action-list-filter-input'), 5000, 'model search')
    await this.send('Input.insertText', { text: search })
    const row = `.action-widget .monaco-list-row[aria-label^="${name},"]`
    await waitFor(() => this.isVisible(row), 5000, `${name} search result`)
    await this.fastClickSelector(row)
    await waitFor(() => this.hasAttribute('.model-picker-section', 'aria-label', `Models, ${name}`), 5000, `${name} selection`)
  }

  async connect() {
    this.socket = new WebSocket(this.url)
    await new Promise((resolveOpen, reject) => {
      this.socket.addEventListener('open', resolveOpen, { once: true })
      this.socket.addEventListener('error', reject, { once: true })
    })
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data)
      if (message.id === undefined) {
        for (const listener of this.listeners.get(message.method) ?? [])
          listener(message.params)
        return
      }
      const pending = this.pending.get(message.id)
      if (pending === undefined)
        return
      this.pending.delete(message.id)
      if (message.error !== undefined)
        pending.reject(new Error(message.error.message))
      else
        pending.resolve(message.result)
    })
    await Promise.all([
      this.send('Page.enable'),
      this.send('Runtime.enable'),
    ])
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) ?? new Set()
    listeners.add(listener)
    this.listeners.set(method, listeners)
    return () => listeners.delete(listener)
  }

  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolveResult, reject) => {
      this.pending.set(id, { resolve: resolveResult, reject })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails !== undefined)
      throw new Error(result.exceptionDetails.text)
    return result.result.value
  }

  async clickText(text) {
    const clicked = await this.evaluate(`(() => {
      const element = [...document.querySelectorAll('a, button, [role="button"]')]
        .find(candidate => candidate.textContent?.trim().includes(${JSON.stringify(text)}) && candidate.getClientRects().length > 0)
      if (!element) return false
      element.click()
      return true
    })()`)
    if (!clicked)
      throw new Error(`Could not find visible control containing ${text}`)
  }

  async hoverSelector(selector) {
    const point = await this.elementCenter(selector)
    await this.moveCursor(point.x, point.y)
  }

  async moveMouse(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  }

  async installCursor() {
    await this.evaluate(`(() => {
      if (document.getElementById('ucp-showcase-cursor')) return
      const style = document.createElement('style')
      style.id = 'ucp-showcase-cursor-style'
      style.textContent = \`
        #ucp-showcase-cursor {
          position: fixed;
          z-index: 2147483647;
          left: 0;
          top: 0;
          width: 0;
          height: 0;
          pointer-events: none;
          transform: translate3d(48px, 48px, 0);
          transition: transform .7s cubic-bezier(.45, 0, .2, 1);
          will-change: transform;
        }
        #ucp-showcase-cursor svg {
          position: absolute;
          left: -5px;
          top: -3px;
          width: 20px;
          height: 25px;
          filter: drop-shadow(0 2px 3px rgba(0, 0, 0, .45));
          transition: transform 120ms ease;
        }
        #ucp-showcase-cursor.pressed svg {
          transform: scale(.86);
        }
        #ucp-showcase-cursor::after {
          content: '';
          position: absolute;
          width: 28px;
          height: 28px;
          left: -14px;
          top: -14px;
          border-radius: 50%;
          background: radial-gradient(circle, rgba(156, 192, 255, .35) 0%, rgba(156, 192, 255, .12) 55%, rgba(156, 192, 255, 0) 72%);
          opacity: 0;
          transform: scale(.3);
        }
        #ucp-showcase-cursor.clicking::after {
          animation: ucp-showcase-click 320ms cubic-bezier(.2, .8, .2, 1);
        }
        .editor-group-watermark,
        .statusbar-item:not([id^="maxdewald.universal-chat-provider"]) {
          display: none !important;
        }
        @keyframes ucp-showcase-click {
          0% { opacity: 1; transform: scale(.3); }
          100% { opacity: 0; transform: scale(1.35); }
        }
      \`
      document.head.append(style)
      const cursor = document.createElement('div')
      cursor.id = 'ucp-showcase-cursor'
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('viewBox', '0 0 26 32')
      const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      for (const [name, value] of Object.entries({ d: 'M5 3 L5 25 L10.4 20 L14.2 28.6 L18 27 L14.3 18.6 L21.6 18.6 Z', fill: '#111', stroke: '#fff', 'stroke-width': '2', 'stroke-linejoin': 'round' }))
        arrow.setAttribute(name, value)
      svg.append(arrow)
      cursor.append(svg)
      document.body.append(cursor)
    })()`)
    await this.moveMouse(48, 48)
  }

  async moveCursor(x, y, duration = 500) {
    await this.evaluate(`new Promise((resolve) => {
      const cursor = document.getElementById('ucp-showcase-cursor')
      if (!cursor) return resolve()
      cursor.addEventListener('transitionend', resolve, { once: true })
      setTimeout(resolve, ${Number(duration) + 100})
      cursor.style.transitionDuration = '${Number(duration)}ms'
      cursor.style.transform = 'translate3d(${Number(x)}px, ${Number(y)}px, 0)'
    })`)
    await this.moveMouse(x, y)
  }

  async clickAt(x, y) {
    await this.evaluate(`(() => {
      const cursor = document.getElementById('ucp-showcase-cursor')
      if (!cursor) return
      cursor.classList.remove('clicking')
      void cursor.offsetWidth
      cursor.classList.add('clicking', 'pressed')
      setTimeout(() => cursor.classList.remove('pressed'), 140)
    })()`)
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
    await new Promise(resolve => setTimeout(resolve, 90))
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
  }

  async fastClickSelector(selector) {
    await this.fastClick(await this.elementCenter(selector))
  }

  async fastClick(point) {
    await this.moveMouse(point.x, point.y)
    await this.clickAt(point.x, point.y)
  }

  async moveAndClickSelector(selector) {
    await this.moveAndClick(await this.elementCenter(selector))
  }

  async moveAndClickAria(label, exact = false) {
    await this.moveAndClick(await this.ariaCenter(label, exact))
  }

  async moveAndClick(point) {
    await this.moveCursor(point.x, point.y)
    await visualPause(CURSOR_SETTLE_MS)
    await this.clickAt(point.x, point.y)
    await visualPause(ACTION_HOLD_MS)
  }

  async quickMoveAndClickSelector(selector) {
    await this.quickMoveAndClick(await this.elementCenter(selector))
  }

  async quickMoveAndClickAria(label, exact = false) {
    await this.quickMoveAndClick(await this.ariaCenter(label, exact))
  }

  async quickMoveAndClick(point) {
    await this.moveCursor(point.x, point.y, 350)
    await this.clickAt(point.x, point.y)
    await visualPause(QUICK_HOLD_MS)
  }

  async ariaCenter(label, exact = false) {
    const bounds = await this.ariaBounds(label, exact)
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
  }

  async ariaBounds(label, exact = false) {
    const bounds = await this.evaluate(`(() => {
      const element = [...document.querySelectorAll('[aria-label]')]
        .find(candidate => ${exact
          ? `candidate.getAttribute('aria-label') === ${JSON.stringify(label)}`
          : `candidate.getAttribute('aria-label')?.includes(${JSON.stringify(label)})`}
          && candidate.getClientRects().length > 0)
      if (!element) return undefined
      const rect = element.getBoundingClientRect()
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    })()`)
    if (bounds === undefined)
      throw new Error(`Could not find visible aria-label containing ${label}`)
    return bounds
  }

  async startRecording(framesDir) {
    await mkdir(framesDir, { recursive: true })
    const records = []
    let frameIndex = 0
    let writeChain = Promise.resolve()
    let resolveFirstFrame
    const firstFrame = new Promise(resolve => resolveFirstFrame = resolve)
    const removeListener = this.on('Page.screencastFrame', (frame) => {
      const filename = `frame-${String(frameIndex++).padStart(6, '0')}.png`
      records.push({ filename, timestamp: frame.metadata.timestamp })
      writeChain = writeChain.then(() => writeFile(join(framesDir, filename), Buffer.from(frame.data, 'base64')))
      void this.send('Page.screencastFrameAck', { sessionId: frame.sessionId })
      resolveFirstFrame()
    })
    await this.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
    await firstFrame
    return async () => {
      await this.send('Page.stopScreencast')
      removeListener()
      await writeChain
      return records
    }
  }

  async elementCenter(selector) {
    const bounds = await this.elementBounds(selector)
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
  }

  async elementBounds(selector) {
    const bounds = await this.evaluate(`(() => {
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(candidate => candidate.getClientRects().length > 0)
      if (!element) return undefined
      const rect = element.getBoundingClientRect()
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    })()`)
    if (bounds === undefined)
      throw new Error(`Could not find visible selector ${selector}`)
    return bounds
  }

  hasVisibleText(text) {
    return this.evaluate(`[...document.querySelectorAll('a, button, [role="button"]')]
      .some(candidate => candidate.textContent?.trim().includes(${JSON.stringify(text)}) && candidate.getClientRects().length > 0)`)
  }

  hasVisibleAria(label) {
    return this.evaluate(`[...document.querySelectorAll('[aria-label]')]
      .some(candidate => candidate.getAttribute('aria-label')?.includes(${JSON.stringify(label)}) && candidate.getClientRects().length > 0)`)
  }

  hasVisibleExactAria(label) {
    return this.evaluate(`[...document.querySelectorAll('[aria-label]')]
      .some(candidate => candidate.getAttribute('aria-label') === ${JSON.stringify(label)} && candidate.getClientRects().length > 0)`)
  }

  hasVisibleSelectorText(selector, text) {
    return this.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})]
      .some(candidate => candidate.getClientRects().length > 0
        && candidate.textContent?.includes(${JSON.stringify(text)}))`)
  }

  isVisible(selector) {
    return this.evaluate(`Boolean([...document.querySelectorAll(${JSON.stringify(selector)})]
      .find(candidate => candidate.getClientRects().length > 0))`)
  }

  hasAttribute(selector, name, value) {
    return this.evaluate(`document.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(name)}) === ${JSON.stringify(value)}`)
  }

  isAriaEnabled(label) {
    return this.evaluate(`Boolean([...document.querySelectorAll('[aria-label]')]
      .find(candidate => candidate.getAttribute('aria-label')?.startsWith(${JSON.stringify(label)})
        && candidate.getClientRects().length > 0
        && candidate.getAttribute('aria-disabled') !== 'true'))`)
  }

  chatInputText() {
    return this.evaluate(`(() => {
      const editor = [...document.querySelectorAll('.interactive-input-editor .monaco-editor')]
        .find(candidate => candidate.getClientRects().length > 0)
      return editor?.querySelector('.view-lines')?.textContent?.replace(/\\u00a0/g, ' ') ?? ''
    })()`)
  }

  scmInputText() {
    return this.evaluate(`(() => {
      const editor = [...document.querySelectorAll('.scm-editor .monaco-editor')]
        .find(candidate => candidate.getClientRects().length > 0)
      return editor?.querySelector('.view-lines')?.textContent?.replace(/\\u00a0/g, ' ') ?? ''
    })()`)
  }

  async selectAllAndDelete() {
    const [key, code, modifiers] = ['Meta', 'MetaLeft', 4]
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      modifiers,
    })
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'a',
      code: 'KeyA',
      modifiers,
      commands: ['selectAll'],
    })
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'a',
      code: 'KeyA',
      modifiers,
    })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code })
    await this.press('Backspace')
  }

  async pressWithMeta(key) {
    const code = `Key${key.toUpperCase()}`
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      modifiers: 4,
    })
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      modifiers: 4,
    })
  }

  async openSourceControl() {
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'g',
      code: 'KeyG',
      modifiers: 10,
    })
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'g',
      code: 'KeyG',
      modifiers: 10,
    })
  }

  async press(key) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key })
  }

  close() {
    this.socket?.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

async function findStorage() {
  const candidates = [
    process.env.UCP_SHOWCASE_STORAGE,
    ...['Code', 'Code - Insiders'].map(product => join(VSCODE_USER_DIR, product, 'User', 'globalStorage', EXTENSION_ID)),
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (await exists(join(candidate, 'config.yaml')) && await exists(join(candidate, 'auth')))
      return candidate
  }
  throw new Error('Could not find existing Universal Chat Provider storage. Set UCP_SHOWCASE_STORAGE.')
}

// The showcase dictates with the same engine the user picked in their own VS Code.
async function userDictationEngine() {
  const settings = await readFile(join(VSCODE_USER_DIR, 'Code', 'User', 'settings.json'), 'utf8').catch(() => '')
  return /"universalChatProvider\.dictation\.engine"\s*:\s*"([^"]+)"/.exec(settings)?.[1] ?? 'gpt-transcribe'
}

async function findNewestBinary(binDir) {
  const versions = (await readdir(binDir, { withFileTypes: true }))
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }))
  for (const version of versions) {
    const binary = join(binDir, version, 'cli-proxy-api')
    if (await exists(binary))
      return binary
  }
  throw new Error(`No cached CLIProxyAPI binary found in ${binDir}`)
}

async function exists(path) {
  return access(path).then(() => true, () => false)
}
