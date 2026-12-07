import type { OutputChannel } from 'vscode'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { acquireBinary, normalizeVersion, readInstalledVersion, resolveAsset, resolveVersion } from '@src/cliproxy/managed/binary'
import { extractArchive, parseChecksums } from '@src/cliproxy/managed/github-release'
import { zipSync } from 'fflate'
import { createTarGzip } from 'nanotar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTempDirectories } from '../../support/temp'

const makeTempDirectory = useTempDirectories()

describe('binary asset resolution', () => {
  it.each([
    [
      'darwin',
      'arm64',
      { assetName: 'CLIProxyAPI_7.2.5_darwin_aarch64.tar.gz', binaryName: 'cli-proxy-api', isZip: false },
    ],
    [
      'darwin',
      'x64',
      { assetName: 'CLIProxyAPI_7.2.5_darwin_amd64.tar.gz', binaryName: 'cli-proxy-api', isZip: false },
    ],
    [
      'linux',
      'arm64',
      { assetName: 'CLIProxyAPI_7.2.5_linux_aarch64.tar.gz', binaryName: 'cli-proxy-api', isZip: false },
    ],
    [
      'win32',
      'x64',
      { assetName: 'CLIProxyAPI_7.2.5_windows_amd64.zip', binaryName: 'cli-proxy-api.exe', isZip: true },
    ],
  ] as const)('maps %s/%s to the release asset', (platform, arch, expected) => {
    expect(resolveAsset(platform, arch, '7.2.5')).toEqual(expected)
  })

  it('parses checksum lines into a filename map', () => {
    const map = parseChecksums([
      '4cc0acfeb7afc0c37da33a11a16f9beba0dcb7e201be2d2743a3a65d26704a74  CLIProxyAPI_7.2.5_darwin_aarch64.tar.gz',
      '5b9a6930f4826f8a92fbf14ea5b2a7b84016c3a53032573c9593c289defc34a1  CLIProxyAPI_7.2.5_windows_amd64.zip',
      '',
      'garbage line',
    ].join('\n'))

    expect(map.get('CLIProxyAPI_7.2.5_darwin_aarch64.tar.gz'))
      .toBe('4cc0acfeb7afc0c37da33a11a16f9beba0dcb7e201be2d2743a3a65d26704a74')
    expect(map.size).toBe(2)
  })

  it('normalizes versions', () => {
    expect(normalizeVersion('v7.2.5')).toBe('7.2.5')
    expect(normalizeVersion('  7.2.5 ')).toBe('7.2.5')
  })
})

describe('extractArchive', () => {
  let dest: string

  beforeEach(async () => {
    dest = await makeTempDirectory('ucp-extract-')
  })

  const bin = new TextEncoder().encode('#!/bin/sh\necho hi\n')

  it('extracts a tar.gz, preserving nested paths', async () => {
    const archive = await createTarGzip([
      { name: 'cli-proxy-api', data: bin },
      {
        name: 'docs/README.md',
        data: new TextEncoder().encode('readme'),
      },
    ])
    await extractArchive(archive, false, dest)
    expect(new Uint8Array(await readFile(join(dest, 'cli-proxy-api')))).toEqual(bin)
    expect(await readFile(join(dest, 'docs', 'README.md'), 'utf8')).toBe('readme')
  })

  it('extracts a zip', async () => {
    const archive = zipSync({ 'cli-proxy-api.exe': bin })
    await extractArchive(archive, true, dest)
    expect(new Uint8Array(await readFile(join(dest, 'cli-proxy-api.exe')))).toEqual(bin)
  })

  it('rejects path traversal', async () => {
    const archive = zipSync({ '../escape': bin })
    await expect(extractArchive(archive, true, dest)).rejects.toThrow(/unsafe path/)
  })
})

describe('readInstalledVersion', () => {
  let binDir: string

  beforeEach(async () => {
    binDir = await makeTempDirectory('ucp-bin-')
  })

  it('returns undefined when the directory is missing or has no version dirs', async () => {
    expect(await readInstalledVersion(join(binDir, 'absent'))).toBeUndefined()
    await mkdir(join(binDir, 'not-a-version'))
    expect(await readInstalledVersion(binDir)).toBeUndefined()
  })

  it('reports the newest version directory, ignoring non-version entries', async () => {
    await mkdir(join(binDir, '7.2.5'))
    await mkdir(join(binDir, '7.10.0'))
    await mkdir(join(binDir, 'tmp'))
    expect(await readInstalledVersion(binDir)).toBe('7.10.0')
  })
})

