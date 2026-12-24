import type { LogOutputChannel } from 'vscode'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { SECRET_KEY } from '@src/cliproxy/configuration/credentials'
import { createDictateCommand, dictationLanguageLabel, dictationLanguages, engineChoices, listMicrophones, playRecordingSound, record, selectEngine, selectLanguage, selectMicrophone, transcribeLive, untilLive, upsample16kTo24k } from '@src/extension/dictation'
import { startRecordingCleanup } from '@src/extension/dictation-recordings'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { useTempDirectories } from '../support/temp'
import { commands, createExtensionContext, resetVSCodeMock, ThemeColor, vscodeMock, window, workspace } from '../support/vscode'

const execFile = vi.hoisted(() => vi.fn<(command: string, ...args: unknown[]) => void>())
vi.mock('node:child_process', () => ({ execFile }))

const gemini = { proxyModelId: 'gemini-3-flash', proxyOwner: 'antigravity' }
const claude = { proxyModelId: 'claude-sonnet-5-5', proxyOwner: 'anthropic' }
const codex = { proxyModelId: 'codex/gpt-test', proxyOwner: 'openai' }

function failingExecFile(): void {
  execFile.mockImplementation((...args: unknown[]) => (args.at(-1) as (error: Error) => void)(new Error(`${String(args[0])} failed`)))
}

function onPlatform(platform: NodeJS.Platform): void {
  const original = process.platform
  Object.defineProperty(process, 'platform', { value: platform })
  onTestFinished(() => {
    Object.defineProperty(process, 'platform', { value: original })
  })
}

describe('engineChoices', () => {
  it('offers None and the Codex transcription models, never Gemini', () => {
    const choices = engineChoices([
      claude,
      gemini,
      { proxyModelId: 'codex/gpt-6-luna', proxyOwner: 'openai' },
    ])
    expect(choices.map(choice => choice.id)).toEqual(['', 'gpt-transcribe', 'gpt-live-transcribe'])
  })

  it('offers only None without a Codex account', () => {
    expect(engineChoices([claude, gemini]).map(choice => choice.id)).toEqual([''])
  })
})

describe('dictation settings', () => {
  const languageSetting = 'universalChatProvider.dictation.languages'

  beforeEach(() => {
    resetVSCodeMock()
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ locale: 'de-DE' } as Intl.ResolvedDateTimeFormatOptions)
  })

  it('saves the OS language on first use, not when rendering the menu', () => {
    expect(dictationLanguageLabel()).toBe('German (Deutsch)')
    expect(vscodeMock.settings.has(languageSetting)).toBe(false)
    expect(dictationLanguages(true)).toEqual(['de'])
    expect(vscodeMock.settings.get(languageSetting)).toEqual(['de'])
  })

  it('preselects the previous language, saves multiple picks, and distinguishes cancel from clearing', async () => {
    vscodeMock.settings.set('universalChatProvider.dictation.language', 'EN')
    window.showQuickPick.mockResolvedValueOnce([
      { code: 'en' },
      { code: 'de' },
    ])
    await selectLanguage()
    const [items] = window.showQuickPick.mock.calls[0]!
    expect(items).toContainEqual(expect.objectContaining({ code: 'en', picked: true }))
    expect((items as unknown[])[0]).toMatchObject({ code: 'de', picked: false })
    expect(dictationLanguageLabel()).toBe('English, German (Deutsch)')

    await selectLanguage()
    expect(vscodeMock.settings.get(languageSetting)).toEqual(['en', 'de'])
    window.showQuickPick.mockResolvedValueOnce([])
    await selectLanguage()
    expect(dictationLanguages()).toEqual([])
    expect(dictationLanguageLabel()).toBe('Automatic')
  })

  it('marks the current microphone and saves the pick', async () => {
    vscodeMock.settings.set('universalChatProvider.dictation.microphone', 'USB Mic')
    fakeMicrophone(() => 0, ['USB Mic', 'Built-in'])
    window.showQuickPick.mockImplementationOnce(async items => (items as unknown[])[0])
    await selectMicrophone('/ext')

    expect(window.showQuickPick.mock.calls[0]![0]).toEqual([
      { label: 'System Default', name: '' },
      { label: 'USB Mic', name: 'USB Mic', description: 'current' },
      { label: 'Built-in', name: 'Built-in' },
    ])
    expect(vscodeMock.settings.get('universalChatProvider.dictation.microphone')).toBe('')
  })

  it('refuses to load the recorder on an unsupported platform', () => {
    onPlatform('aix')
    expect(() => listMicrophones('/ext')).toThrow(`Dictation is not supported on aix-${process.arch}.`)
  })
})

