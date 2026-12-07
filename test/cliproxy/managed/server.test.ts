import type { ManagedPaths } from '@src/cliproxy/managed/config'
import type { ChildProcess } from 'node:child_process'
import type { OutputChannel } from 'vscode'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { resolveAsset } from '@src/cliproxy/managed/binary'
import { managedPaths } from '@src/cliproxy/managed/config'
import { ManagedServer } from '@src/cliproxy/managed/server'
import { agyDirectories } from '@src/cliproxy/providers/antigravity/plugin'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTempDirectories } from '../../support/temp'

const spawn = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ spawn }))

const makeTempDirectory = useTempDirectories()

describe('managed server lifecycle', () => {
  let root: string
  let paths: ManagedPaths
  let healthy: boolean
  const output = {
    appendLine: vi.fn(),
  }

  beforeEach(async () => {
    root = await makeTempDirectory('ucp-server-')
    paths = managedPaths(root)
    healthy = false
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, {
      status: healthy ? 200 : 503,
    })))
  })

  it('starts the binary once, logs process errors, and restarts it after an unexpected exit', async () => {
    await installBinary()
    const onUnexpectedExit = vi.fn()
    const writeConfig = vi.fn()
    const server = createServer({ onUnexpectedExit, writeConfig })
    const child = runningChild()

    await Promise.all([
      server.ensureRunning(),
      server.ensureRunning(),
    ])
    await server.ensureRunning()

    const port = writeConfig.mock.calls[0]![0] as number
    expect(spawn).toHaveBeenCalledOnce()
    expect(server.baseUrl()).toBe(`http://127.0.0.1:${port}`)
    expect(server.installedVersion()).toBe('8.0.3')
    expect(await readFile(paths.pidPath, 'utf8')).toBe(String(child.pid))

    child.emit('error', new Error('spawn EACCES'))
    child.emit('exit', null, 'SIGKILL')

    expect(output.appendLine).toHaveBeenCalledWith(`CLIProxyAPI process error on port ${port}: spawn EACCES`)
    expect(output.appendLine).toHaveBeenCalledWith('CLIProxyAPI exited unexpectedly (code=null, signal=SIGKILL); it will restart on next use.')
    expect(onUnexpectedExit).toHaveBeenCalledOnce()
    expect(server.baseUrl()).toBeUndefined()

    healthy = false
    const restarted = runningChild()
    await server.ensureRunning()
    await server.stop()

    expect(spawn).toHaveBeenCalledTimes(2)
    expect(restarted.kill).toHaveBeenCalledOnce()
    expect(existsSync(paths.pidPath)).toBe(false)
    expect(output.appendLine).toHaveBeenCalledWith('Stopped the managed CLIProxyAPI server.')
  })

  it('fails to start when the spawned server never becomes healthy', async () => {
    await installBinary()
    const { promise: spawned, resolve } = Promise.withResolvers<void>()
    spawn.mockImplementationOnce(() => {
      vi.useFakeTimers()
      resolve()
      return Object.assign(new EventEmitter(), {
        pid: 4243,
        exitCode: null,
        unref: vi.fn(),
      })
    })
    const server = createServer()

    const starting = expect(server.ensureRunning()).rejects.toThrow(/did not become healthy on port \d+ within 20s/)
    await spawned
    await vi.advanceTimersByTimeAsync(21_000)

    await starting
    expect(server.baseUrl()).toBeUndefined()
  })

  it('restarts after an in-flight start fails', async () => {
    healthy = true
    await installBinary()
    runningChild()
    const inspectServer = vi.fn().mockRejectedValueOnce(new Error('inspect failed')).mockResolvedValue(false)
    const server = createServer({ inspectServer })

    const starting = expect(server.ensureRunning()).rejects.toThrow('inspect failed')
    await server.restart('binary update')

    await starting
    expect(spawn).toHaveBeenCalledOnce()
    expect(server.baseUrl()).toBeDefined()
  })

  it('starts a separate server when the preferred port belongs to another CLIProxyAPI', async () => {
    healthy = true
    await installBinary()
    runningChild()
    const server = createServer({
      inspectServer: async () => false,
    })

    await server.ensureRunning()

    expect(output.appendLine).toHaveBeenCalledWith('Port 8317 is held by another CLIProxyAPI; starting a separate managed server.')
    expect(spawn).toHaveBeenCalledOnce()
  })

  it('adopts a healthy server on the preferred port and stops it through its recorded pid', async () => {
    healthy = true
    await mkdir(join(paths.binDir, '8.0.5'), { recursive: true })
    await writeFile(paths.pidPath, '4242')
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      healthy = false
      return true
    })
    await writeFile(paths.configPath, 'server:\n  port: 9000\n')
    const writeConfig = vi.fn()
    const server = createServer({ writeConfig })

    await server.ensureRunning()
    await server.ensureRunning()
    await server.rewriteConfig()

    expect(spawn).not.toHaveBeenCalled()
    expect(server.baseUrl()).toBe('http://127.0.0.1:9000')
    expect(server.installedVersion()).toBe('8.0.5')
    expect(writeConfig.mock.calls).toEqual([
      [9000],
      [9000],
    ])

    await server.stop()

    expect(kill).toHaveBeenCalledWith(4242)
    expect(existsSync(paths.pidPath)).toBe(false)
    expect(output.appendLine).toHaveBeenCalledWith('Stopped the shared managed CLIProxyAPI server.')
  })

  it.each([
    ['its pid is unknown', undefined, 'Could not restart the shared CLIProxyAPI server because its process ID is unavailable.'],
    ['killing it fails', '4242', 'Could not stop the shared CLIProxyAPI server: kill EPERM'],
  ])('refuses to stop an adopted server when %s', async (_, pid, message) => {
    healthy = true
    if (pid !== undefined)
      await writeFile(paths.pidPath, pid)
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw new Error('kill EPERM')
    })
    const server = createServer()
    await server.ensureRunning()

    await expect(server.stop()).rejects.toThrow(message)
  })

  it('kills an owned child on shutdown', async () => {
    await installBinary()
    const child = runningChild()
    const server = createServer()
    await server.ensureRunning()

    server.shutdown()

    expect(child.kill).toHaveBeenCalledOnce()
    expect(server.baseUrl()).toBeUndefined()
    expect(existsSync(paths.pidPath)).toBe(false)
  })

  it('ignores a disposed child and kills its recorded pid on shutdown', async () => {
    await installBinary()
    const child = runningChild()
    const onUnexpectedExit = vi.fn()
    const server = createServer({ onUnexpectedExit })
    await server.ensureRunning()
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw new Error('kill ESRCH')
    })

    server.dispose()
    child.emit('exit', 0, null)
    server.shutdown()

    expect(onUnexpectedExit).not.toHaveBeenCalled()
    expect(child.kill).not.toHaveBeenCalled()
    expect(kill).toHaveBeenCalledWith(child.pid)
    expect(existsSync(paths.pidPath)).toBe(false)
  })

  it('reuses an installed binary and plugin without downloading', async () => {
    await installBinary()
    await mkdir(agyDirectories(root).pluginDir, { recursive: true })
    await writeFile(join(agyDirectories(root).pluginDir, 'version'), '0.4.0')
    const server = createServer()

    expect(await server.downloadBinary('8.0.3')).toBe('8.0.3')
    await server.downloadAgyPlugin('0.4.0')

    expect(fetch).not.toHaveBeenCalled()
    expect(existsSync(paths.operationLockPath)).toBe(false)
  })

  it('recreates the config when restarting the server', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    const writeConfig = vi.fn()
    const appendLine = vi.fn()
    const server = createServer({
      output: { appendLine } as unknown as OutputChannel,
      writeConfig,
      inspectServer: async () => '8.0.3',
    })

    await server.restart('manual command')

    expect(appendLine).toHaveBeenCalledWith('Restarting managed CLIProxyAPI (reason: manual command).')
    expect(writeConfig).toHaveBeenCalledOnce()
    expect(writeConfig).toHaveBeenCalledWith(8317)
  })

  it('retries a restart twice before succeeding', async () => {
    const appendLine = vi.fn()
    const server = createServer({
      output: { appendLine } as unknown as OutputChannel,
    })
    const start = vi.fn()
      .mockRejectedValueOnce(new Error('first failure'))
      .mockRejectedValueOnce(new Error('second failure'))
      .mockResolvedValue(undefined)
    Object.assign(server, { start })

    await server.restart('manual command')

    expect(start).toHaveBeenCalledTimes(3)
    expect(appendLine).toHaveBeenCalledWith('Managed CLIProxyAPI restart attempt 1 failed: first failure Retrying.')
    expect(appendLine).toHaveBeenCalledWith('Managed CLIProxyAPI restart attempt 2 failed: second failure Retrying.')
  })

  it('fails a restart after two retries', async () => {
    const server = createServer()
    const error = new Error('still unavailable')
    const start = vi.fn().mockRejectedValue(error)
    Object.assign(server, { start })

    await expect(server.restart('manual command')).rejects.toBe(error)

    expect(start).toHaveBeenCalledTimes(3)
  })

  it('waits for an owned child to stop answering before completing stop', async () => {
    let healthy = true
    vi.stubGlobal('fetch', vi.fn(async () => healthy
      ? new Response(null, { status: 200 })
      : Promise.reject(new Error('connection refused'))))
    const kill = vi.fn(() => {
      setTimeout(() => {
        healthy = false
      }, 50)
      return true
    })
    const server = createServer()
    Object.assign(server, {
      child: { exitCode: null, kill } as unknown as ChildProcess,
      port: 8317,
    })

    const stopping = server.stop()
    await new Promise(resolve => setTimeout(resolve, 100))

    expect(kill).toHaveBeenCalledOnce()
    await expect(Promise.race([
      stopping.then(() => 'stopped'),
      Promise.resolve('waiting'),
    ])).resolves.toBe('waiting')
    await stopping
  })

  async function installBinary(): Promise<void> {
    const versionDir = join(paths.binDir, '8.0.3')
    await mkdir(versionDir, { recursive: true })
    await writeFile(join(versionDir, resolveAsset(process.platform, process.arch, '8.0.3').binaryName), '')
  }

  function runningChild() {
    const child = Object.assign(new EventEmitter(), {
      pid: 4243,
      exitCode: null,
      unref: vi.fn(),
      kill: vi.fn(() => {
        healthy = false
        return true
      }),
    })
    spawn.mockImplementationOnce(() => {
      healthy = true
      return child
    })
    return child
  }

  function createServer(overrides: Partial<ConstructorParameters<typeof ManagedServer>[0]> = {}): ManagedServer {
    return new ManagedServer({
      paths,
      output: output as unknown as OutputChannel,
      host: '127.0.0.1',
      requestedVersion: () => '8.0.3',
      writeConfig: vi.fn(),
      ...overrides,
    })
  }
})
