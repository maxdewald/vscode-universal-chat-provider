import type { ManagedPaths } from '@src/cliproxy/managed/config'
import type { ChildProcess } from 'node:child_process'
import type { OutputChannel } from 'vscode'
import { spawn } from 'node:child_process'
import { closeSync, openSync, rmSync } from 'node:fs'
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { acquireBinary, readInstalledVersion } from '@src/cliproxy/managed/binary'
import { DEFAULT_PORT } from '@src/cliproxy/managed/config'
import { claimRequestLease, hasActiveRequestLeases, readServerPid, removeServerPid, withOperationLock, writeServerPid } from '@src/cliproxy/managed/leases'
import { agyServerEnv } from '@src/cliproxy/providers/antigravity/plugin'
import { errorMessage } from '@src/shared/errors'
import { kyFetch } from '@src/shared/kyFetch'
import getPort from 'get-port'
import { sleep } from 'moderndash'

const HEALTH_TIMEOUT_MS = 1500
const RESTART_RETRIES = 2
const STARTUP_TIMEOUT_MS = 20_000
const STARTUP_POLL_MS = 300

export interface ServerDeps {
  paths: ManagedPaths
  output: OutputChannel
  host: string
  requestedVersion: () => string
  getPort: () => number | undefined
  setPort: (port: number) => void | Thenable<void>
  writeConfig: (port: number) => Promise<void>
  inspectServer?: (baseUrl: string) => Promise<string | undefined | false>
  onUnexpectedExit?: () => void
}

export interface RunningServer {
  baseUrl: string
  port: number
  version?: string
}

export type RestartReason = 'manual command' | 'proxy configuration changed' | 'binary update'

export class ManagedServer {
  private child: ChildProcess | undefined
  private adopted = false
  private port: number | undefined
  private version: string | undefined
  private startPromise: Promise<RunningServer> | undefined

  constructor(private readonly deps: ServerDeps) {}

  baseUrl(): string | undefined {
    return this.port === undefined ? undefined : `http://${this.deps.host}:${this.port}`
  }

  installedVersion(): string | undefined {
    return this.version
  }

  async downloadBinary(requestedVersion: string): Promise<string> {
    return withOperationLock(this.deps.paths.operationLockPath, async () => {
      const { version } = await acquireBinary({
        binDir: this.deps.paths.binDir,
        requestedVersion,
        output: this.deps.output,
      })
      if (version !== this.version)
        await writeFile(join(this.deps.paths.root, 'pending-version'), version)
      return version
    })
  }

  async rewriteConfig(): Promise<void> {
    if (this.port !== undefined)
      await this.deps.writeConfig(this.port)
  }

  async acquireRequest(): Promise<() => void> {
    return withOperationLock(this.deps.paths.operationLockPath, async () => claimRequestLease(this.deps.paths.requestLeaseDir))
  }

  async queueConfigRestart(): Promise<void> {
    await writeFile(this.pendingRestartPath(), '')
  }

  async restartPendingWhenIdle(): Promise<RestartReason | undefined> {
    return withOperationLock(this.deps.paths.operationLockPath, async () => {
      const pendingVersion = await this.pendingVersion()
      const configChanged = await access(this.pendingRestartPath()).then(() => true, () => false)
      if ((pendingVersion === undefined && !configChanged) || hasActiveRequestLeases(this.deps.paths.requestLeaseDir))
        return undefined
      const reason: RestartReason = pendingVersion === undefined ? 'proxy configuration changed' : 'binary update'
      this.deps.output.appendLine(`Restarting managed CLIProxyAPI (reason: ${reason}).`)
      const version = pendingVersion ?? this.version ?? await readInstalledVersion(this.deps.paths.binDir) ?? this.deps.requestedVersion()
      await this.restartUnlocked(undefined, version)
      return reason
    })
  }

