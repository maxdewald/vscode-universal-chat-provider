<div align="center">

<img src="media/logo.png" width="132" alt="Universal Chat Provider logo" />

<h1>Universal Chat Provider</h1>

<p>
  <b>The VS&nbsp;Code extension that brings your Claude, ChatGPT&nbsp;/&nbsp;Codex, Antigravity, and more subscriptions into GitHub&nbsp;Copilot&nbsp;Chat</b><br/>
  <sub>No API key — just OAuth. <br/>…and use them to write your Git commit messages, too.</sub>
</p>

<p>
  <a href="https://marketplace.visualstudio.com/items?itemName=maxdewald.universal-chat-provider"><img src="https://vsmarketplacebadges.dev/version-short/maxdewald.universal-chat-provider.svg?label=Marketplace&color=654FF0" alt="VS Code Marketplace version" /></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=maxdewald.universal-chat-provider"><img src="https://vsmarketplacebadges.dev/installs-short/maxdewald.universal-chat-provider.svg?label=Installs&color=007ACC" alt="Marketplace installs" /></a>
  <a href="https://maxdewald.github.io/vscode-universal-chat-provider/"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmaxdewald.github.io%2Fvscode-universal-chat-provider%2Fcoverage-summary.json&query=%24.total.lines.pct&suffix=%25&label=coverage&color=3da639" alt="Test coverage" /></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.131%2B-007ACC?logo=visualstudiocode&logoColor=white" alt="VS Code 1.131+" />
  <img src="https://img.shields.io/badge/license-MIT-3da639?logo=opensourceinitiative&logoColor=white" alt="MIT License" />
</p>

