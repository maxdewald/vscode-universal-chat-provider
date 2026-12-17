import type { Disposable, LogOutputChannel } from 'vscode'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { errorMessage } from '@src/shared/errors'

const DIRECTORY = 'dictation-recordings'
const HOUR = 60 * 60 * 1000
const RECORDING = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[a-f0-9]{8}\.(?:wav|txt)$/

function timestamp(time: number): string {
  return new Date(time).toISOString().replaceAll(':', '-')
}

function monoWav(frames: Int16Array[], sampleRate: number): Buffer {
  const size = frames.reduce((bytes, frame) => bytes + frame.byteLength, 0)
  const header = Buffer.alloc(44)
  header.write('RIFF')
  header.writeUInt32LE(36 + size, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(size, 40)
  return Buffer.concat([
    header,
    ...frames.map(frame => Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength)),
  ])
}

export async function saveRecording(storage: string, frames: Int16Array[], sampleRate: number, transcript: string | undefined): Promise<string> {
  const directory = join(storage, DIRECTORY)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const base = join(directory, `${timestamp(Date.now())}-${randomUUID().slice(0, 8)}`)
  const options = { flag: 'wx', mode: 0o600 }
  await writeFile(`${base}.wav`, monoWav(frames, sampleRate), options)
  if (transcript !== undefined)
    await writeFile(`${base}.txt`, transcript, options)
  return `${base}.wav`
}

export function startRecordingCleanup(storage: string, output: LogOutputChannel): Disposable {
  const directory = join(storage, DIRECTORY)
  const clean = async (): Promise<void> => {
    const cutoff = timestamp(Date.now() - 7 * 24 * HOUR)
    const entries = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT')
        output.warn(`Could not list dictation recordings: ${errorMessage(error)}`)
      return []
    })
    for (const entry of entries) {
      if (entry.isFile() && RECORDING.test(entry.name) && entry.name.slice(0, cutoff.length) <= cutoff)
        await rm(join(directory, entry.name), { force: true }).catch(error => output.warn(`Could not delete dictation recording: ${errorMessage(error)}`))
    }
  }
  void clean()
  const timer = setInterval(() => void clean(), HOUR)
  return {
    dispose: () => clearInterval(timer),
  }
}