describe('resolveVersion', () => {
  it('skips the newest release until its assets are uploaded', async () => {
    const assetName = resolveAsset(process.platform, process.arch, '8.0.38').assetName
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json([
      { tag_name: 'v8.0.39', assets: [] },
      { tag_name: 'v8.0.39-rc1', prerelease: true, assets: [] },
      {
        tag_name: 'v8.0.38',
        assets: [
          { name: 'checksums.txt' },
          { name: assetName },
        ],
      },
    ])))

    expect(await resolveVersion('latest')).toBe('8.0.38')
  })
})

describe('acquireBinary', () => {
  let binDir: string
  const output = {
    appendLine: vi.fn(),
    append: vi.fn(),
  } as unknown as OutputChannel

  beforeEach(async () => {
    binDir = await makeTempDirectory('ucp-bin-')
  })

  async function archiveWith(isZip: boolean, name: string): Promise<Uint8Array> {
    const data = new TextEncoder().encode('new')
    return isZip
      ? zipSync({ [name]: data })
      : createTarGzip([
          { name, data },
        ])
  }

  function stubRelease(assetName: string, archive: Uint8Array): void {
    const checksum = createHash('sha256').update(archive).digest('hex')
    vi.stubGlobal('fetch', vi.fn(async (request: Request) => request.url.endsWith('/checksums.txt')
      ? new Response(`${checksum}  ${assetName}\n`)
      : new Response(archive)))
  }

  it('uses cached binary when release resolution fails (e.g. rate limit)', async () => {
    const version = '8.0.3'
    const asset = resolveAsset(process.platform, process.arch, version)
    const versionDir = join(binDir, version)
    await mkdir(versionDir, { recursive: true })
    const binaryPath = join(versionDir, asset.binaryName)
    await writeFile(binaryPath, 'mock binary')

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('rate limit exceeded', { status: 403 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await acquireBinary({
      binDir,
      requestedVersion: 'latest',
      output,
    })

    expect(result).toEqual({ binaryPath, version })
  })

  it.each(['7.3.20', '8.0.2'])('refuses unsupported CLIProxyAPI %s before downloading', async (version) => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    await expect(acquireBinary({ binDir, requestedVersion: version, output })).rejects.toThrow(`CLIProxyAPI ${version} is no longer supported`)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('downloads a verified release, makes it executable, and prunes older versions', async () => {
    const version = '8.0.4'
    const asset = resolveAsset(process.platform, process.arch, version)
    await mkdir(join(binDir, '8.0.3'), { recursive: true })
    await writeFile(join(binDir, '8.0.3', asset.binaryName), 'old')
    stubRelease(asset.assetName, await archiveWith(asset.isZip, asset.binaryName))

    const result = await acquireBinary({ binDir, requestedVersion: `v${version}`, output })

    expect(result).toEqual({
      binaryPath: join(binDir, version, asset.binaryName),
      version,
    })
    expect(await readFile(result.binaryPath, 'utf8')).toBe('new')
    expect(await readdir(binDir)).toEqual([version])
    if (process.platform !== 'win32')
      expect((await stat(result.binaryPath)).mode & 0o777).toBe(0o755)
  })

  it('rejects a release archive without the server binary', async () => {
    const asset = resolveAsset(process.platform, process.arch, '8.0.4')
    stubRelease(asset.assetName, await archiveWith(asset.isZip, 'README.md'))

    await expect(acquireBinary({ binDir, requestedVersion: '8.0.4', output })).rejects.toThrow(`Extracted archive did not contain ${asset.binaryName}.`)
  })

  it('rethrows error when release resolution fails and no cached binary exists', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('rate limit exceeded', { status: 403 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(acquireBinary({
      binDir,
      requestedVersion: 'latest',
      output,
    })).rejects.toThrow()
  })
})
