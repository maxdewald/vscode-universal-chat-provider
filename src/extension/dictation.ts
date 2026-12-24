import type { ProviderModel } from '@src/chat/models/model'
import type { ProxyConnection } from '@src/cliproxy/connection'
import type { Disposable, ExtensionContext, LogOutputChannel, Memento } from 'vscode'
import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'
import { Type } from '@sinclair/typebox'
import { upstreamModelId } from '@src/chat/models/model'
import { CredentialStore } from '@src/cliproxy/configuration/credentials'
import { saveRecording } from '@src/extension/dictation-recordings'
import { errorMessage } from '@src/shared/errors'
import { asValue } from '@src/shared/json'
import { sleep, unique } from 'moderndash'
import { commands, ConfigurationTarget, StatusBarAlignment, ThemeColor, window, workspace } from 'vscode'

const SAMPLE_RATE = 16000
const FRAME_LENGTH = 1600
const FRAME_MS = FRAME_LENGTH / SAMPLE_RATE * 1000
const MAX_FRAMES = 120 * 1000 / FRAME_MS
// After stop, recording continues while speech is still arriving (Bluetooth mics lag), until a short pause or the cap.
const TRAILING_QUIET_FRAMES = 2
const BACKGROUND_PAUSE_FRAMES = 4
const MAX_TAIL_FRAMES = 10
const MIN_SPEECH_LEVEL = 30
const MAX_QUIET_LEVEL = 120
const SPEECH_OVER_NOISE = 3
const FINAL_TRANSCRIPT_TIMEOUT_MS = 15_000
const SILENCE_PEAK = 50
// Shorter takes are treated as accidental toggles and end quietly.
const MIN_RECORDING_MS = 1500
const MIC_WARMUP_MAX_MS = 3000
const BLINK_MS = 500
const BLINK_TICKS = 30
const VOCABULARY_HINT = 'Software development dictation; keep code terms, file names, and identifiers as spoken.'

const COMMON_LANGUAGES = [
  'en',
  'de',
  'fr',
  'es',
  'it',
  'nl',
  'pt',
  'pl',
  'sv',
  'tr',
  'ru',
  'uk',
  'ja',
  'ko',
  'zh',
  'hi',
  'ar',
]
const BUTTON_CHOICE_KEY = 'dictation.builtInButtonChoice'
const englishNames = new Intl.DisplayNames(['en'], { type: 'language' })

const dictationSettings = (): ReturnType<typeof workspace.getConfiguration> => workspace.getConfiguration('universalChatProvider.dictation')
export const dictationEngine = (): string => dictationSettings().get<string>('engine', '').trim()
export const dictationMicrophone = (): string => dictationSettings().get<string>('microphone', '')

function systemLanguage(): string {
  return new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale).language
}

export function dictationLanguages(saveDefault = false): string[] {
  const settings = dictationSettings()
  const languages = settings.get<string[]>('languages', [])
  const codes = Array.isArray(languages) && languages.length
    ? languages
    : [
        settings.get<string>('language', ''),
      ]
  const selected = codes.filter(code => typeof code === 'string').map(code => code.trim().toLowerCase())
  if (selected.includes('auto'))
    return []
  const valid = selected.filter(code => /^[a-z]{2,3}(?:-[a-z]{2})?$/.test(code))
  if (valid.length)
    return unique(valid)
  const system = [
    systemLanguage(),
  ]
  if (saveDefault)
    void settings.update('languages', system, ConfigurationTarget.Global)
  return system
}

function languageName(code: string): string {
  const english = englishNames.of(code) ?? code
  const native = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
  return english === native
    ? english
    : `${english} (${native})`
}

export function dictationLanguageLabel(): string {
  return dictationLanguages().map(languageName).join(', ') || 'Automatic'
}

export async function selectLanguage(): Promise<void> {
  const system = systemLanguage()
  const current = dictationLanguages()
  const picked = await window.showQuickPick(
    unique([
      system,
      ...current,
      ...COMMON_LANGUAGES,
    ]).map(code => ({
      label: languageName(code),
      code,
      picked: current.includes(code),
      description: code === system
        ? `${code} · system`
        : code,
    })),
    {
      title: 'Dictation Languages',
      placeHolder: 'Select languages or clear all for automatic detection',
      canPickMany: true,
      matchOnDescription: true,
    },
  )
  if (picked !== undefined) {
    await dictationSettings().update('languages', picked.length
      ? picked.map(item => item.code)
      : ['auto'], ConfigurationTarget.Global)
  }
}

