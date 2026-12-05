import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { installReleaseAsset } from '@src/cliproxy/managed/github-release'
import { createTarGzip } from 'nanotar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTempDirectories } from '../../support/temp'

const makeTempDirectory = useTempDirectories()

describe('installReleaseAsset', () => {
  const assetName = 'tool_1.0.0_linux_amd64.tar.gz'
  let dest: string
  let archive: Uint8Array

  beforeEach(async () => {
    dest = await makeTempDirectory('ucp-release-')
    archive = await createTarGzip([
      { name: 'bin/' },
      { name: 'bin/tool', data: 'binary' },
    ])
  })

  function stubRelease(checksums: string): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async (request: Request) => request.url.endsWith('/checksums.txt')
      ? new Response(checksums)
      : new Response(archive))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('downloads, verifies, and extracts the release asset', async () => {
    const fetchMock = stubRelease(`${createHash('sha256').update(archive).digest('hex')}  ${assetName}\n`)

    await installReleaseAsset('owner/tool', '1.0.0', assetName, dest)

    expect(fetchMock.mock.calls.map(([request]) => (request as Request).url)).toEqual(expect.arrayContaining([
      `https://github.com/owner/tool/releases/download/v1.0.0/${assetName}`,
      'https://github.com/owner/tool/releases/download/v1.0.0/checksums.txt',
    ]))
    expect(await readFile(join(dest, 'bin', 'tool'), 'utf8')).toBe('binary')
  })

  it('refuses an asset without a published checksum', async () => {
    stubRelease(`${'0'.repeat(64)}  other.tar.gz\n`)

    await expect(installReleaseAsset('owner/tool', '1.0.0', assetName, dest)).rejects.toThrow(`No checksum found for ${assetName}.`)
    expect(await readdir(dest)).toEqual([])
  })

  it('refuses an asset whose checksum does not match', async () => {
    stubRelease(`${'0'.repeat(64)}  ${assetName}\n`)

    await expect(installReleaseAsset('owner/tool', '1.0.0', assetName, dest)).rejects.toThrow(`Checksum mismatch for ${assetName} (expected ${'0'.repeat(64)}`)
    expect(await readdir(dest)).toEqual([])
  })
})
