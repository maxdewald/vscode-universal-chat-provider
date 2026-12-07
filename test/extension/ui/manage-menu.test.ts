import type { ServerController, ServerStatusSnapshot } from '@src/cliproxy/controller'
import type { QuickPickItem } from 'vscode'
import { manageProvider } from '@src/extension/ui/manage-menu'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetVSCodeMock, window } from '../../support/vscode'

beforeEach(() => {
  resetVSCodeMock()
})

describe('manageProvider', () => {
  it.each([
    [
      { accounts: 1 },
      '1 account connected  ·  Select to view server output',
    ],
    [
      { version: '8.0.3', pluginVersion: '1.2.0', accounts: 3 },
      'Version 8.0.3  ·  Antigravity plugin 1.2.0  ·  3 accounts connected  ·  Select to view server output',
    ],
  ])('summarizes the managed server with %o', async (extra, detail) => {
    const snapshot: ServerStatusSnapshot = {
      mode: 'managed',
      status: 'error',
      baseUrl: 'https://proxy.example',
      ...extra,
    }
    const controller = {
      mode: () => 'managed',
      statusSnapshot: async () => snapshot,
    } as unknown as ServerController

    await manageProvider(controller, [])

    expect((window.showQuickPick.mock.calls[0]![0] as QuickPickItem[])[0]).toEqual({
      label: '$(error) Managed CLI Proxy API server failed to start',
      description: 'proxy.example',
      detail,
      command: 'universalChatProvider.showServerLogs',
    })
  })

  it('lists only managed actions without a status row before the controller exists', async () => {
    await manageProvider(undefined, [
      {
        command: 'a',
        label: 'Restart',
        modes: ['managed'],
      },
      {
        command: 'b',
        label: 'Configure',
        modes: ['external'],
      },
    ])

    expect(window.showQuickPick.mock.calls[0]![0]).toEqual([
      {
        command: 'a',
        label: 'Restart',
        modes: ['managed'],
      },
    ])
  })
})