function dictationKeywords(): string[] {
  const vocabulary = dictationSettings().inspect<string[]>('vocabulary')
  const terms = [vocabulary?.globalValue]
  if (workspace.isTrusted)
    terms.push(vocabulary?.workspaceValue, [workspace.name ?? ''])
  const strings = terms.filter(Array.isArray).flat().filter(value => typeof value === 'string')
  const keywords = strings.map(value => value.trim()).filter(term => term !== '' && !/[<>\r\n]/.test(term))
  return unique(keywords, (a, b) => a.toLowerCase() === b.toLowerCase())
}

const NATIVE_DIRS: Partial<Record<string, string>> = {
  'darwin-arm64': 'mac/arm64',
  'darwin-x64': 'mac/x86_64',
  'linux-x64': 'linux/x86_64',
  'win32-x64': 'windows/amd64',
  'win32-arm64': 'windows/arm64',
}

interface NativeRecorder {
  get_available_devices: () => string[]
  init: (frameLength: number, deviceIndex: number, bufferedFrames: number) => { handle: unknown, status: number }
  start: (handle: unknown) => number
  read: (handle: unknown, pcm: Int16Array) => number
  stop: (handle: unknown) => number
  delete: (handle: unknown) => void
}

type ModelRef = Pick<ProviderModel, 'proxyModelId' | 'proxyOwner'>

// The proxy doesn't list Codex transcription models, so these are known IDs; any other transcribe/whisper ID typed into the setting works too.
const LIVE_ENGINES: Record<string, string> = {
  'gpt-transcribe': 'Codex · most accurate overall · fastest',
  'gpt-live-transcribe': 'Codex · best on long dictation, weaker on casual speech · fastest',
}

export const isLiveEngine = (engine: string): boolean => /transcribe|whisper/.test(engine)

export function engineChoices(models: readonly ModelRef[]): Array<{ id: string, label: string, description: string }> {
  const codex = models.some(entry => entry.proxyOwner === 'openai' && upstreamModelId(entry.proxyModelId).startsWith('gpt-'))
  return [
    { id: '', label: 'None', description: 'Dictation off' },
    ...Object.entries(LIVE_ENGINES).filter(() => codex).map(([id, description]) => ({ id, label: id, description })),
  ]
}

function backgroundThreshold(levels: number[]): number {
  // Skip mic startup and use the quietest decile so one near-silent frame can't hide steady room noise.
  const sample = levels.filter(level => level > 0).slice(2).sort((a, b) => a - b)
  if (sample.length < 10)
    return MIN_SPEECH_LEVEL
  return Math.min(MAX_QUIET_LEVEL, sample[Math.floor(sample.length / 10)]! * 2)
}

export async function* record(extensionPath: string, signal: AbortSignal, deviceIndex = -1): AsyncGenerator<Int16Array> {
  const native = loadRecorder(extensionPath)
  // 20 s of buffer, so a slow connection never drops the start of the recording.
  const { handle, status } = native.init(FRAME_LENGTH, deviceIndex, 200)
  check(status, 'open the microphone')
  try {
    check(native.start(handle), 'start recording')
    const startedAt = Date.now()
    let stopFrame = signal.aborted ? 0 : Infinity
    signal.addEventListener('abort', () => stopFrame = Math.ceil((Date.now() - startedAt) / FRAME_MS))
    const levels: number[] = []
    let background: number | undefined
    let noiseFloor = Infinity
    let quietFrames = TRAILING_QUIET_FRAMES
    for (let frame = 0; frame < MAX_FRAMES; frame++) {
      if (frame >= stopFrame) {
        if (quietFrames >= TRAILING_QUIET_FRAMES || frame >= stopFrame + MAX_TAIL_FRAMES)
          break
        background ??= backgroundThreshold(levels)
        if (frame - stopFrame >= BACKGROUND_PAUSE_FRAMES && Math.max(...levels.slice(-BACKGROUND_PAUSE_FRAMES)) <= background)
          break
      }
      // ponytail: read() blocks until a frame is buffered, so sleep until it nearly is; move to a worker if it stalls the host.
      await sleep(Math.max(0, startedAt + (frame + 1) * FRAME_MS - 5 - Date.now()))
      const pcm = new Int16Array(FRAME_LENGTH)
      check(native.read(handle, pcm), 'read audio')
      const level = pcm.reduce((sum, sample) => sum + Math.abs(sample), 0) / pcm.length
      levels.push(level)
      if (level > 0)
        noiseFloor = Math.min(noiseFloor, level)
      quietFrames = level > Math.min(MAX_QUIET_LEVEL, Math.max(MIN_SPEECH_LEVEL, noiseFloor * SPEECH_OVER_NOISE))
        ? 0
        : quietFrames + 1
      yield pcm
    }
  }
  finally {
    native.stop(handle)
    native.delete(handle)
  }
}