  async ensureRunning(signal?: AbortSignal): Promise<RunningServer> {
    if (this.startPromise !== undefined)
      return this.startPromise
    if (this.port !== undefined && (this.adopted || (this.child !== undefined && this.child.exitCode === null)))
      return { baseUrl: this.baseUrl()!, port: this.port, ...(this.version !== undefined ? { version: this.version } : {}) }

    this.startPromise = withOperationLock(this.deps.paths.operationLockPath, async () => this.start(signal)).finally(() => {
      this.startPromise = undefined
    })
    return this.startPromise
  }

  async restart(reason: RestartReason, signal?: AbortSignal, requestedVersion?: string): Promise<RunningServer> {
    this.deps.output.appendLine(`Restarting managed CLIProxyAPI (reason: ${reason}).`)
    const starting = this.startPromise
    if (starting !== undefined) {
      try {
        await starting
      }
      catch {}
    }
    const version = requestedVersion ?? await this.pendingVersion() ?? this.version ?? await readInstalledVersion(this.deps.paths.binDir)
    this.startPromise = withOperationLock(this.deps.paths.operationLockPath, async () => {
      return this.restartUnlocked(signal, version ?? this.deps.requestedVersion())
    }).finally(() => {
      this.startPromise = undefined
    })
    return this.startPromise
  }

  async stop(): Promise<void> {
    await withOperationLock(this.deps.paths.operationLockPath, async () => this.stopUnlocked())
  }

  private async restartUnlocked(signal: AbortSignal | undefined, version: string): Promise<RunningServer> {
    for (let retry = 0; ; retry++) {
      try {
        await this.stopUnlocked()
        const running = await this.start(signal, version)
        await rm(this.pendingRestartPath(), { force: true })
        return running
      }
      catch (error) {
        if (signal?.aborted || retry >= RESTART_RETRIES)
          throw error
        this.deps.output.appendLine(`Managed CLIProxyAPI restart attempt ${retry + 1} failed: ${errorMessage(error)} Retrying.`)
      }
    }
  }

  private pendingRestartPath(): string {
    return join(this.deps.paths.root, 'pending-restart')
  }

  private async pendingVersion(): Promise<string | undefined> {
    return readFile(join(this.deps.paths.root, 'pending-version'), 'utf8').then(value => value.trim() || undefined, () => undefined)
  }

  private async stopUnlocked(): Promise<void> {
    const child = this.child
    const adopted = this.adopted
    const port = this.port
    this.child = undefined
    this.adopted = false
    this.port = undefined
    if (child !== undefined && child.exitCode === null) {
      child.kill()
      if (port !== undefined)
        await waitForStop(this.deps.host, port)
      if (child.pid !== undefined)
        removeServerPid(this.deps.paths.pidPath, child.pid)
      this.deps.output.appendLine('Stopped the managed CLIProxyAPI server.')
    }
    else if (adopted) {
      const pid = readServerPid(this.deps.paths.pidPath)
      if (pid === undefined)
        throw new Error('Could not restart the shared CLIProxyAPI server because its process ID is unavailable.')
      try {
        process.kill(pid)
      }
      catch (error) {
        throw new Error(`Could not stop the shared CLIProxyAPI server: ${(error as Error).message}`)
      }
      if (port !== undefined)
        await waitForStop(this.deps.host, port)
      removeServerPid(this.deps.paths.pidPath, pid)
      this.deps.output.appendLine('Stopped the shared managed CLIProxyAPI server.')
    }
  }

  dispose(): void {
    this.child?.removeAllListeners()
    this.child = undefined
  }

  shutdown(): void {
    const child = this.child
    this.child = undefined
    this.adopted = false
    this.port = undefined
    if (child !== undefined && child.exitCode === null) {
      child.kill()
    }
    else {
      const pid = readServerPid(this.deps.paths.pidPath)
      if (pid !== undefined) {
        try {
          process.kill(pid)
        }
        catch {}
      }
    }
    rmSync(this.deps.paths.pidPath, { force: true })
  }