<p>
  <img src="https://img.shields.io/badge/Claude-D97757?logo=claude&logoColor=white" alt="Claude" />
  <img src="https://img.shields.io/badge/Codex-10A37F?logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIGZpbGw9IiNmZmYiIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHRpdGxlPk9wZW5BSTwvdGl0bGU%2BPHBhdGggZD0iTTIyLjMgOS44YTYgNiAwIDAgMC0uNS00LjlBNiA2IDAgMCAwIDE1LjMgMiA2IDYgMCAwIDAgNSA0LjIgNiA2IDAgMCAwIDEgN2E2IDYgMCAwIDAgLjcgNyA2IDYgMCAwIDAgLjUgNSA2IDYgMCAwIDAgNi42IDMgNiA2IDAgMCAwIDQuNSAyIDYgNiAwIDAgMCA1LjctNC4yIDYgNiAwIDAgMCA0LTIuOSA2IDYgMCAwIDAtLjctN20tOSAxMi41YTUgNSAwIDAgMS0zLTFoLjJsNC44LTIuOC40LS43VjExbDIgMS4yVjE4YTQuNSA0LjUgMCAwIDEtNC40IDQuNW0tOS43LTQuMWE1IDUgMCAwIDEtLjUtM2guMUw4IDE4LjJoLjhsNS44LTMuM1YxN2wtNC45IDNhNC41IDQuNSAwIDAgMS02LjEtMS42TTIuMyA3LjlhNSA1IDAgMCAxIDIuNC0ydjUuN2wuNC43IDUuOCAzLjMtMiAxLjItNS0yLjhhNC41IDQuNSAwIDAgMS0xLjYtNi4xTTE5IDExLjhsLTUuOC0zLjQgMi0xLjIgNSAyLjhhNC41IDQuNSAwIDAgMS0uOCA4LjF2LTUuN3ptMi0zdi0uMkwxNiA2aC0uN0w5LjQgOS4yVjdsNC45LTNhNC41IDQuNSAwIDAgMSA2LjYgNC43em0tMTIuNiA0LTItMS4xVjZhNC41IDQuNSAwIDAgMSA3LjMtMy41bC0uMS4xLTQuOCAyLjgtLjQuNnptMS4xLTIuM0wxMiA5bDIuNiAxLjV2M0wxMiAxNWwtMi42LTEuNVoiLz48L3N2Zz4%3D&logoColor=white" alt="Codex" />
  <img src="https://img.shields.io/badge/Antigravity-174EA6?logo=data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAA%2F1BMVEUAAAA0i%2BpOhulXnp8xiPLWX1CboVYxiPGZcJstje4ZfP0A%2F%2F9Spv9zsnIAAP%2BycGz1bGZvfMvHkzo9nrydtFPbbjxttW7%2FAAB4eq5ocfN%2Ff3%2B1qjyOwFVQp6vgVU5Vh%2B7%2F%2FwCyY2qCecIqcbgA%2FwDbVVTdbDxWhu7qbCm0pDzKlTgorbd%2F%2F39xcbidaqi0sj1xunNSq5pLp6P%2FAP9%2FfwCbcKfEhESju0OGhoaOwFb%2F%2F%2F%2BMwFbUlD8%2Fv3%2Bka56%2Ffz8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAC38tR1AAAAQHRSTlMA6u3pn%2BHhX%2BQeBAEE7AHeDejV7xDSCAHgCQLo8guvVwEL7AMBaJmaGBm3FgIDGpCqUpQBAnDUtNxmAZUMBKEEGbxtBgAAAk9JREFUeNqNlmtX4jAYhKcQGpKUAFpgy01gRRBddV1ddd3L%2F%2F9Xm6RJG3qD%2BdBztPPknWnSU4AKxf%2F0dT3AebrWl9vfL8Bkco5%2FpdyPh4vD4WYP7M%2Fx3z7OZhdKo9HNACdjrVbxWzjTxGhkiJcTQDx9C41%2BdpRGy%2F2guUeMj7kHdDpLrJv899ex9YdhCnSaa4zx6fxh345oynSPfEDYt8S2ccTnPOz1HNC3LQb1WxzPe6lSoH%2BixRgfSP3tdvs9I7YNFZ6sW%2Bu927VEXe1fGOd2pa5WvyHTGPDsSl8ssq2t8NQ%2BBiyxnPyo8guMM2vLyBHdNaYVwALfrT0IUqA1HKbEa%2BWB%2BoNnazeyxFADfytbC6Htl0FQIDaKeEC5xRSLI79HbBTwUALudAXf7zXZvOJbRefny2N%2FRrSGelcLkliU%2FB6RlB7sAndBUAu0rkqZvoLkPsoYwBnNiV0JENPMTph5yOrCSUYkKrQvDpb5JThXdyXnAMkzRYVE1AFc8GwZnhG7AiCkq8DAvcE8cj2io0x5Iur7oZZ1za9kVPy%2FURIVy5GU2CHxdk0y4gIdRwUXzO5H5M1mbgAp%2BrPhheck3ADBS2cmYXbTuZDZQWWucVR%2BT7J%2B%2BV0eEbvFXKKKcLfN9ptNI6S0BcXe%2BQgBRogmKgN5oQgxK0rJqQFInd8RysTV8gLGr%2F6wCSskdQ3toTozo1QjDKL%2BsyEFT1elkfFTjYqmj59AolZVTpYCVDT79TuvomsnGNMY5KkvvhRmbZVcv7%2FinB8hqrD2pgnPkjlL%2FwH0WifRsOvc4wAAAABJRU5ErkJggg%3D%3D" alt="Antigravity" />
  <img src="https://img.shields.io/badge/Muse-0866FF?logo=meta&logoColor=white" alt="Muse" />
  <img src="https://img.shields.io/badge/Kimi-000000?logo=moonshotai&logoColor=white" alt="Kimi" />
  <img src="https://img.shields.io/badge/Grok-202020?logo=x&logoColor=white" alt="Grok" />
  <img src="https://img.shields.io/badge/Devin-000000?logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIGZpbGw9IiNmZmYiIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZD0ibTIgOS45IDIuNiAxLjVoLjZsMi41LTEuNS4yLS4xdi0uMWwuMS0uMlY3LjlxMC0xIC44LTEuNGEyIDIgMCAwIDEgMS42IDBsMS4zLjdoLjFsLjIuMWguM2wyLjUtMS42LjMtLjV2LTNsLS4zLS41TDEyLjMuM2gtLjZMOS4xIDEuN3YuMWwtLjIuMXYxLjhxLS4xIDEtLjggMS40YTIgMiAwIDAgMS0xLjYgMGwtMS4zLS43aC0uNkwyIDUuOWwtLjMuNXYzcTAgLjMuMy41bTE0IC43YTIgMiAwIDAgMSAxLjUgMGwxLjMuNy4xLjFoLjVMMjIgOS44bC4zLS42di0zTDIyIDZsLTIuNi0xLjVoLS42TDE2LjMgNkgxNnYuMmwtLjEuMVY4cTAgLjgtLjggMS40YTIgMiAwIDAgMS0xLjYgMGwtMS4zLS44aC0uNkw5LjIgMTBsLS4zLjV2M3EwIC4zLjMuNWwyLjUgMS41aC41bDEuNC0uOGExLjYgMS42IDAgMCAxIDIuNCAxLjRWMThsLjEuMS4yLjEgMi41IDEuNWguNmwyLjYtMS41LjMtLjV2LTNsLS4zLS41LTIuNi0xLjVoLS42bC0xLjMuOGEyIDIgMCAwIDEtMS42IDAgMS42IDEuNiAwIDAgMSAwLTIuOG0tMS4xIDcuNi0yLjUtMS41aC0uMWwtLjItLjFoLS4zbC0xLjMuOGEyIDIgMCAwIDEtMS42IDBROCAxNyA4IDE2LjF2LTEuN2wtLjEtLjJoLS4ybC0yLjUtMS41aC0uNkwyIDE0bC0uMy41djNxMCAuMy4zLjVsMi42IDEuNWguNmwxLjMtLjdhMS42IDEuNiAwIDAgMSAyLjQgMS40VjIybC4xLjJoLjFsMi42IDEuNWguNmwyLjUtMS40LjMtLjZ2LTN6Ii8%2BPC9zdmc%2B" alt="Devin" />
  <img src="https://img.shields.io/badge/OpenAI Compatible-412991?logo=openai&logoColor=white" alt="OpenAI Compatible" />