describe('selectEngine', () => {
  const engineSetting = 'universalChatProvider.dictation.engine'

  beforeEach(() => {
    resetVSCodeMock()
  })

  it('keeps VS Code\'s button when asked and does not ask again', async () => {
    const { globalState } = createExtensionContext()
    vscodeMock.settings.set(engineSetting, 'gpt-transcribe')
    window.showQuickPick.mockImplementation(async items => (items as Array<{ id: string }>).find(item => item.id === 'gpt-live-transcribe'))
    window.showInformationMessage.mockResolvedValueOnce('Keep')
    await selectEngine([codex], globalState)
    await selectEngine([codex], globalState)

    expect(window.showQuickPick.mock.calls[0]![0]).toContainEqual({ id: 'gpt-transcribe', label: 'gpt-transcribe', description: 'Codex · most accurate overall · fastest · current' })
    expect(vscodeMock.settings.get(engineSetting)).toBe('gpt-live-transcribe')
    expect(globalState.get('dictation.builtInButtonChoice')).toBe('Keep')
    expect(window.showInformationMessage).toHaveBeenCalledOnce()
    expect(vscodeMock.settings.get('dictation.showButton')).toBeUndefined()
  })

  it('asks again next time when the button question is dismissed', async () => {
    const { globalState } = createExtensionContext()
    window.showQuickPick.mockImplementation(async items => (items as Array<{ id: string }>).find(item => item.id === 'gpt-transcribe'))
    await selectEngine([codex], globalState)
    await selectEngine([codex], globalState)

    expect(window.showInformationMessage).toHaveBeenCalledTimes(2)
    expect(globalState.get('dictation.builtInButtonChoice')).toBeUndefined()
  })
})

describe('playRecordingSound', () => {
  beforeEach(() => {
    resetVSCodeMock()
  })

  it('plays through PowerShell on Windows, quoting the path', () => {
    onPlatform('win32')
    const onError = vi.fn()
    failingExecFile()
    playRecordingSound('it\'s', 'Started', onError)

    const quoted = join('it\'\'s', 'media', 'voiceRecordingStarted.wav')
    expect(execFile).toHaveBeenCalledWith('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `(New-Object Media.SoundPlayer '${quoted}').PlaySync()`,
    ], { windowsHide: true }, expect.any(Function))
    expect(onError).toHaveBeenCalledWith('powershell failed')
  })

  it('falls back from paplay to aplay on Linux and reports only the last failure', () => {
    onPlatform('linux')
    const onError = vi.fn()
    failingExecFile()
    playRecordingSound('/ext', 'Stopped', onError)

    expect(execFile.mock.calls.map(([command]) => command)).toEqual(['paplay', 'aplay'])
    expect(onError).toHaveBeenCalledExactlyOnceWith('aplay failed')
  })
})

describe('audio helpers', () => {
  it('upsamples 16 kHz to 24 kHz by interpolation', () => {
    expect([
      ...upsample16kTo24k(Int16Array.from([0, 300, 600, 900])),
    ]).toEqual([0, 200, 400, 600, 800, 900])
  })
})

async function collect(source: AsyncGenerator<Int16Array>): Promise<number[]> {
  const values: number[] = []
  for await (const frame of source)
    values.push(frame[0]!)
  return values
}