  private async start(signal?: AbortSignal, requestedVersion: string = this.deps.requestedVersion()): Promise<RunningServer> {
    const pendingVersionPath = join(this.deps.paths.root, 'pending-version')
    requestedVersion = await this.pendingVersion() ?? requestedVersion
    const preferred = this.deps.getPort() ?? DEFAULT_PORT
    const preferredBase = `http://${this.deps.host}:${preferred}`
    if (await isHealthy(this.deps.host, preferred, signal)) {
      const inspected = this.deps.inspectServer === undefined ? undefined : await this.deps.inspectServer(preferredBase)
      if (inspected !== false) {
        this.adopted = true
        this.port = preferred
        this.version = inspected ?? await readInstalledVersion(this.deps.paths.binDir)
        await this.deps.writeConfig(preferred)
        this.deps.output.appendLine(`Adopted a healthy CLIProxyAPI server on port ${preferred}.`)
        return { baseUrl: preferredBase, port: preferred, ...(this.version !== undefined ? { version: this.version } : {}) }
      }
      this.deps.output.appendLine(`Port ${preferred} is held by another CLIProxyAPI; starting a separate managed server.`)
    }

    const { binaryPath, version } = await acquireBinary({
      binDir: this.deps.paths.binDir,
      requestedVersion,
      output: this.deps.output,
      ...(signal ? { signal } : {}),
    })
    this.version = version

    const port = await getPort({ port: preferred, host: this.deps.host })
    await this.spawnServer(binaryPath, port)
    await waitForHealthz(this.deps.host, port, signal)
    this.adopted = false
    this.port = port
    await this.deps.setPort(port)
    await rm(pendingVersionPath, { force: true })
    this.deps.output.appendLine(`CLIProxyAPI ${version} is running on port ${port}.`)
    return { baseUrl: this.baseUrl()!, port, version }
  }

  private async spawnServer(binaryPath: string, port: number): Promise<void> {
    await mkdir(this.deps.paths.authDir, { recursive: true })
    await this.deps.writeConfig(port)
    const env = { ...process.env, ...await agyServerEnv(this.deps.paths.root) }
    const logFd = openSync(this.deps.paths.logPath, 'a')
    try {
      const child = spawn(binaryPath, ['--config', this.deps.paths.configPath], {
        cwd: this.deps.paths.root,
        env,
        detached: true,
        stdio: ['ignore', logFd, logFd],
      })
      this.child = child
      if (child.pid !== undefined)
        writeServerPid(this.deps.paths.pidPath, child.pid)
      child.unref()
      child.on('exit', (code, sig) => {
        if (this.child === child) {
          this.child = undefined
          this.port = undefined
          this.deps.output.appendLine(`CLIProxyAPI exited unexpectedly (code=${code ?? 'null'}, signal=${sig ?? 'null'}); it will restart on next use.`)
          this.deps.onUnexpectedExit?.()
        }
      })
      child.on('error', (error) => {
        this.deps.output.appendLine(`CLIProxyAPI process error on port ${port}: ${error.message}`)
      })
    }
    finally {
      closeSync(logFd)
    }
  }
}

async function isHealthy(host: string, port: number, signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await kyFetch.get(`http://${host}:${port}/healthz`, {
      timeout: HEALTH_TIMEOUT_MS,
      retry: 0,
      throwHttpErrors: false,
      signal: signal ?? null,
    })
    return response.ok
  }
  catch {
    return false
  }
}

async function waitForHealthz(host: string, port: number, signal?: AbortSignal): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (signal?.aborted)
      throw new Error('Cancelled while waiting for CLIProxyAPI to start.')
    if (await isHealthy(host, port, signal))
      return
    await sleep(STARTUP_POLL_MS)
  }
  throw new Error(`CLIProxyAPI did not become healthy on port ${port} within ${STARTUP_TIMEOUT_MS / 1000}s.`)
}

async function waitForStop(host: string, port: number): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (!(await isHealthy(host, port)))
      return
    await sleep(STARTUP_POLL_MS)
  }
  throw new Error(`CLIProxyAPI did not stop on port ${port} within ${STARTUP_TIMEOUT_MS / 1000}s.`)
}
