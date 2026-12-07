import type { ManagementClient } from '@src/cliproxy/api/management-client'
import type { OutputChannel } from 'vscode'
import { rm } from 'node:fs/promises'
import { agyAccountHome, agySignedInEmail, createAgyAccountHome, installAgyPlugin, registerAgyAccount } from '@src/cliproxy/providers/antigravity/plugin'
import { errorMessage } from '@src/shared/errors'
import { sleep } from 'moderndash'
import { ProgressLocation, window } from 'vscode'

export const AGY = 'agy'

// The managed server's storage; undefined when the user runs their own server.
export interface ManagedServerAccess {
  root: string
  authDir: string
}

export interface AntigravityDeps {
  managed: () => ManagedServerAccess | undefined
  onAccountsChanged: () => Promise<void>
  output: OutputChannel
}

// Antigravity accounts go through the cliproxy-antigravity plugin, which runs only while it has an account.
export class AntigravityAccounts {
  private legacyWarned = false

  constructor(private readonly deps: AntigravityDeps) {}

  // The user signs in with agy itself in a terminal, so every login method agy offers (Google Cloud projects included) works.
  async signIn(client: ManagementClient): Promise<string | undefined> {
    const managed = this.deps.managed()
    if (managed === undefined) {
      void window.showInformationMessage('Antigravity accounts can only be added to the managed server. On your own server, sign in with agy there and add the account to its cliproxy-antigravity plugin.')
      return
    }
    let home: string | undefined
    try {
      await window.withProgress(
        { location: ProgressLocation.Notification, title: 'Setting up Antigravity…' },
        async () => installAgyPlugin(managed.root, this.deps.output),
      )
      home = await createAgyAccountHome(managed.root)
      const email = await this.signInInTerminal(home)
      if (email === undefined) {
        void window.showWarningMessage('Antigravity sign-in did not complete. Check that the Antigravity CLI (agy) is installed, then add the account again.')
        return
      }
      const name = await registerAgyAccount(managed.authDir, home, email)
      home = undefined
      const ready = await waitForModels(client, name)
      await this.deps.onAccountsChanged()
      if (ready)
        return `Antigravity account ${email} connected.`
      void window.showWarningMessage(`Antigravity account ${email} was added, but its models did not load. Check Show Server Output.`)
      return undefined
    }
    catch (error) {
      void window.showErrorMessage(`Could not set up Antigravity: ${errorMessage(error)}`)
      return undefined
    }
    finally {
      if (home !== undefined)
        await rm(home, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async signInInTerminal(home: string): Promise<string | undefined> {
    const terminal = window.createTerminal({
      name: 'Antigravity Sign-In',
      shellPath: 'agy',
      cwd: home,
      // The managed server runs agy with file token storage, so the login must land in this home rather than the keychain.
      env: { HOME: home, USERPROFILE: home, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
    })
    terminal.show()
    return window.withProgress(
      { location: ProgressLocation.Notification, cancellable: true, title: 'Antigravity: sign in with agy in the terminal.' },
      async (_progress, token) => {
        try {
          while (terminal.exitStatus === undefined && !token.isCancellationRequested) {
            const email = await agySignedInEmail(home)
            if (email !== undefined)
              return email
            await sleep(1000)
          }
          return token.isCancellationRequested
            ? undefined
            : await agySignedInEmail(home)
        }
        finally {
          terminal.dispose()
        }
      },
    )
  }

  // Deletes the account's agy home too, or the plugin imports the still signed-in home again.
  async removeAccount(client: ManagementClient, name: string): Promise<void> {
    const managed = this.deps.managed()
    const home = managed === undefined
      ? undefined
      : await agyAccountHome(managed.root, managed.authDir, name)
    await client.deleteAuthFile(name)
    if (home !== undefined)
      await rm(home, { recursive: true, force: true })
  }

  // Accounts signed in through the built-in Antigravity OAuth risk being blocked by Google.
  async maybeWarnLegacy(client: ManagementClient, signInAgain: () => Promise<void>): Promise<void> {
    if (this.legacyWarned)
      return
    this.legacyWarned = true
    const legacy = (await client.listAuthFilesRaw().catch(() => []))
      .filter(file => (file.provider ?? file.type) === 'antigravity' && file.name !== undefined)
    if (legacy.length === 0)
      return
    const choice = await window.showWarningMessage(
      `${legacy.length === 1
        ? 'Your Antigravity account is'
        : `${legacy.length} Antigravity accounts are`} connected the old way, which Google may block. Remove and sign in again through the Antigravity CLI.`,
      'Remove and Sign In Again',
      'Later',
    )
    if (choice !== 'Remove and Sign In Again')
      return
    try {
      for (const file of legacy)
        await client.deleteAuthFile(file.name!)
      await this.deps.onAccountsChanged()
    }
    catch (error) {
      void window.showErrorMessage(`Could not remove the old Antigravity accounts: ${errorMessage(error)}`)
      return
    }
    await signInAgain()
  }
}

// On a fresh server the plugin registers its models seconds after startup, so the first model discovery misses them.
export async function waitForStartupModels(client: ManagementClient): Promise<boolean> {
  const files = await client.listAuthFilesRaw().catch(() => [])
  return (await Promise.all(files.flatMap(file =>
    (file.provider ?? file.type) === AGY && file.name !== undefined
      ? [
          waitForModels(client, file.name),
        ]
      : []))).some(Boolean)
}

// The new auth file turns the plugin on through the config watcher, and the plugin then lists the account's models by running agy.
async function waitForModels(client: ManagementClient, name: string): Promise<boolean> {
  for (let attempt = 0; attempt < 80; attempt++) {
    if ((await client.listAuthFileModels(name).catch(() => [])).length > 0)
      return true
    await sleep(500)
  }
  return false
}