describe('untilLive', () => {
  async function* frames(...values: number[]): AsyncGenerator<Int16Array> {
    for (const value of values)
      yield Int16Array.from([value, value])
  }

  it('skips leading digital silence and keeps every frame from the first real one', async () => {
    expect(await collect(await untilLive(frames(0, 0, 5, 0, 7)))).toEqual([5, 0, 7])
  })

  it('gives up waiting after the limit so a silent microphone still records', async () => {
    expect(await collect(await untilLive(frames(0, 0, 0), 0))).toEqual([0, 0, 0])
  })
})

function fakeMicrophone(levels: (frame: number) => number, devices: string[] = [], openStatus = 0) {
  let frame = 0
  return vi.spyOn(process, 'dlopen').mockImplementation((module) => {
    (module as { exports: object }).exports = {
      get_available_devices: () => devices,
      init: () => ({ handle: {}, status: openStatus }),
      start: () => 0,
      read: (_handle: unknown, pcm: Int16Array) => {
        pcm.fill(levels(frame++))
        return 0
      },
      stop: () => 0,
      delete: () => {},
    }
  })
}

describe('record', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  async function recordUntilStoppedAfter(ms: number): Promise<number[]> {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ms)
    const done = collect(record('/ext', controller.signal))
    await vi.runAllTimersAsync()
    return done
  }

  it('stops right away when the stop comes during silence', async () => {
    fakeMicrophone(() => 10)
    expect(await recordUntilStoppedAfter(250)).toEqual([10, 10, 10])
  })

  it('keeps recording past the stop until the speech pauses', async () => {
    fakeMicrophone(frame => frame < 2 || frame >= 7
      ? 10
      : 500)
    expect(await recordUntilStoppedAfter(350)).toEqual([
      10,
      10,
      500,
      500,
      500,
      500,
      500,
      10,
      10,
    ])
  })

  it('recognizes steady background noise despite quiet mic startup and a low outlier', async () => {
    const startup = [1, 2, 70, 80, 3]
    fakeMicrophone(frame => startup[frame] ?? 85)
    expect(await recordUntilStoppedAfter(1150)).toHaveLength(16)
  })

  it('keeps delayed speech after a brief gap in a noisy room', async () => {
    const tail = [80, 80, 80, 170, 150]
    fakeMicrophone(frame => frame === 0
      ? 1
      : tail[frame - 12] ?? 80)
    const audio = await recordUntilStoppedAfter(1150)
    expect(audio.slice(12)).toEqual([...tail, 80, 80, 80, 80])
  })

  it('does not learn uninterrupted speech as the noise floor', async () => {
    fakeMicrophone(() => 500)
    expect(await recordUntilStoppedAfter(1150)).toHaveLength(22)
  })

  it('caps the extra recording when the speech never pauses', async () => {
    fakeMicrophone(frame => frame < 1
      ? 10
      : 500)
    expect(await recordUntilStoppedAfter(150)).toHaveLength(12)
  })

  it('still delivers the frames buffered before the stop when the reader lags', async () => {
    fakeMicrophone(() => 10)
    const controller = new AbortController()
    const frames = record('/ext', controller.signal)
    const first = frames.next()
    await vi.advanceTimersByTimeAsync(100)
    await first
    await vi.advanceTimersByTimeAsync(250)
    controller.abort()
    const remaining = collect(frames)
    await vi.runAllTimersAsync()
    expect(await remaining).toHaveLength(3)
  })
})

class FakeRealtimeSocket {
  static readonly OPEN = 1
  static instance: FakeRealtimeSocket
  readyState = 0
  sent: Array<{ type: string }> = []
  onopen?: () => void
  onmessage?: (event: { data: string }) => void
  onclose?: () => void
  onerror?: () => void

  constructor(readonly url: string) {
    FakeRealtimeSocket.instance = this
    queueMicrotask(() => this.open())
  }

  open(): void {
    this.readyState = 1
    this.onopen?.()
  }

  send(data: string): void {
    const message = JSON.parse(data) as { type: string }
    this.sent.push(message)
    if (message.type === 'input_audio_buffer.commit')
      this.commit()
  }