</p>

</div>

## Features

- **🚀 Ready in minutes** — install, sign in, and start chatting.
- **🔀 Native model picker** — choose your models directly in Copilot Chat.
- **🧠 Reasoning built in** — pick the thinking effort and follow reasoning live.
- **📊 Quota at a glance** — see remaining usage and redeem available Codex resets with confirmation.
- **✨ More than chat** — generate commit messages, titles, and summaries.
- **🎙️ Dictation** — speak into the chat input via Codex (unofficial endpoints).
- **👥 Account load balancing** — add multiple accounts for the same provider; CLIProxyAPI distributes requests round-robin across available accounts and skips those in cooldown.

<br>

> [!WARNING]
> **Use entirely at your own risk and discretion.** This extension routes chat through your personal AI subscription accounts over OAuth. Accessing subscriptions outside their official apps may violate provider terms and could result in rate limiting or account suspension.

## Demo

<p align="center">
  <img src="https://raw.githubusercontent.com/maxdewald/vscode-universal-chat-provider/main/media/showcase.avif" width="960" alt="Universal Chat Provider showcase: connect subscription accounts, choose chat models and reasoning effort, dictate a prompt, inspect quota, configure a utility model, and generate a Git commit message" />
</p>

## Quick start

> Requires **VS Code 1.131+** and the **GitHub Copilot Chat** extension.