// Bluetooth headsets deliver digital silence while switching to their microphone profile.
export async function untilLive(frames: AsyncGenerator<Int16Array>, maxWaitMs = MIC_WARMUP_MAX_MS): Promise<AsyncGenerator<Int16Array>> {
  const deadline = Date.now() + maxWaitMs
  for (let next = await frames.next(); next.done !== true; next = await frames.next()) {
    const first = next.value
    if (first.some(Boolean) || Date.now() >= deadline) {
      return (async function* () {
        yield first
        yield* frames
      })()
    }
  }
  return frames
}

export function listMicrophones(extensionPath: string): string[] {
  return loadRecorder(extensionPath).get_available_devices()
}

function loadRecorder(extensionPath: string): NativeRecorder {
  const dir = NATIVE_DIRS[`${process.platform}-${process.arch}`]
  if (dir === undefined)
    throw new Error(`Dictation is not supported on ${process.platform}-${process.arch}.`)
  const module = { exports: {} as NativeRecorder }
  process.dlopen(module, join(extensionPath, 'dist', 'native', '@picovoice', 'pvrecorder-node', 'lib', dir, 'pv_recorder.node'))
  return module.exports
}

function check(status: number, action: string): void {
  if (status !== 0)
    throw new Error(`Couldn't ${action} (recorder status ${status}). Check that VS Code may use the microphone.`)
}

export function upsample16kTo24k(input: Int16Array): Int16Array {
  const output = new Int16Array(Math.floor(input.length * 3 / 2))
  for (let index = 0; index < output.length; index++) {
    const position = index * 2 / 3
    const left = Math.floor(position)
    const from = input[left]!
    const to = input[Math.min(left + 1, input.length - 1)]!
    output[index] = Math.round(from + (to - from) * (position - left))
  }
  return output
}

const LiveEventSchema = Type.Object({
  type: Type.String(),
  item_id: Type.Optional(Type.String()),
  delta: Type.Optional(Type.String()),
  transcript: Type.Optional(Type.String()),
  error: Type.Optional(Type.Object({
    code: Type.Optional(Type.String()),
    message: Type.Optional(Type.String()),
  })),
})

