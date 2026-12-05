import process from 'node:process'
import { engineChoices, record, transcribeLive, untilLive, upsample16kTo24k } from '@src/extension/dictation'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const gemini = { proxyModelId: 'gemini-3-flash', proxyOwner: 'antigravity' }
const claude = { proxyModelId: 'claude-sonnet-5-5', proxyOwner: 'anthropic' }

describe('engineChoices', () => {
  it('offers None and the Codex transcription models, never Gemini', () => {
    const choices = engineChoices([claude, gemini, { proxyModelId: 'codex/gpt-6-luna', proxyOwner: 'openai' }])
    expect(choices.map(choice => choice.id)).toEqual(['', 'gpt-transcribe', 'gpt-live-transcribe'])
  })

  it('offers only None without a Codex account', () => {
    expect(engineChoices([claude, gemini]).map(choice => choice.id)).toEqual([''])
  })
})

describe('audio helpers', () => {
  it('upsamples 16 kHz to 24 kHz by interpolation', () => {
    expect([...upsample16kTo24k(Int16Array.from([0, 300, 600, 900]))]).toEqual([0, 200, 400, 600, 800, 900])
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

describe('record', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function fakeMicrophone(levels: (frame: number) => number): void {
    let frame = 0
    vi.spyOn(process, 'dlopen').mockImplementation((module) => {
      (module as { exports: object }).exports = {
        init: () => ({ handle: {}, status: 0 }),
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
    fakeMicrophone(frame => frame < 2 || frame >= 7 ? 10 : 500)
    expect(await recordUntilStoppedAfter(350)).toEqual([10, 10, 500, 500, 500, 500, 500, 10, 10])
  })

  it('caps the extra recording when the speech never pauses', async () => {
    fakeMicrophone(frame => frame < 1 ? 10 : 500)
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
    queueMicrotask(() => {
      this.readyState = 1
      this.onopen?.()
    })
  }

  send(data: string): void {
    const message = JSON.parse(data) as { type: string }
    this.sent.push(message)
    if (message.type === 'input_audio_buffer.commit') {
      for (const event of [
        { type: 'input_audio_buffer.committed', item_id: 'a' },
        { type: 'conversation.item.input_audio_transcription.delta', item_id: 'a', delta: 'Hello' },
        { type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: 'Hello world.' },
      ])
        this.onmessage?.({ data: JSON.stringify(event) })
    }
  }

  close(): void {}
}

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

  it('marks an expired-token error so dictation can refresh and retry', async () => {
    class ExpiredSocket extends FakeRealtimeSocket {
      override send(): void {
        this.onmessage?.({ data: JSON.stringify({ type: 'error', error: { code: 'token_expired', message: 'Token expired.' } }) })
      }
    }
    vi.stubGlobal('WebSocket', ExpiredSocket)

    const transcribing = transcribeLive('http://127.0.0.1:1', 'key', 'gpt-transcribe', [new Int16Array(1600)])
    await expect(transcribing).rejects.toMatchObject({ message: 'Token expired.', cause: 'token_expired' })
  })
})