  commit(): void {
    this.emit(
      { type: 'input_audio_buffer.committed', item_id: 'a' },
      { type: 'conversation.item.input_audio_transcription.delta', item_id: 'a', delta: 'Hello' },
      { type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: 'Hello world.' },
    )
  }

  emit(...events: object[]): void {
    for (const event of events) {
      this.onmessage?.({
        data: JSON.stringify(event),
      })
    }
  }

  close(): void {}
}

function onCommit(respond: (socket: FakeRealtimeSocket) => void): void {
  vi.stubGlobal('WebSocket', class extends FakeRealtimeSocket {
    override commit(): void {
      respond(this)
    }
  })
}

function emptyTranscript(socket: FakeRealtimeSocket): void {
  socket.emit(
    { type: 'input_audio_buffer.committed', item_id: 'a' },
    { type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: '' },
  )
}

describe('createDictateCommand', () => {
  const engineSetting = 'universalChatProvider.dictation.engine'
  const debugSetting = 'universalChatProvider.debugDictation'
  const tempDirectory = useTempDirectories()

  beforeEach(() => {
    resetVSCodeMock()
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', FakeRealtimeSocket)
    vscodeMock.secrets.set(SECRET_KEY, 'key')
    vscodeMock.settings.set(engineSetting, 'gpt-transcribe')
    for (const kind of ['Started', 'Stopped'])
      vscodeMock.settings.set(`accessibility.signals.voiceRecording${kind}`, { sound: 'off' })
  })

  function setup(options: Parameters<typeof createExtensionContext>[0] = {}) {
    const context = {
      ...createExtensionContext(options),
      extensionPath: '/ext',
    }
    const connection = {
      baseUrl: () => 'http://localhost:1',
      ensureReady: vi.fn(),
      refreshCodexCredentials: vi.fn(async () => true),
    }
    const output = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }
    const command = createDictateCommand(context, async () => [codex], connection, output as unknown as LogOutputChannel)
    onTestFinished(() => {
      for (const item of command.disposables)
        item.dispose()
    })
    return {
      run: command.run,
      connection,
      output,
      button: vscodeMock.statusBarItems[0]!.item,
    }
  }

  async function dictate(run: () => Promise<void>, ms: number): Promise<void> {
    const recording = run()
    await vi.advanceTimersByTimeAsync(ms)
    await run()
    await vi.advanceTimersByTimeAsync(100)
    await recording
  }

  function typed() {
    return commands.executeCommand.mock.calls.filter(([id]) => id === 'type')
  }

  it('warns about an unplugged microphone and offers another one when it hears only silence', async () => {
    vscodeMock.settings.set('universalChatProvider.dictation.microphone', 'USB Mic')
    fakeMicrophone(() => 0, ['Built-in'])
    onCommit(emptyTranscript)
    window.showWarningMessage.mockResolvedValueOnce('Select Microphone')
    const { run, output } = setup()
    await dictate(run, 3500)
    await vi.advanceTimersByTimeAsync(0)

    expect(output.warn).toHaveBeenCalledWith('Microphone "USB Mic" isn\'t connected; using the system default.')
    expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('heard only silence from USB Mic'), 'Select Microphone')
    expect(window.showQuickPick).toHaveBeenCalledWith(
      [
        { label: 'System Default', name: '' },
        { label: 'Built-in', name: 'Built-in' },
      ],
      { title: 'Dictation Microphone' },
    )
    expect(typed()).toEqual([])
  })

  it('ends a short accidental recording quietly', async () => {
    vscodeMock.settings.set('universalChatProvider.dictation.microphone', 'Built-in')
    fakeMicrophone(() => 0, ['Built-in'])
    onCommit(emptyTranscript)
    const { run, output, button } = setup()
    await dictate(run, 500)

    expect(output.warn).not.toHaveBeenCalled()
    expect(window.showWarningMessage).not.toHaveBeenCalled()
    expect(window.showInformationMessage).not.toHaveBeenCalled()
    expect(button.text).toBe('$(mic)')
  })

  it('says so when it heard sound but recognized no speech', async () => {
    fakeMicrophone(() => 100)
    onCommit(emptyTranscript)
    const { run } = setup()
    await dictate(run, 150)

    expect(window.showInformationMessage).toHaveBeenCalledWith('Dictation didn\'t recognize any speech.')
    expect(typed()).toEqual([])
  })

  it('shows the error when the microphone cannot be opened', async () => {
    fakeMicrophone(() => 0, [], 1)
    const { run, output, button } = setup()
    await run()

    const message = 'Dictation failed: Couldn\'t open the microphone (recorder status 1). Check that VS Code may use the microphone.'
    expect(output.error).toHaveBeenCalledWith(message)
    expect(window.showErrorMessage).toHaveBeenCalledWith(message)
    expect(button.text).toBe('$(mic)')
  })

  it('opens the engine picker instead of recording while dictation is off', async () => {
    vscodeMock.settings.delete(engineSetting)
    const openMicrophone = fakeMicrophone(() => 100)
    const { run } = setup()
    await run()

    expect(window.showQuickPick).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ id: 'gpt-transcribe' }),
    ]), expect.objectContaining({ title: 'Dictation Engine' }))
    expect(openMicrophone).not.toHaveBeenCalled()
  })

  it('asks to connect first when no API key is stored', async () => {
    vscodeMock.secrets.clear()
    const openMicrophone = fakeMicrophone(() => 100)
    const { run } = setup()
    await run()

    expect(window.showWarningMessage).toHaveBeenCalledWith('Connect Universal Chat Provider before using dictation.')
    expect(openMicrophone).not.toHaveBeenCalled()
  })

  it('plays the start and stop sounds and logs when they cannot play', async () => {
    vscodeMock.settings.delete('accessibility.signals.voiceRecordingStarted')
    vscodeMock.settings.delete('accessibility.signals.voiceRecordingStopped')
    onPlatform('darwin')
    failingExecFile()
    fakeMicrophone(() => 100)
    const { run, output } = setup()
    await dictate(run, 150)

    expect(execFile.mock.calls.map(([, args]) => (args as string[])[0])).toEqual([
      join('/ext', 'media', 'voiceRecordingStarted.wav'),
      join('/ext', 'media', 'voiceRecordingStopped.wav'),
    ])
    expect(output.warn).toHaveBeenCalledWith('Dictation sound couldn\'t play: afplay failed')
  })

  it('blinks the mic after dictation is turned on until the user starts dictating', async () => {
    vscodeMock.settings.delete(engineSetting)
    fakeMicrophone(() => 100)
    const { run, button } = setup()
    vscodeMock.settings.set(engineSetting, 'gpt-transcribe')
    workspace.onDidChangeConfiguration.mock.calls[0]![0]({
      affectsConfiguration: key => key === engineSetting,
    })

    await vi.advanceTimersByTimeAsync(500)
    expect(button.text).toBe('$(mic-filled) Dictate')
    expect(button.backgroundColor).toEqual(new ThemeColor('statusBarItem.warningBackground'))
    await vi.advanceTimersByTimeAsync(500)
    expect(button.backgroundColor).toBeUndefined()

    const recording = run()
    await vi.advanceTimersByTimeAsync(1000)
    expect(button.text).toBe('$(debug-stop) Dictating')
    await run()
    await vi.advanceTimersByTimeAsync(100)
    await recording
    await vi.advanceTimersByTimeAsync(1000)
    expect(button.text).toBe('$(mic)')
  })

  it('stops blinking on its own after a while', async () => {
    vscodeMock.settings.delete(engineSetting)
    const { button } = setup()
    vscodeMock.settings.set(engineSetting, 'gpt-transcribe')
    const [notify] = workspace.onDidChangeConfiguration.mock.calls[0]!
    notify({
      affectsConfiguration: () => false,
    })
    expect(button.show).not.toHaveBeenCalled()
    notify({
      affectsConfiguration: key => key === engineSetting,
    })

    await vi.advanceTimersByTimeAsync(15_000)
    expect(button.text).toBe('$(mic-filled) Dictate')
    await vi.advanceTimersByTimeAsync(500)
    expect(button.text).toBe('$(mic)')
  })

  it('only saves opted-in dictation, pairing the microphone frames with the returned text', async () => {
    const storage = await tempDirectory('ucp-dictation-')
    const { run } = setup({ globalStoragePath: storage })
    fakeMicrophone(frame => 100 + frame)
    await dictate(run, 150)
    expect(await readdir(storage)).toEqual([])

    vscodeMock.settings.set(debugSetting, true)
    await dictate(run, 150)
    const directory = join(storage, 'dictation-recordings')
    const files = await readdir(directory)
    expect(files).toHaveLength(2)
    const file = join(directory, files.find(name => name.endsWith('.wav'))!)
    const wav = await readFile(file)
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE')
    expect(wav.readUInt32LE(24)).toBe(16000)
    expect(wav.readUInt32LE(40)).toBe(6400)
    expect(wav.readInt16LE(44)).toBe(102)
    expect(wav.readInt16LE(wav.length - 2)).toBe(103)
    expect(await readFile(file.replace(/\.wav$/, '.txt'), 'utf8')).toBe('Hello world.')
  })

  it('expires only seven-day-old recordings even after debug is switched off', async () => {
    const storage = await tempDirectory('ucp-dictation-')
    const { run, output } = setup({ globalStoragePath: storage })
    const directory = join(storage, 'dictation-recordings')
    fakeMicrophone(() => 100)
    vscodeMock.settings.set(debugSetting, true)
    await dictate(run, 150)
    vi.setSystemTime(Date.now() + 7 * 24 * 60 * 60 * 1000 - 1000)
    await dictate(run, 150)
    const files = (await readdir(directory)).sort()
    expect(files).toHaveLength(4)
    await writeFile(join(directory, 'other.wav'), '')
    vscodeMock.settings.set(debugSetting, false)
    const cleanup = startRecordingCleanup(storage, output as unknown as LogOutputChannel)
    onTestFinished(() => {
      cleanup.dispose()
    })
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    await vi.waitFor(async () => expect((await readdir(directory)).sort()).toEqual([
      ...files.slice(2),
      'other.wav',
    ]))
  })

  it('keeps captured audio on transcription errors and still inserts text if saving fails', async () => {
    const storage = await tempDirectory('ucp-dictation-')
    const { run } = setup({ globalStoragePath: storage })
    fakeMicrophone(() => 100)
    vscodeMock.settings.set(debugSetting, true)
    onCommit(socket => socket.emit({
      type: 'error',
      error: { message: 'Rate limited.' },
    }))
    await dictate(run, 150)
    const directory = join(storage, 'dictation-recordings')
    const files = await readdir(directory)
    expect(files).toEqual([
      expect.stringMatching(/\.wav$/),
    ])

    vi.stubGlobal('WebSocket', FakeRealtimeSocket)
    const blocked = setup({
      globalStoragePath: join(directory, files[0]!),
    })
    await dictate(blocked.run, 150)
    expect(blocked.output.warn).toHaveBeenCalledWith(expect.stringContaining('Could not save dictation recording'))
    expect(typed()).toHaveLength(1)
    expect(commands.executeCommand).toHaveBeenCalledWith('type', { text: 'Hello world. ' })
  })

  it('sends selected languages and merges personal terms with trusted workspace hints', async () => {
    const key = 'universalChatProvider.dictation.vocabulary'
    vscodeMock.settings.set('universalChatProvider.dictation.languages', ['EN', 'de', 'en'])
    vscodeMock.settings.set(key, [
      ' Copilot ',
      'CLIProxyAPI',
      '',
      '<invalid>',
    ])
    workspace.workspaceSettings.set(key, ['copilot', 'UCP'])
    workspace.name = 'Universal Chat Provider'
    fakeMicrophone(() => 100)
    const { run } = setup()
    await dictate(run, 150)
    const transcription = 'session.audio.input.transcription'
    expect(FakeRealtimeSocket.instance.sent[0]).toHaveProperty(`${transcription}.languages`, ['en', 'de'])
    expect(FakeRealtimeSocket.instance.sent[0]).not.toHaveProperty(`${transcription}.language`)
    expect(FakeRealtimeSocket.instance.sent[0]).toHaveProperty(`${transcription}.keywords`, [
      'Copilot',
      'CLIProxyAPI',
      'UCP',
      'Universal Chat Provider',
    ])

    workspace.isTrusted = false
    vscodeMock.settings.set('universalChatProvider.dictation.languages', ['auto'])
    await dictate(run, 150)
    expect(FakeRealtimeSocket.instance.sent[0]).not.toHaveProperty(`${transcription}.languages`)
    expect(FakeRealtimeSocket.instance.sent[0]).toHaveProperty(`${transcription}.keywords`, ['Copilot', 'CLIProxyAPI'])
  })

  it('stops dictation, inserts the transcript at the chat cursor, and returns to idle', async () => {
    fakeMicrophone(() => 100)
    const { run, button } = setup()
    const recording = run()
    await vi.advanceTimersByTimeAsync(150)
    expect(button.tooltip).toBe('Stop dictation')
    await run()
    expect(button.tooltip).toBe('Transcribing…')
    await vi.advanceTimersByTimeAsync(100)
    await recording

    expect(commands.executeCommand.mock.calls.filter(([id]) => id !== 'setContext')).toEqual([
      ['workbench.action.chat.open'],
      ['workbench.action.chat.focusInput'],
      [
        'type',
        { text: 'Hello world. ' },
      ],
    ])
    expect(commands.executeCommand).toHaveBeenLastCalledWith('setContext', 'universalChatProvider.dictation', 'idle')
  })

  it('restores the built-in mic when the selected engine is disabled', async () => {
    vscodeMock.settings.delete(engineSetting)
    const { run, button } = setup()
    const notify = () => workspace.onDidChangeConfiguration.mock.calls[0]![0]({
      affectsConfiguration: key => key === engineSetting,
    })
    window.showQuickPick.mockResolvedValueOnce({ id: 'gpt-transcribe' })
    window.showInformationMessage.mockResolvedValueOnce('Hide')
    expect(button.hide).toHaveBeenCalledOnce()
    await run()
    expect(vscodeMock.settings.get(engineSetting)).toBe('gpt-transcribe')
    notify()
    expect(button.show).toHaveBeenCalledOnce()
    expect(vscodeMock.settings.get('dictation.showButton')).toBe(false)

    vscodeMock.settings.set(engineSetting, '')
    notify()
    expect(button.hide).toHaveBeenCalledTimes(2)
    expect(vscodeMock.settings.get('dictation.showButton')).toBeUndefined()
  })

  it('refreshes an expired token and replays the same audio without recording or inserting twice', async () => {
    class ExpireOnCommit extends FakeRealtimeSocket {
      override send(data: string): void {
        if ((JSON.parse(data) as { type: string }).type === 'input_audio_buffer.commit') {
          this.onmessage?.({
            data: JSON.stringify({
              type: 'error',
              error: { code: 'token_expired' },
            }),
          })
          return
        }
        super.send(data)
      }
    }
    vi.stubGlobal('WebSocket', ExpireOnCommit)
    const openMicrophone = fakeMicrophone(frame => 100 + frame)
    const { run, connection } = setup()
    connection.refreshCodexCredentials.mockImplementationOnce(async () => {
      vi.stubGlobal('WebSocket', FakeRealtimeSocket)
      return true
    })
    const recording = run()
    await vi.advanceTimersByTimeAsync(150)
    const original = FakeRealtimeSocket.instance
    await run()
    await vi.advanceTimersByTimeAsync(100)
    await recording

    const audio = (socket: FakeRealtimeSocket) => socket.sent.filter(message => message.type === 'input_audio_buffer.append')
    expect(connection.refreshCodexCredentials).toHaveBeenCalledOnce()
    expect(openMicrophone).toHaveBeenCalledOnce()
    expect(audio(original)).toHaveLength(2)
    expect(audio(FakeRealtimeSocket.instance)).toEqual(audio(original))
    expect(commands.executeCommand.mock.calls.filter(([id]) => id === 'type')).toEqual([
      [
        'type',
        { text: 'Hello world. ' },
      ],
    ])
  })
})