export async function transcribeLive(baseUrl: string, apiKey: string, model: string, audio: AsyncIterable<Int16Array> | Iterable<Int16Array>, languages: string[] = [], keywords: string[] = []): Promise<string> {
  const supportsHints = model in LIVE_ENGINES
  // Node's WebSocket (undici) accepts headers; the DOM typing does not know that.
  const socket = new WebSocket(`${baseUrl.replace(/^http/, 'ws')}/v1/realtime?model=gpt-realtime`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  const order: string[] = []
  const texts = new Map<string, string>()
  const pending = new Set<string>()
  let stopped = false
  let failed = false
  let finalCommitSettled = false
  const transcript = (): string => order.map(id => texts.get(id)?.trim()).filter(Boolean).join(' ')
  const track = (id: string): void => {
    if (!order.includes(id))
      order.push(id)
  }

  const done = new Promise<string>((resolve, reject) => {
    const finishIfDone = (): void => {
      if (stopped && finalCommitSettled && pending.size === 0)
        resolve(transcript())
    }
    socket.onmessage = (event) => {
      const message = asValue(LiveEventSchema, JSON.parse(String(event.data)))
      if (message === undefined)
        return
      if (message.error?.code === 'token_expired') {
        reject(new Error(message.error.message ?? 'The Codex token expired.', { cause: 'token_expired' }))
        return
      }
      const id = message.item_id
      switch (message.type) {
        case 'input_audio_buffer.committed':
          if (id !== undefined) {
            track(id)
            pending.add(id)
          }
          finalCommitSettled ||= stopped
          break
        case 'conversation.item.input_audio_transcription.delta':
          if (id !== undefined) {
            track(id)
            texts.set(id, (texts.get(id) ?? '') + (message.delta ?? ''))
          }
          break
        case 'conversation.item.input_audio_transcription.completed':
        case 'conversation.item.input_audio_transcription.failed':
          if (id !== undefined) {
            texts.set(id, message.transcript ?? '')
            pending.delete(id)
          }
          break
        case 'error':
          // An empty recording leaves nothing to commit.
          if (stopped && message.error?.code === 'input_audio_buffer_commit_empty')
            finalCommitSettled = true
          else
            reject(new Error(message.error?.message ?? 'Realtime transcription failed.'))
          break
        default:
          break
      }
      finishIfDone()
    }
    socket.onclose = () => reject(new Error('The realtime connection closed before the transcript was complete.'))
  })
  done.catch(() => {
    failed = true
  })

  try {
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve()
      socket.onerror = () => reject(new Error('Couldn\'t connect to the CLIProxyAPI realtime endpoint.'))
    })
    socket.send(JSON.stringify({
      type: 'session.update',
      session: {
        type: 'realtime',
        output_modalities: ['text'],
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: 24000 },
            transcription: {
              model,
              prompt: VOCABULARY_HINT,
              language: supportsHints ? undefined : languages[0],
              languages: supportsHints && languages.length
                ? languages
                : undefined,
              keywords: supportsHints && keywords.length
                ? keywords
                : undefined,
            },
            // Benchmarked: one commit at stop beat every VAD setting, which clipped word onsets and split sentences at pauses.
            turn_detection: null,
            noise_reduction: null,
          },
        },
      },
    }))
    for await (const frame of audio) {
      if (failed || socket.readyState !== WebSocket.OPEN)
        break
      const upsampled = upsample16kTo24k(frame)
      socket.send(JSON.stringify({
        type: 'input_audio_buffer.append',
        audio: Buffer.from(upsampled.buffer).toString('base64'),
      }))
    }
    stopped = true
    socket.send(JSON.stringify({ type: 'input_audio_buffer.commit' }))
    return await Promise.race([
      done,
      sleep(FINAL_TRANSCRIPT_TIMEOUT_MS).then(() => {
        throw new Error('Timed out waiting for the final transcript.')
      }),
    ])
  }
  finally {
    socket.close()
  }
}

export async function selectEngine(models: readonly ModelRef[], state: Memento): Promise<void> {
  const settings = dictationSettings()
  const current = settings.get<string>('engine', '')
  const picked = await window.showQuickPick(
    engineChoices(models).map(choice => choice.id === current
      ? { ...choice, description: `${choice.description} · current` }
      : choice),
    { title: 'Dictation Engine', placeHolder: 'Uses unofficial endpoints; may break' },
  )
  if (picked === undefined)
    return
  await settings.update('engine', picked.id, ConfigurationTarget.Global)
  if (picked.id && state.get(BUTTON_CHOICE_KEY) === undefined && workspace.getConfiguration('dictation').get<boolean>('showButton', true)) {
    const choice = await window.showInformationMessage('Hide VS Code\'s own dictation button in the chat input? Universal Chat Provider dictation has its own mic in the status bar, or below the chat input in the Agents window.', 'Hide', 'Keep')
    if (choice === undefined)
      return
    await state.update(BUTTON_CHOICE_KEY, choice)
    if (choice === 'Hide')
      await workspace.getConfiguration('dictation').update('showButton', false, ConfigurationTarget.Global)
  }
}

// Mono WAV copies of VS Code's own recording sounds; WAV plays with each OS's built-in player.
export function playRecordingSound(extensionPath: string, kind: 'Started' | 'Stopped', onError: (message: string) => void): void {
  const sound = workspace.getConfiguration('accessibility.signals', null).get<{ sound?: string }>(`voiceRecording${kind}`)?.sound ?? 'on'
  if (!['on', 'always', 'userGesture'].includes(sound))
    return
  const file = join(extensionPath, 'media', `voiceRecording${kind}.wav`)
  if (process.platform === 'darwin') {
    execFile('afplay', [file], error => error && onError(error.message))
  }
  else if (process.platform === 'win32') {
    execFile('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `(New-Object Media.SoundPlayer '${file.replaceAll('\'', '\'\'')}').PlaySync()`,
    ], { windowsHide: true }, error => error && onError(error.message))
  }
  else {
    execFile('paplay', [file], error => error && execFile('aplay', ['-q', file], fallbackError => fallbackError && onError(fallbackError.message)))
  }
}