1. **Install** — get *Universal Chat Provider* from the **[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=maxdewald.universal-chat-provider)**. Prefer to build it yourself? See [Development](#development).
2. **Add an account** — accept the **Add Account** prompt (or run `Universal Chat Provider: Add Account`), pick a provider, and sign in in your browser. Antigravity signs in with the [Antigravity CLI](https://antigravity.google) (`agy`) in a terminal, so any agy login works, including Google Cloud projects. Only the managed server supports this; on an external server, sign in with `agy` on the server yourself. Models refresh automatically.
3. **Chat** — open Copilot Chat and select a model under **Universal Chat Provider**.

Open *Manage Provider* from the status bar or below the Agents chat input. Choose **Image Model** to enable `#ucpImage` for generation and editing. It defaults to **Off** and leaves Copilot’s image setting alone. On external servers, set `multimedia.disable-image-generation` to `passthrough` to avoid a second image tool.

## Commit messages, titles, and summaries

Choose **Utility Model** in the menu to run Copilot's background tasks and Explore searches on your model. A small, fast model is usually the best fit.

<details>
<summary>How it works</summary>

The command points `chat.utilityModel`, `chat.utilitySmallModel`, and `chat.exploreAgent.defaultModel` at your selected model, sets `chat.byokUtilityModelDefault` to `mainAgent`, and routes Copilot's execution and search subagents through `copilot-utility` (with `useAgenticProxy` off). It also points the Copilot agent host's `task` and `explore` subagents (`subagents.agents` in `~/.copilot/settings.json`) at it, unless you picked another provider's model for them. If the chosen model disappears later, the extension asks you for a new one at startup. When the model supports thinking levels, it also asks for the utility Thinking Effort. No Copilot subscription required.

</details>

## How it works

The extension runs [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) locally and registers its models with VS Code. Your subscriptions then appear directly in the Copilot Chat model picker.

<p align="center">
  <picture>
    <source srcset="media/how-it-works.svg" type="image/svg+xml" />
    <source media="(prefers-color-scheme: dark)" srcset="media/how-it-works-dark.png" />
    <img src="media/how-it-works-light.png" alt="Your subscriptions run through a local CLIProxyAPI proxy over OAuth and appear in VS Code Copilot Chat as models and as the utility model." width="750" />
  </picture>
</p>

## Reference

<details>
<summary>Settings</summary>

All VS Code profiles share the managed server, accounts and debug level. Dictation recording is a separate, opt-in setting on this machine.

<!-- configs -->

| Key                                            | Description                                                                                                                                                                                                                                                  | Type      | Default                                                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------- |
| ▿ <b>Connection</b>                            |
| `universalChatProvider.server.mode`            | How to run CLIProxyAPI.                                                                                                                                                                                                                                      | `string`  | `"managed"`                                                                                                                     |
| `universalChatProvider.baseUrl`                | URL of your CLIProxyAPI server. External mode only.                                                                                                                                                                                                          | `string`  | `"http://127.0.0.1:8317"`                                                                                                       |
| `universalChatProvider.server.managementKey`   | Management key of your CLIProxyAPI server (the plain key, not its hash). External mode only.                                                                                                                                                                 | `string`  | `""`                                                                                                                            |
| ▿ <b>Managed Server</b>                        |
| `universalChatProvider.server.updatePolicy`    | How the managed server is updated.                                                                                                                                                                                                                           | `string`  | `"automatic"`                                                                                                                   |
| `universalChatProvider.server.version`         | CLIProxyAPI version for Manual updates: latest or an exact version (8.0.3 or newer).                                                                                                                                                                         | `string`  | `"latest"`                                                                                                                      |
| `universalChatProvider.server.extraConfig`     | Extra YAML config for the managed server, such as proxy, retries, and account selection. Changing connection, credential, or provider settings can break the extension.                                                                                      | `string`  | `"# requests:\n#   proxy-url: http://127.0.0.1:7890\n# routing:\n#   strategy: fill-first\n#   retry:\n#     request-retry: 3"` |
| ▿ <b>Status Bar</b>                            |
| `universalChatProvider.showQuotaWarnings`      | Warn in the status bar when the current model is low on quota.                                                                                                                                                                                               | `boolean` | `true`                                                                                                                          |
| `universalChatProvider.quotaWarningThreshold`  | Warn when remaining quota drops below this percentage.                                                                                                                                                                                                       | `number`  | `10`                                                                                                                            |
| ▿ <b>Models</b>                                |
| `universalChatProvider.models.showLatestOnly`  | Hide older versions of a model when a newer one is available, e.g. Claude Opus 4.8 once Opus 5.5 is out.                                                                                                                                                     | `boolean` | `false`                                                                                                                         |
| `universalChatProvider.models.showFastMode`    | Show Fast Mode variants for models with Fast Mode pricing in models.dev. Availability depends on your account.                                                                                                                                               | `boolean` | `true`                                                                                                                          |
| `universalChatProvider.models.suggestFastMode` | Suggest Fast Mode when substantial quota remains shortly before a quota reset or an unused reset credit expires.                                                                                                                                             | `boolean` | `true`                                                                                                                          |
| `universalChatProvider.imageGeneration.model`  | CLIProxyAPI model for `#ucpImage`. Empty is off. Independent of Copilot’s image setting. [$(file-media) Select Image Model…](command:universalChatProvider.selectImageModel)                                                                                 | `string`  | `""`                                                                                                                            |
| ▿ <b>Dictation</b>                             |
| `universalChatProvider.dictation.engine`       | Speech-to-text via unofficial endpoints; may break. Empty is off. Uses Codex transcription models (`gpt-transcribe`, `gpt-live-transcribe`). [$(mic) Select Engine…](command:universalChatProvider.selectDictationEngine)                                    | `string`  | `""`                                                                                                                            |
| `universalChatProvider.dictation.microphone`   | Input device used for dictation. Leave empty for the system default. [$(record) Select Microphone…](command:universalChatProvider.selectMicrophone)                                                                                                          | `string`  | `""`                                                                                                                            |
| `universalChatProvider.dictation.language`     | Legacy language hint. Used until you select languages.                                                                                                                                                                                                       | `string`  | `""`                                                                                                                            |
| `universalChatProvider.dictation.languages`    | Choose one or more languages using ISO codes such as `en` and `de`. Clear all selections for automatic detection (`auto`). Defaults to your previous or system language. [$(globe) Select Languages…](command:universalChatProvider.selectDictationLanguage) | `array`   | `[]`                                                                                                                            |
| `universalChatProvider.dictation.vocabulary`   | Words and phrases sent to the dictation engine. Combines your user terms with trusted workspace terms and the workspace name.                                                                                                                                | `array`   | `[]`                                                                                                                            |
| ▿ <b>Provider Specific</b>                     |
| `universalChatProvider.codex.webSearch`        | Let Codex search and browse the web.                                                                                                                                                                                                                         | `boolean` | `true`                                                                                                                          |
| `universalChatProvider.claude.webSearch`       | Let Claude search the web.                                                                                                                                                                                                                                   | `boolean` | `true`                                                                                                                          |
| `universalChatProvider.antigravity.webSearch`  | Let Antigravity search the web. Search turns take longer and use more tokens.                                                                                                                                                                                | `boolean` | `true`                                                                                                                          |
| ▿ <b>Advanced</b>                              |
| `universalChatProvider.debugLevel`             | How much diagnostic data to collect.                                                                                                                                                                                                                         | `string`  | `"off"`                                                                                                                         |
| `universalChatProvider.debugDictation`         | Keep dictation recordings and transcripts for seven days. They may contain sensitive speech.                                                                                                                                                                 | `boolean` | `false`                                                                                                                         |

<!-- configs -->

</details>

<details>
<summary>Commands</summary>

<!-- commands -->

| Command                                         | Title                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `universalChatProvider.manage`                  | Universal Chat Provider: Manage Provider                                             |
| `universalChatProvider.manage.label`            | Universal Chat Provider                                                              |
| `universalChatProvider.login`                   | Universal Chat Provider: Add Account (Login)                                         |
| `universalChatProvider.manageAccounts`          | Universal Chat Provider: Manage Accounts                                             |
| `universalChatProvider.showQuota`               | Universal Chat Provider: Show Quota &amp; Resets                                     |
| `universalChatProvider.restartServer`           | Universal Chat Provider: Restart Managed Server                                      |
| `universalChatProvider.updateBinary`            | Universal Chat Provider: Update Proxy Binary                                         |
| `universalChatProvider.resetServer`             | Universal Chat Provider: Reset Managed Server                                        |
| `universalChatProvider.configure`               | Universal Chat Provider: Configure Connection                                        |
| `universalChatProvider.refresh`                 | Universal Chat Provider: Refresh Models                                              |
| `universalChatProvider.setUtilityModel`         | Universal Chat Provider: Set Utility Model (commit messages, chat titles, summaries) |
| `universalChatProvider.selectImageModel`        | Universal Chat Provider: Select Image Model                                          |
| `universalChatProvider.clearCredentials`        | Universal Chat Provider: Clear Stored API Key                                        |
| `universalChatProvider.showLogs`                | Universal Chat Provider: Show Logs                                                   |
| `universalChatProvider.showServerLogs`          | Universal Chat Provider: Show Server Output                                          |
| `universalChatProvider.openSettings`            | Universal Chat Provider: Open Settings                                               |
| `universalChatProvider.dictate`                 | Universal Chat Provider: Dictate to Chat (Start/Stop)                                |
| `universalChatProvider.dictate.stop`            | Stop Dictation                                                                       |
| `universalChatProvider.dictate.transcribing`    | Transcribing…                                                                        |
| `universalChatProvider.selectMicrophone`        | Universal Chat Provider: Select Dictation Microphone                                 |
| `universalChatProvider.selectDictationEngine`   | Universal Chat Provider: Select Dictation Engine                                     |
| `universalChatProvider.selectDictationLanguage` | Universal Chat Provider: Select Dictation Languages                                  |
| `universalChatProvider.editDictationVocabulary` | Universal Chat Provider: Edit Dictation Vocabulary                                   |

<!-- commands -->

</details>

## Advanced

### Extra managed configuration

Set `universalChatProvider.server.extraConfig` to a CLIProxyAPI v8 YAML mapping in the multiline settings field. For example:

```yaml
routing:
  strategy: fill-first
  retry:
    request-retry: 5
```

Mappings merge recursively; other values replace generated values, and changes apply without a restart, and invalid YAML is rejected before it reaches the server.

<details>
<summary>Managed-server updates</summary>

Updates download automatically by default and restart the managed server right away, interrupting any running request. Change `universalChatProvider.server.updatePolicy` to `suggestUpdates` or `manual` if you'd rather review or pin them yourself. Manual mode uses the configured version, which defaults to `latest`; enter an exact version (8.0.3 or newer) to pin it. An installed release older than 8.0.3 is replaced with a supported one regardless of the update policy.

</details>

<details>
<summary>Bring your own CLIProxyAPI server</summary>

Prefer to run CLIProxyAPI yourself, such as on a remote or shared machine?

1. Set `universalChatProvider.server.mode` to `external`.
2. Start CLIProxyAPI and complete the provider login there.
3. Use the **Import API Key** notification action when a local config is found, or run *Configure Connection* to enter the URL and key manually.

The server must run CLIProxyAPI 8.0.3 or newer. Adding or removing an OpenAI-compatible endpoint through the extension saves the server's `config.yaml` in the v8 layout; CLIProxyAPI keeps unrecognized sections as comments.

The API key is stored in VS Code `SecretStorage`. In external mode, the extension never starts or stops the server. To use **Add Account** and **Manage Accounts**, enter your server's existing management key, not its bcrypt hash, in `universalChatProvider.server.managementKey`. Managed mode generates and stores its own key automatically and ignores this setting.

</details>

## Development

```bash
pnpm install
pnpm check          # lint + typecheck + tests + build
pnpm ext:package    # produce an installable .vsix
```

Press `F5` from VS Code Insiders to launch the Extension Development Host with the proposed APIs enabled.

## License

[MIT](./LICENSE.md) · Not affiliated with GitHub, OpenAI, Anthropic, or Google.