describe('transcribeLive', () => {
  it('streams audio and resolves with the completed transcript', async () => {
    vi.stubGlobal('WebSocket', FakeRealtimeSocket)
    async function* frames(): AsyncGenerator<Int16Array> {
      yield new Int16Array(1600)
    }
    const text = await transcribeLive('http://127.0.0.1:1', 'key', 'gpt-transcribe', frames())

    expect(text).toBe('Hello world.')
    expect(FakeRealtimeSocket.instance.url).toBe('ws://127.0.0.1:1/v1/realtime?model=gpt-realtime')
    expect(FakeRealtimeSocket.instance.sent.map(message => message.type)).toEqual(['session.update', 'input_audio_buffer.append', 'input_audio_buffer.commit'])
  })

  it('keeps the single language hint for custom engines without keyword support', async () => {
    vi.stubGlobal('WebSocket', FakeRealtimeSocket)
    await transcribeLive('http://127.0.0.1:1', 'key', 'whisper-1', [], ['en', 'de'], ['Copilot'])
    const update = FakeRealtimeSocket.instance.sent[0]
    expect(update).toHaveProperty('session.audio.input.transcription.language', 'en')
    expect(update).not.toHaveProperty('session.audio.input.transcription.languages')
    expect(update).not.toHaveProperty('session.audio.input.transcription.keywords')
  })

  it('marks an expired-token error so dictation can refresh and retry', async () => {
    class ExpiredSocket extends FakeRealtimeSocket {
      override send(): void {
        this.onmessage?.({
          data: JSON.stringify({
            type: 'error',
            error: { code: 'token_expired', message: 'Token expired.' },
          }),
        })
      }
    }
    vi.stubGlobal('WebSocket', ExpiredSocket)

    const transcribing = transcribeLive('http://127.0.0.1:1', 'key', 'gpt-transcribe', [
      new Int16Array(1600),
    ])
    await expect(transcribing).rejects.toMatchObject({ message: 'Token expired.', cause: 'token_expired' })
  })

  const transcribe = async () => transcribeLive('http://127.0.0.1:1', 'key', 'gpt-transcribe', [
    new Int16Array(1600),
  ], ['de'])

  it('returns an empty transcript when nothing was recorded', async () => {
    onCommit(socket => socket.emit({
      type: 'error',
      error: { code: 'input_audio_buffer_commit_empty' },
    }))
    expect(await transcribe()).toBe('')
  })

  it('surfaces realtime errors', async () => {
    onCommit(socket => socket.emit({
      type: 'error',
      error: { message: 'Rate limited.' },
    }))
    await expect(transcribe()).rejects.toThrow('Rate limited.')
  })

  it('fails when the connection closes before the transcript is complete', async () => {
    onCommit((socket) => {
      socket.emit({ type: 'input_audio_buffer.committed', item_id: 'a' }, { type: 'session.updated' }, { type: 'malformed', item_id: 7 })
      socket.onclose?.()
    })
    await expect(transcribe()).rejects.toThrow('The realtime connection closed before the transcript was complete.')
  })

  it('fails when it cannot connect', async () => {
    vi.stubGlobal('WebSocket', class extends FakeRealtimeSocket {
      override open(): void {
        this.onerror?.()
      }
    })
    await expect(transcribe()).rejects.toThrow('Couldn\'t connect to the CLIProxyAPI realtime endpoint.')
  })

  it('gives up waiting for the final transcript', async () => {
    vi.useFakeTimers()
    onCommit(() => {})
    const transcribing = expect(transcribe()).rejects.toThrow('Timed out waiting for the final transcript.')
    await vi.advanceTimersByTimeAsync(15_000)
    await transcribing
    expect(FakeRealtimeSocket.instance.sent[0]).toHaveProperty('session.audio.input.transcription.languages', ['de'])
  })
})