export async function selectMicrophone(extensionPath: string): Promise<void> {
  const settings = dictationSettings()
  const current = settings.get<string>('microphone', '')
  const picked = await window.showQuickPick(
    [
      '',
      ...listMicrophones(extensionPath),
    ].map(name => ({
      label: name || 'System Default',
      name,
      ...(name === current
        ? { description: 'current' }
        : {}),
    })),
    { title: 'Dictation Microphone' },
  )
  if (picked !== undefined)
    await settings.update('microphone', picked.name, ConfigurationTarget.Global)
}

export function createDictateCommand(
  context: ExtensionContext,
  models: (interactive: boolean) => Promise<readonly ModelRef[]>,
  connection: ProxyConnection & { refreshCodexCredentials: () => Promise<boolean> },
  output: LogOutputChannel,
): { run: () => Promise<void>, disposables: Disposable[] } {
  let active: AbortController | undefined
  const button = window.createStatusBarItem(StatusBarAlignment.Right, 98)
  button.command = 'universalChatProvider.dictate'
  const render = (state: 'idle' | 'starting' | 'recording' | 'transcribing'): void => {
    button.text = {
      idle: '$(mic)',
      starting: '$(loading~spin) Mic starting',
      recording: '$(debug-stop) Dictating',
      transcribing: '$(loading~spin) Transcribing',
    }[state]
    button.tooltip = {
      idle: 'Dictate to Chat',
      starting: 'Waiting for the microphone; speak after the sound',
      recording: 'Stop dictation',
      transcribing: 'Transcribing…',
    }[state]
    button.backgroundColor = state === 'recording'
      ? new ThemeColor('statusBarItem.errorBackground')
      : undefined
    // The Agents window has no status bar; its chat input button switches commands on this key.
    void commands.executeCommand('setContext', 'universalChatProvider.dictation', state === 'starting'
      ? 'recording'
      : state)
  }
  const syncVisibility = (): void => {
    if (dictationEngine())
      button.show()
    else
      button.hide()
  }
  let blinking: NodeJS.Timeout | undefined
  const stopBlinking = (): void => {
    clearInterval(blinking)
    blinking = undefined
  }
  const blink = (): void => {
    stopBlinking()
    let tick = 0
    blinking = setInterval(() => {
      if (active !== undefined || ++tick > BLINK_TICKS) {
        stopBlinking()
        if (active === undefined)
          render('idle')
        return
      }
      button.text = '$(mic-filled) Dictate'
      button.backgroundColor = tick % 2
        ? new ThemeColor('statusBarItem.warningBackground')
        : undefined
    }, BLINK_MS)
  }
  render('idle')
  syncVisibility()
  let wasOn = Boolean(dictationEngine())
  const configListener = workspace.onDidChangeConfiguration((event) => {
    if (!event.affectsConfiguration('universalChatProvider.dictation.engine'))
      return
    syncVisibility()
    const isOn = Boolean(dictationEngine())
    if (isOn && !wasOn)
      blink()
    // VS Code's own dictation button follows ours when the user chose to hide it.
    if (isOn !== wasOn && context.globalState.get(BUTTON_CHOICE_KEY) === 'Hide')
      void workspace.getConfiguration('dictation').update('showButton', isOn ? false : undefined, ConfigurationTarget.Global)
    wasOn = isOn
  })

  const soundFailed = (message: string): void => output.warn(`Dictation sound couldn't play: ${message}`)

  function microphoneIndex(microphone: string): number {
    if (!microphone)
      return -1
    const index = listMicrophones(context.extensionPath).indexOf(microphone)
    if (index === -1)
      output.warn(`Microphone "${microphone}" isn't connected; using the system default.`)
    return index
  }

  // The mic warms up while the proxy and the realtime session get ready; the recorder buffers until the engine reads.
  async function whenLive(frames: AsyncGenerator<Int16Array>, signal: AbortSignal): Promise<AsyncGenerator<Int16Array>> {
    const liveFrames = await untilLive(frames)
    if (!signal.aborted) {
      render('recording')
      playRecordingSound(context.extensionPath, 'Started', soundFailed)
    }
    return liveFrames
  }

  async function transcribe(engine: string, apiKey: string, audio: AsyncIterable<Int16Array>, recorded: Int16Array[], languages: string[]): Promise<string> {
    const baseUrl = connection.baseUrl()
    const keywords = dictationKeywords()
    try {
      return await transcribeLive(baseUrl, apiKey, engine, audio, languages, keywords)
    }
    catch (error) {
      // CLIProxyAPI refreshes Codex tokens for chat requests but not for realtime sessions.
      if (!(error instanceof Error && error.cause === 'token_expired') || !await connection.refreshCodexCredentials())
        throw error
      output.warn(`Dictation failed (${errorMessage(error)}); retrying after refreshing Codex credentials.`)
      return transcribeLive(baseUrl, apiKey, engine, recorded, languages, keywords)
    }
  }

  async function showResult(text: string, peak: number, microphoneName: string, elapsedMs: number): Promise<void> {
    if (text) {
      await commands.executeCommand('workbench.action.chat.open')
      await commands.executeCommand('workbench.action.chat.focusInput')
      // `type` inserts at the cursor of the focused editor, keeping whatever the user already wrote.
      await commands.executeCommand('type', { text: `${text} ` })
    }
    else if (peak < SILENCE_PEAK && elapsedMs >= MIN_RECORDING_MS) {
      void window.showWarningMessage(`Dictation heard only silence from ${microphoneName}. Pick another microphone or check that VS Code may use it.`, 'Select Microphone').then(async choice => choice && selectMicrophone(context.extensionPath))
    }
    else if (peak >= SILENCE_PEAK) {
      void window.showInformationMessage('Dictation didn\'t recognize any speech.')
    }
  }

  async function run(): Promise<void> {
    if (active !== undefined) {
      active.abort()
      return
    }
    const engine = dictationEngine()
    if (!isLiveEngine(engine)) {
      await selectEngine(await models(false), context.globalState)
      return
    }
    const apiKey = await new CredentialStore(context).get()
    if (apiKey === undefined) {
      void window.showWarningMessage('Connect Universal Chat Provider before using dictation.')
      return
    }

    const recording = active = new AbortController()
    render('starting')
    recording.signal.addEventListener('abort', () => {
      render('transcribing')
      playRecordingSound(context.extensionPath, 'Stopped', soundFailed)
    })
    const debug = workspace.getConfiguration('universalChatProvider').get<boolean>('debugDictation') === true
    const recorded: Int16Array[] = []
    let text: string | undefined
    let microphoneFrames: AsyncGenerator<Int16Array> | undefined
    try {
      const microphone = dictationMicrophone()
      const microphoneName = microphone || 'the system default microphone'
      const languages = dictationLanguages(true)
      microphoneFrames = record(context.extensionPath, recording.signal, microphoneIndex(microphone))
      const live = whenLive(microphoneFrames, recording.signal)
      live.catch(() => {})
      const startedAt = Date.now()
      let peak = 0
      async function* metered(): AsyncGenerator<Int16Array> {
        for await (const frame of await live) {
          recorded.push(frame)
          for (const sample of frame)
            peak = Math.max(peak, Math.abs(sample))
          yield frame
        }
      }
      text = await transcribe(engine, apiKey, metered(), recorded, languages)
      const elapsedMs = Date.now() - startedAt
      output.debug(`Dictation (${engine}, ${microphoneName}, ${languages.join('+') || 'auto'}): ${text.length} chars, peak ${peak}, ${elapsedMs} ms.`)
      await showResult(text, peak, microphoneName, elapsedMs)
    }
    catch (error) {
      const message = `Dictation failed: ${errorMessage(error)}`
      output.error(message)
      void window.showErrorMessage(message)
    }
    finally {
      recording.abort()
      await microphoneFrames?.return(undefined)
      active = undefined
      render('idle')
      if (debug && recorded.length) {
        try {
          const file = await saveRecording(context.globalStorageUri.fsPath, recorded, SAMPLE_RATE, text)
          output.info(`Saved dictation recording: ${file}`)
        }
        catch (error) {
          output.warn(`Could not save dictation recording: ${errorMessage(error)}`)
        }
      }
    }
  }

  return {
    run,
    disposables: [
      button,
      configListener,
      { dispose: stopBlinking },
    ],
  }
}
