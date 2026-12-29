# Changelog

## [1.20.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.20.1...v1.20.2) (2026-12-28)


### Bug Fixes

* **models:** keep hidden older models available to existing chats ([#343](https://github.com/maxdewald/vscode-universal-chat-provider/issues/343)) ([2ca0747](https://github.com/maxdewald/vscode-universal-chat-provider/commit/2ca07472e8043c68750d0a0e202985f96fec344f))

## [1.20.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.20.0...v1.20.1) (2026-12-27)


### Bug Fixes

* **dictation:** keep vocabulary editing in VS Code settings only ([208ad40](https://github.com/maxdewald/vscode-universal-chat-provider/commit/208ad40fd7308d9d250e8e7bb11c6b5d962899b4))
* **dictation:** stop sooner in steady background noise ([#338](https://github.com/maxdewald/vscode-universal-chat-provider/issues/338)) ([4044d4f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/4044d4f892d81d455fe2df19ba0286d2c12e4bcf))

## [1.20.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.19.0...v1.20.0) (2026-12-19)


### Features

* add a setting to hide Fast Mode variants ([8cd3d23](https://github.com/maxdewald/vscode-universal-chat-provider/commit/8cd3d23060f7851788cd436a60a79081d64aa09e))


### Bug Fixes

* **quota:** hide Claude's seven_day_breakdown from quota rows ([5a96749](https://github.com/maxdewald/vscode-universal-chat-provider/commit/5a967495589d966ad554cdf781597499fc2ad92f))


### Documentation

* **dictation:** shorten debugDictation setting description ([e38b00a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e38b00a59229c376f3c2554ce6f190ec3236382b))

## [1.19.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.18.0...v1.19.0) (2026-12-17)


### Features

* **dictation:** save debug recordings and transcripts for seven days ([#331](https://github.com/maxdewald/vscode-universal-chat-provider/issues/331)) ([2571d9c](https://github.com/maxdewald/vscode-universal-chat-provider/commit/2571d9ceb1d0252cf4e76efcc992cd235b1e4e06))
* **dictation:** support multiple languages and custom vocabulary ([#330](https://github.com/maxdewald/vscode-universal-chat-provider/issues/330)) ([db19142](https://github.com/maxdewald/vscode-universal-chat-provider/commit/db19142eb08fdf9c64ca7f0a0cfe167b6b9dee1d))


### Bug Fixes

* **chat:** skip validation for unavailable model catalogs ([27adf64](https://github.com/maxdewald/vscode-universal-chat-provider/commit/27adf641b44a511478631174ba4e0915cc9386ad))

## [1.18.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.17.5...v1.18.0) (2026-12-15)


### Features

* **chat:** let Antigravity models search the web ([#311](https://github.com/maxdewald/vscode-universal-chat-provider/issues/311)) ([1f9180a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1f9180ac21db284cd8d242ee8408a0460014ac5b))
* pick an image model, use native Copilot image progress and show the utility model ([#327](https://github.com/maxdewald/vscode-universal-chat-provider/issues/327)) ([6971e0d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/6971e0db336296a46e4060419d95994298ca5fbe))
* show image model names and put Refresh Models below both selections ([#328](https://github.com/maxdewald/vscode-universal-chat-provider/issues/328)) ([28b8a00](https://github.com/maxdewald/vscode-universal-chat-provider/commit/28b8a00a5cd56ebacfb647a4dc0d81ab400f61b7))

## [1.17.5](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.17.4...v1.17.5) (2026-12-14)


### Performance Improvements

* **claude:** enable upstream request compression on the managed server ([1a98439](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1a984391b9d1d8279579e175ef8beddf28bab460))

## [1.17.4](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.17.3...v1.17.4) (2026-12-12)


### Bug Fixes

* **ui:** align chat status actions with navigation ([e083d6c](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e083d6c4fab20285896d4fc8ebb2b9fc07bc7c97))

## [1.17.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.17.2...v1.17.3) (2026-12-12)


### Bug Fixes

* **cliproxy:** request the latest Codex model metadata ([aac0ffb](https://github.com/maxdewald/vscode-universal-chat-provider/commit/aac0ffb281184b0333c5d0f7546bc0d295f60ce9))


### Performance Improvements

* **chat:** keep the prompt cache when Copilot discovers tools ([#321](https://github.com/maxdewald/vscode-universal-chat-provider/issues/321)) ([ed1fbce](https://github.com/maxdewald/vscode-universal-chat-provider/commit/ed1fbce30353ec7785326a54d51639ea8ab3b959))

## [1.17.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.17.1...v1.17.2) (2026-12-12)


### Bug Fixes

* **antigravity:** use the upstream plugin repository ([c3ee8be](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c3ee8be58609490819d402bd4347fac412fa093a))
* **chat:** replay hosted web searches after local tool calls ([#319](https://github.com/maxdewald/vscode-universal-chat-provider/issues/319)) ([779161f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/779161f190295b225fed5c1f00726ad025eb12b4))
* **cliproxy:** reject malformed and interrupted streamed tool calls ([#317](https://github.com/maxdewald/vscode-universal-chat-provider/issues/317)) ([0b70769](https://github.com/maxdewald/vscode-universal-chat-provider/commit/0b707695c357563e8afc2eeaa3ed6788deec314a))


### Performance Improvements

* **chat:** skip redundant work in response streaming and cache diagnostics ([#316](https://github.com/maxdewald/vscode-universal-chat-provider/issues/316)) ([1133649](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1133649b375fa5ec8d99c6e7f420bf8146377ada))


### Refactoring

* **chat:** split the request builder by responsibility ([#320](https://github.com/maxdewald/vscode-universal-chat-provider/issues/320)) ([3acb06c](https://github.com/maxdewald/vscode-universal-chat-provider/commit/3acb06c0c127c301686453377b77273d4fb51650))

## [1.17.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.17.0...v1.17.1) (2026-12-08)


### Bug Fixes

* **extension:** bundle jsonc-parser so the packaged extension activates ([0588915](https://github.com/maxdewald/vscode-universal-chat-provider/commit/058891587375f3660622f91e3f2e2feeecd08dac))

## [1.17.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.16.4...v1.17.0) (2026-12-08)


### Features

* **extension:** ask for a new utility model when the configured one is gone ([#306](https://github.com/maxdewald/vscode-universal-chat-provider/issues/306)) ([5852373](https://github.com/maxdewald/vscode-universal-chat-provider/commit/58523735870c808198a65b20b83f9b9c50de8138))


### Bug Fixes

* **extension:** point Copilot task and explore subagents at the utility model ([#304](https://github.com/maxdewald/vscode-universal-chat-provider/issues/304)) ([4a3324e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/4a3324e74e20c6d9655d930b1753c482ccfc197f))

## [1.16.4](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.16.3...v1.16.4) (2026-12-07)


### Bug Fixes

* **chat:** forget cache diagnostics of all but the 32 most recent conversations ([#302](https://github.com/maxdewald/vscode-universal-chat-provider/issues/302)) ([58b8705](https://github.com/maxdewald/vscode-universal-chat-provider/commit/58b8705677c8cd5c8b08da98e7b1132d83d021aa))
* **chat:** retry a failed model catalog download and fetch it alongside discovery ([#299](https://github.com/maxdewald/vscode-universal-chat-provider/issues/299)) ([896c5e1](https://github.com/maxdewald/vscode-universal-chat-provider/commit/896c5e114fe5bb61afe6243f6f5de191d93ae1bb))

## [1.16.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.16.2...v1.16.3) (2026-12-07)


### Bug Fixes

* **chat:** replay Agent Host reasoning before its tool call on later turns ([#296](https://github.com/maxdewald/vscode-universal-chat-provider/issues/296)) ([be79d77](https://github.com/maxdewald/vscode-universal-chat-provider/commit/be79d7757cfe0df167fef7c4dae063ef4b3576d6))

## [1.16.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.16.1...v1.16.2) (2026-12-07)


### Bug Fixes

* **chat:** keep reasoning across turns without cutting Agent Host history ([#294](https://github.com/maxdewald/vscode-universal-chat-provider/issues/294)) ([bb0d984](https://github.com/maxdewald/vscode-universal-chat-provider/commit/bb0d9843a9e1c714eb49e215d17b43097d0aef47))

## [1.16.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.16.0...v1.16.1) (2026-12-07)


### Bug Fixes

* **chat:** stop truncating chat history after tool calls ([#292](https://github.com/maxdewald/vscode-universal-chat-provider/issues/292)) ([d29992d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d29992dd4eb03fe35a6f5af49b61fbf1eccebee2))

## [1.16.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.15.4...v1.16.0) (2026-12-06)


### Features

* **chat:** enable web search by default ([a062c8b](https://github.com/maxdewald/vscode-universal-chat-provider/commit/a062c8b02d1680661ebdf635883f4a4d279125f8))
* **chat:** keep Codex and Claude reasoning across tool steps ([#287](https://github.com/maxdewald/vscode-universal-chat-provider/issues/287)) ([df37acc](https://github.com/maxdewald/vscode-universal-chat-provider/commit/df37acc672c8011d58a5a70e0d29cca5cbb9f0af))


### Bug Fixes

* **chat:** keep replayed reasoning across turns and reloads ([#290](https://github.com/maxdewald/vscode-universal-chat-provider/issues/290)) ([17b2844](https://github.com/maxdewald/vscode-universal-chat-provider/commit/17b2844436eb8ad42b167b65d0813525cf8ce046))
* **deps:** update dependency moderndash to v6 ([#286](https://github.com/maxdewald/vscode-universal-chat-provider/issues/286)) ([af1233e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/af1233e2ad8a6d89e6c080ed92543aff71941a63))
* **server:** share one managed server across VS Code profiles ([#291](https://github.com/maxdewald/vscode-universal-chat-provider/issues/291)) ([69f79b6](https://github.com/maxdewald/vscode-universal-chat-provider/commit/69f79b68276e5678ed7300550683839da3411232))


### Performance Improvements

* **chat:** request concise reasoning summaries ([#289](https://github.com/maxdewald/vscode-universal-chat-provider/issues/289)) ([2b47a33](https://github.com/maxdewald/vscode-universal-chat-provider/commit/2b47a331116291868765f092df0fcf1adf8ae37b))

## [1.15.4](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.15.3...v1.15.4) (2026-12-06)


### Documentation

* re-record the README showcase as a 30 fps AVIF ([#280](https://github.com/maxdewald/vscode-universal-chat-provider/issues/280)) ([87344c4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/87344c494cbfee75ca01d002239a8e73788df7e1))

## [1.15.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.15.2...v1.15.3) (2026-12-05)


### Bug Fixes

* **agents-window:** match the logo size to the mic and label below the chat input ([#278](https://github.com/maxdewald/vscode-universal-chat-provider/issues/278)) ([3ed5457](https://github.com/maxdewald/vscode-universal-chat-provider/commit/3ed5457fe30e437c4fb4bea75fb67a704a33433c))
* **chat:** prompt to sign in again when an account expires mid-chat ([#277](https://github.com/maxdewald/vscode-universal-chat-provider/issues/277)) ([828544f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/828544f992e63ca36fad6ab0c21b4582503bbbf1))


### Performance Improvements

* **ci:** speed up checks and enforce test coverage floors ([#268](https://github.com/maxdewald/vscode-universal-chat-provider/issues/268)) ([831c02e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/831c02eb3632cd12dc8fdb367155b462530f6e6e))


### Refactoring

* **ci:** drop redundant setup inputs, build step, and timer cleanup ([#272](https://github.com/maxdewald/vscode-universal-chat-provider/issues/272)) ([ae9d84e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/ae9d84e68f1517925a542654426bb25bb1a86945))

## [1.15.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.15.1...v1.15.2) (2026-12-05)


### Bug Fixes

* **antigravity:** refresh models after managed restarts ([#267](https://github.com/maxdewald/vscode-universal-chat-provider/issues/267)) ([81094fd](https://github.com/maxdewald/vscode-universal-chat-provider/commit/81094fd85932f02866bfd8b431af6a50b9a8e73b))
* **cliproxy:** recover expired account sign-ins and prompt to re-authenticate ([#266](https://github.com/maxdewald/vscode-universal-chat-provider/issues/266)) ([1fa545b](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1fa545b226e441521ec724c87fe926a4fc3c3248))
* **managed:** stop rewriting config.yaml after the server edits it ([#261](https://github.com/maxdewald/vscode-universal-chat-provider/issues/261)) ([7fbe0a0](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7fbe0a0d9588f2cd47cc33635d23c75a808891eb))


### Performance Improvements

* **diagnostics:** keep debug logging off the request path ([#258](https://github.com/maxdewald/vscode-universal-chat-provider/issues/258)) ([de78a8d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/de78a8de42323b679e6d907de66f42169bd05edc))
* **quota:** refresh quotas at most once a minute after chats ([#260](https://github.com/maxdewald/vscode-universal-chat-provider/issues/260)) ([08eae9e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/08eae9e7661c0802f4baaa72eda215d503479044))

## [1.15.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.15.0...v1.15.1) (2026-12-03)


### Bug Fixes

* **chat:** only detect inline compaction on the latest user turn ([#257](https://github.com/maxdewald/vscode-universal-chat-provider/issues/257)) ([ec47146](https://github.com/maxdewald/vscode-universal-chat-provider/commit/ec47146f9e1b531f1639fa5e1b7dedf6fb074fbf))
* **chat:** route Copilot CLI compactions to the utility model ([#255](https://github.com/maxdewald/vscode-universal-chat-provider/issues/255)) ([c829381](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c829381835d861267bfbcb80ec852c1adb82d4cf))

## [1.15.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.14.0...v1.15.0) (2026-12-03)


### Features

* **chat:** auto-switch Chat model on first account login ([#249](https://github.com/maxdewald/vscode-universal-chat-provider/issues/249)) ([9624c55](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9624c556208d6d803f13b2203ef475860cba1a62))
* **cliproxy:** enable Codex upstream zstd request compression ([#250](https://github.com/maxdewald/vscode-universal-chat-provider/issues/250)) ([9dd478d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9dd478d949b3256a32fa7dadc336dc878ecfb9f8))


### Bug Fixes

* **cliproxy:** check for legacy Antigravity accounts once per session ([#251](https://github.com/maxdewald/vscode-universal-chat-provider/issues/251)) ([e970f5f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e970f5f086d35830f3c4ccecabe70c29ae7900b5))


### Refactoring

* **cliproxy:** drop request leases and restart right after updates ([#254](https://github.com/maxdewald/vscode-universal-chat-provider/issues/254)) ([f0e3f9d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/f0e3f9dedee46dfaad0226ac64408283570f5b79))

## [1.14.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.13.1...v1.14.0) (2026-12-02)


### Features

* **antigravity:** update the plugin like CLIProxyAPI, following the update policy ([#247](https://github.com/maxdewald/vscode-universal-chat-provider/issues/247)) ([d99a8e8](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d99a8e86e152024bba73586bafb29f859a00c389))

## [1.13.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.13.0...v1.13.1) (2026-12-02)


### Bug Fixes

* **antigravity:** refresh models when plugin finishes loading on startup ([#244](https://github.com/maxdewald/vscode-universal-chat-provider/issues/244)) ([003eb56](https://github.com/maxdewald/vscode-universal-chat-provider/commit/003eb568544766d646e5e186eab9db5f5f291feb))

## [1.13.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.12.1...v1.13.0) (2026-12-02)


### Features

* **models:** refresh the server catalog on Refresh Models ([#203](https://github.com/maxdewald/vscode-universal-chat-provider/issues/203)) ([4a19ce5](https://github.com/maxdewald/vscode-universal-chat-provider/commit/4a19ce5b9f190056c54d4242dbd748b5d074aa67))

## [1.12.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.12.0...v1.12.1) (2026-12-02)


### Bug Fixes

* **chat:** repair Claude tool names garbled from CLIProxyAPI aliases ([#240](https://github.com/maxdewald/vscode-universal-chat-provider/issues/240)) ([1452e8e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1452e8eeeb4d73aff0b3d39bd5655e19a110c549))

## [1.12.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.11.0...v1.12.0) (2026-12-02)


### Features

* **utility-model:** route Copilot execution and search subagents through the utility model ([#238](https://github.com/maxdewald/vscode-universal-chat-provider/issues/238)) ([0a611c9](https://github.com/maxdewald/vscode-universal-chat-provider/commit/0a611c9ff697901c20ab78cdccf9e3fcce842177))


### Bug Fixes

* **antigravity:** collapse per-model usage buckets into one row per shared quota ([#236](https://github.com/maxdewald/vscode-universal-chat-provider/issues/236)) ([39b20af](https://github.com/maxdewald/vscode-universal-chat-provider/commit/39b20afbe9b9f2aa70fbccc951aba52671e6abd2))

## [1.11.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.10.0...v1.11.0) (2026-12-01)


### Features

* **antigravity:** sign in with agy in a terminal so Google Cloud logins work ([#234](https://github.com/maxdewald/vscode-universal-chat-provider/issues/234)) ([08b5107](https://github.com/maxdewald/vscode-universal-chat-provider/commit/08b5107611a4c95a30bf9b447815c456bc20504b))


### Bug Fixes

* **dictation:** keep recording past stop while speech is still arriving ([#233](https://github.com/maxdewald/vscode-universal-chat-provider/issues/233)) ([5e27510](https://github.com/maxdewald/vscode-universal-chat-provider/commit/5e275108278939f11e0b47326c7187e2f57c5617))

## [1.10.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.9.2...v1.10.0) (2026-12-01)


### Features

* **agents-window:** add dictation mic below the chat input ([d26032b](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d26032b5d92fb98e0a027534a5ab89a562c54788))
* **agents-window:** add manage menu entry below the chat input ([f7268f6](https://github.com/maxdewald/vscode-universal-chat-provider/commit/f7268f611b2fe755a810270a220751d1d87d1198))

## [1.9.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.9.1...v1.9.2) (2026-11-29)


### Bug Fixes

* **models:** deduplicate Antigravity aliases against discovered models ([97c07e4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/97c07e4424435649bf0bb56625be10a1eed0a41c))

## [1.9.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.9.0...v1.9.1) (2026-11-27)


### Bug Fixes

* **images:** fix image tool call ingestion ([f25e7c9](https://github.com/maxdewald/vscode-universal-chat-provider/commit/f25e7c9834ad1acd52fadbad891edef98302581a))
* **migrations:** handle duplicate provider model IDs ([27c76ff](https://github.com/maxdewald/vscode-universal-chat-provider/commit/27c76ff6d3583d0be2094c0ea59ecd60e7a7819d))

## [1.9.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.8.6...v1.9.0) (2026-11-25)


### Features

* **antigravity:** sign in through the Antigravity CLI plugin ([5319c7b](https://github.com/maxdewald/vscode-universal-chat-provider/commit/5319c7b6b8ebd68da428b7dee449249720acadfb))
* **dictation:** drop Gemini engines, keep Codex transcription only ([b12b659](https://github.com/maxdewald/vscode-universal-chat-provider/commit/b12b6590bdc8eddbf7a4d4f0816d9e7b8674dfff))


### Bug Fixes

* **antigravity:** open the sign-in page once and keep agy out of the macOS keychain ([9da4455](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9da44553b7106b69304bb2ec306895d7577a4032))
* **streaming:** group consecutive reasoning summaries into one thinking block ([adb89ea](https://github.com/maxdewald/vscode-universal-chat-provider/commit/adb89eac467a89e756483baddd75155b1cf61373))


### Refactoring

* group vendor code under cliproxy/providers and dictation under extension ([34c04c6](https://github.com/maxdewald/vscode-universal-chat-provider/commit/34c04c6d7ca55f443b2b734fd344621af1704f44))

## [1.8.6](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.8.5...v1.8.6) (2026-11-23)


### Bug Fixes

* **fast-mode:** don't suggest Claude fast mode from unused quota, label it as usage credits ([337e6f2](https://github.com/maxdewald/vscode-universal-chat-provider/commit/337e6f2483538973d27e70802541be49f4d1979b))

## [1.8.5](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.8.4...v1.8.5) (2026-11-20)


### Bug Fixes

* **dictation:** refresh Codex credentials and retry when the realtime token expires ([329dabe](https://github.com/maxdewald/vscode-universal-chat-provider/commit/329dabe642af9270c30eb242b074f4bd720e3dfe))

## [1.8.4](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.8.3...v1.8.4) (2026-11-18)


### Bug Fixes

* **routing:** keep retries within the selected provider ([f60356f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/f60356f2955438303de481f7499bff5fbb69db8e)), closes [#220](https://github.com/maxdewald/vscode-universal-chat-provider/issues/220)

## [1.8.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.8.2...v1.8.3) (2026-11-18)


### Bug Fixes

* **models:** scope Codex catalog exclusions to Codex models ([f307f59](https://github.com/maxdewald/vscode-universal-chat-provider/commit/f307f59360d49ca7693945570c5659875214ad59))

## [1.8.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.8.1...v1.8.2) (2026-11-13)


### Bug Fixes

* **chat:** split consecutive reasoning summaries into separate thinking steps ([3618e04](https://github.com/maxdewald/vscode-universal-chat-provider/commit/3618e0430e58edd283ea719bc5089b6784aca815))

## [1.8.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.8.0...v1.8.1) (2026-11-12)


### Bug Fixes

* show the Fast Mode suggestion once per quota window ([#215](https://github.com/maxdewald/vscode-universal-chat-provider/issues/215)) ([1947e73](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1947e7344282498360ba3e3bc620d071f9327673))

## [1.8.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.7.3...v1.8.0) (2026-11-08)


### Features

* offer a paste-the-redirect-URL fallback for every OAuth sign-in ([2b16174](https://github.com/maxdewald/vscode-universal-chat-provider/commit/2b1617487d1cf3477fab40b3ee84aaeb6df04a10))

## [1.7.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.7.2...v1.7.3) (2026-11-08)


### Bug Fixes

* relay OAuth callback from the extension in remote (SSH) sessions ([941d38f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/941d38f49857d6116611eb62d3f722fe2133702d))

## [1.7.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.7.1...v1.7.2) (2026-11-08)


### Bug Fixes

* complete OAuth sign-in from remote (SSH) sessions ([2679030](https://github.com/maxdewald/vscode-universal-chat-provider/commit/26790307a84b53380e639dfcb0895d815acde266))
* wait for chat models before suggesting utility model ([b1c553f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/b1c553f8c601e4096ab12b78f742b9c79c305572))


### Refactoring

* drop OAuth redirect paste fallback, rely on port forwarding ([67f27c0](https://github.com/maxdewald/vscode-universal-chat-provider/commit/67f27c06458d4e857fc6d892fefd2d4c734961d1))

## [1.7.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.7.0...v1.7.1) (2026-11-06)


### Bug Fixes

* **models:** simplify fast mode suggestion message ([7eab8e6](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7eab8e6a0f4c51388e2259fd35f58672f36d7ea2))

## [1.7.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.6.0...v1.7.0) (2026-11-05)


### Features

* **models:** suggest fast mode before quota resets expire ([731105e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/731105e4f628cb7f2b6ca90f4736d7e6e9bac8dd))


### Bug Fixes

* limit request log retention to seven days ([d08b7a3](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d08b7a3989aa834e73587a3b8e013ae0ef704f29))

## [1.6.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.5.2...v1.6.0) (2026-11-05)


### Features

* **quota:** refresh Claude and Codex quota from CLIProxyAPI rate-limit signals ([9d86c60](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9d86c6024aca0548b9c9a6f706a6cfd7c6311cb3))

## [1.5.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.5.1...v1.5.2) (2026-11-05)


### Bug Fixes

* **chat:** keep streamed thinking in one block using CLIProxyAPI reasoning ids ([7334e16](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7334e160c4b6c9c77280dac411dcec5dd111fe5d))
* **diagnostics:** track interleaved subagent threads per prompt cache key ([3c02b56](https://github.com/maxdewald/vscode-universal-chat-provider/commit/3c02b5650d500327ff55041ad7a0a68003e172f8))

## [1.5.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.5.0...v1.5.1) (2026-10-26)


### Bug Fixes

* **dictation:** wait for microphone warmup before recording ([1edbab4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1edbab4a022d1458dcd93574afe434930fa305d1))

## [1.5.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.4.1...v1.5.0) (2026-10-26)


### Features

* **dictation:** dictate into Copilot Chat via Codex or Gemini ([c6a9802](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c6a980214b41024b22b418214137aad95656c523))


### Build System

* type-check with tsrs instead of tsc ([12813ce](https://github.com/maxdewald/vscode-universal-chat-provider/commit/12813ce46d2ec3f851f7d46caeadd91ea0d8c278))

## [1.4.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.4.0...v1.4.1) (2026-10-22)


### Bug Fixes

* **cliproxy:** validate citation annotations without false errors ([81f72c1](https://github.com/maxdewald/vscode-universal-chat-provider/commit/81f72c1f651bd0abdb015f01a2650ccaa61b12b4))

## [1.4.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.3.0...v1.4.0) (2026-10-22)


### Features

* **provider:** add light and dark provider icons ([053a8e9](https://github.com/maxdewald/vscode-universal-chat-provider/commit/053a8e98916ea1ffcb1c45b851938d2b80622ec3))

## [1.3.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.2.0...v1.3.0) (2026-10-21)


### Features

* **ui:** refresh logo and add custom provider icons ([c4c4023](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c4c4023062182f23b7f6ae31ff0e67ffaf98838c))

## [1.2.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.1.2...v1.2.0) (2026-10-21)


### Features

* **models:** add option to show only latest model releases ([817d9e6](https://github.com/maxdewald/vscode-universal-chat-provider/commit/817d9e600585c0cbb4ac502571c25a065a320e4d))

## [1.1.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.1.1...v1.1.2) (2026-10-21)


### Bug Fixes

* **chat:** forward Retry-After on rate limits ([49be83e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/49be83e94bb13910f412686ac908acb60b0e8933))

## [1.1.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.1.0...v1.1.1) (2026-10-21)


### Bug Fixes

* **chat:** improve Copilot error messages for filtered responses ([c73b994](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c73b994c9043bf14ceff9fe9f0f9d37c8ed0be39))

## [1.1.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.0.1...v1.1.0) (2026-10-07)


### Features

* add Claude limit reset redemption in quota menu ([67baa64](https://github.com/maxdewald/vscode-universal-chat-provider/commit/67baa64a86a92c1ec69c01bbab824c3b8b3f2681))

## [1.0.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v1.0.0...v1.0.1) (2026-09-30)


### Bug Fixes

* parse Codex spend control amounts sent as strings ([e110d31](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e110d31f31b4a1d310c0071826c96f3e6e89933f))

## [1.0.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.48.2...v1.0.0) (2026-09-28)


### ⚠ BREAKING CHANGES

* requires CLIProxyAPI 8.0.3 or newer

### Features

* add web search for Claude models ([7f4afe4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7f4afe4f44b149fd6f733971e7bc7cff9cc8704b))
* migrate to the CLIProxyAPI v8 management API and config layout ([9625d2b](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9625d2be71fe3c1cd86a04c783a18022e32fe629))

## [0.48.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.48.1...v0.48.2) (2026-09-24)


### Bug Fixes

* report a Codex client version that keeps every reasoning effort ([#173](https://github.com/maxdewald/vscode-universal-chat-provider/issues/173)) ([ae245ad](https://github.com/maxdewald/vscode-universal-chat-provider/commit/ae245ad5a076f02bc61a92a8e65a8932c2b983a1))


### Refactoring

* add explanatory text to manged server override config ([3d919d9](https://github.com/maxdewald/vscode-universal-chat-provider/commit/3d919d9a09e3dce6fca3168c0da549bfacf9bb27))

## [0.48.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.48.0...v0.48.1) (2026-09-22)


### Documentation

* simplify Codex web search description ([22aba08](https://github.com/maxdewald/vscode-universal-chat-provider/commit/22aba089fa6fb11f48835979a08effd95e78770c))

## [0.48.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.47.1...v0.48.0) (2026-09-22)


### Features

* add configuration for Codex web search ([e5cd7ec](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e5cd7ec4c640d2c3c1a2e0173ae28e8fd0cbb126))

## [0.47.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.47.0...v0.47.1) (2026-09-16)


### Bug Fixes

* aggregate quota across accounts ([3f97fb2](https://github.com/maxdewald/vscode-universal-chat-provider/commit/3f97fb2612bd8ef941fb9778904530f46943b43d))

## [0.47.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.46.0...v0.47.0) (2026-09-16)


### Features

* support Meta Muse ([1e0cd2c](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1e0cd2c3d7a909f7ff16c213c494ec5939dd5bf2))


### Refactoring

* extract Codex response stream helpers and citations ([82e5de8](https://github.com/maxdewald/vscode-universal-chat-provider/commit/82e5de85c0651dee3aafd02a83a3af4a216be953))

## [0.46.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.45.1...v0.46.0) (2026-09-15)


### Features

* support extra managed server configuration ([626cc4f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/626cc4f887e2ece9747778c1248469b355a254cf))


### Bug Fixes

* delegate session headers to proxy configuration ([e378d1a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e378d1ae67793cdb0a76d710e700b323615b1eca))

## [0.45.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.45.0...v0.45.1) (2026-09-14)


### Refactoring

* extract Codex response stream helpers and fix citations ([a46a856](https://github.com/maxdewald/vscode-universal-chat-provider/commit/a46a8561ca733d5229beefa9e9205c059a54dc78))

## [0.45.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.44.2...v0.45.0) (2026-09-14)


### Features

* add support Devin accounts ([7c0cdb0](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7c0cdb0dcefae706c33af9f98fc221813ef02889))


### Bug Fixes

* **managed:** fall back to cached binary when release resolution fails ([#152](https://github.com/maxdewald/vscode-universal-chat-provider/issues/152)) ([dde9102](https://github.com/maxdewald/vscode-universal-chat-provider/commit/dde91023b91f7da24f633c8530f015dde3f81ed2))


### Documentation

* update provider badge icons ([27915c1](https://github.com/maxdewald/vscode-universal-chat-provider/commit/27915c134a984bc51b3428bf0252d950b48940c9))

## [0.44.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.44.1...v0.44.2) (2026-09-10)


### Bug Fixes

* use model-scoped prompt cache keys for session IDs or conversationIDs ([78aab98](https://github.com/maxdewald/vscode-universal-chat-provider/commit/78aab987bdcd47d3379d2419e4aeb14250dff767))

## [0.44.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.44.0...v0.44.1) (2026-09-10)


### Bug Fixes

* remove manual web search citation rendering ([090fe86](https://github.com/maxdewald/vscode-universal-chat-provider/commit/090fe8658e3c4d315fd459be0f930b40aa8ebf87))
* use prompt cache key for requests without conversation ID ([4cec7f6](https://github.com/maxdewald/vscode-universal-chat-provider/commit/4cec7f6c22807c4019154be08f86c9b58839821a))

## [0.44.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.43.1...v0.44.0) (2026-09-08)


### Features

* pass conversationID ([05fa834](https://github.com/maxdewald/vscode-universal-chat-provider/commit/05fa8349abf5e4fc8286e1cf6f744243203d5a48))

## [0.43.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.43.0...v0.43.1) (2026-09-07)


### Refactoring

* average 3 recent cache hit rates in toolbar display ([99589a0](https://github.com/maxdewald/vscode-universal-chat-provider/commit/99589a0ebb38af14759fca229ff74c31dcb9b5c5))

## [0.43.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.42.3...v0.43.0) (2026-09-06)


### Features

* configure external management key via setting ([c21a750](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c21a750e62e029ee2a22a96340c4831d2e6c0aaf))


### Bug Fixes

* access action type via index signature for TS4111 ([9ca9bbb](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9ca9bbb0691a2e653ad354a780b9a8278697e249))
* show action-specific details for hosted web steps ([d2c66bc](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d2c66bcb694d77029d8d797dc711dba5bc98c841))


### Refactoring

* simplify server readiness and test configuration ([3b65e3f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/3b65e3fc28688b2697a9238cdd0024a7f23f463e))

## [0.42.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.42.2...v0.42.3) (2026-08-30)


### Refactoring

* centralize Ky fetch configuration ([943b9b1](https://github.com/maxdewald/vscode-universal-chat-provider/commit/943b9b192b6daaf72dc9b8988fa9af76cef395c9))

## [0.42.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.42.1...v0.42.2) (2026-08-29)


### Bug Fixes

* preserve duplex through VS Code proxy fetch ([#130](https://github.com/maxdewald/vscode-universal-chat-provider/issues/130)) ([7bbe105](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7bbe1053b581f4d82ee31b1bedb6f462ed7f8005))

## [0.42.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.42.0...v0.42.1) (2026-08-26)


### Bug Fixes

* expose only configured utility model aliases ([8fced31](https://github.com/maxdewald/vscode-universal-chat-provider/commit/8fced313d7cc25155b76b7358dbe2caf4f0adf8d))
* route remaining utility flows through selected model ([83de48b](https://github.com/maxdewald/vscode-universal-chat-provider/commit/83de48bfb9d6bb97fcb243a3e594e60f66fdce78))

## [0.42.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.41.0...v0.42.0) (2026-08-23)


### Features

* consolidate debugging logs and delete after 14 days ([f142320](https://github.com/maxdewald/vscode-universal-chat-provider/commit/f142320e5d6a2d9693157664444468a842202df4))


### Bug Fixes

* make log rotation polling reliable ([2b21830](https://github.com/maxdewald/vscode-universal-chat-provider/commit/2b21830020641da0967ca4cbb0fc5e5e70f37b28))


### Refactoring

* simplify log tailer disposal ([0ba0372](https://github.com/maxdewald/vscode-universal-chat-provider/commit/0ba0372bddf7fa27280aa728eb59af3bd4ce3768))

## [0.41.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.40.0...v0.41.0) (2026-08-23)


### Features

* support web search for all advertised models ([e98f0e5](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e98f0e5a89fdc2f9d261e86520c12beb9e32f3dd))

## [0.40.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.39.1...v0.40.0) (2026-08-21)


### Features

* support codex 1M context  sizes ([8a18b3e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/8a18b3eac9155a75fd7159b2465d09623884466e))

## [0.39.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.39.0...v0.39.1) (2026-08-18)


### Bug Fixes

* avoid duplicate skipped model logs ([fbc4a17](https://github.com/maxdewald/vscode-universal-chat-provider/commit/fbc4a17937c7884167286748644bbcf5053dc3df))
* log all request failures consistently ([e7d3cb4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e7d3cb4b568f026f7427ed8961e1bc1250db489e))
* log utility model failures ([aa5e445](https://github.com/maxdewald/vscode-universal-chat-provider/commit/aa5e445252b72790b2e1e6ca9e983731db3b8014))
* preserve top-level proxy error messages ([401b37e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/401b37e97909455c347e31fe354a2e652c3718be))
* show utility model failures and compaction failure reasons ([b0bb677](https://github.com/maxdewald/vscode-universal-chat-provider/commit/b0bb677a271aa285ac50f673825886a4a9c0e679))

## [0.39.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.38.3...v0.39.0) (2026-08-17)


### Features

* default manual managed server version to latest ([7f986ac](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7f986ac4da0aa8ca863621a59c58a64a9f37a49a))
* derive fast mode variants from models.dev ([6ee92f4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/6ee92f44b4e3916e4d745b5b1f02dfb433a271d8))
* handle incomplete stream responses ([2bc9838](https://github.com/maxdewald/vscode-universal-chat-provider/commit/2bc9838f1904b1a6993e06ef9cf6f03e393f0243))


### Bug Fixes

* **deps:** update dependency eventsource-parser to v4 ([#116](https://github.com/maxdewald/vscode-universal-chat-provider/issues/116)) ([00aedfd](https://github.com/maxdewald/vscode-universal-chat-provider/commit/00aedfd0cabaa130ddce44aa0093475150030aa2))


### Refactoring

* remove redundant session header from proxy requests ([f7b589a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/f7b589aef37c303f5a80f14feb59e92bbb7e1c13))

## [0.38.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.38.2...v0.38.3) (2026-08-12)


### Bug Fixes

* **deps:** update dependency tokenx to v2 ([#109](https://github.com/maxdewald/vscode-universal-chat-provider/issues/109)) ([cdb9013](https://github.com/maxdewald/vscode-universal-chat-provider/commit/cdb9013b788cfe471ea3d1de730243df58e6513d))
* remove managed server version cap ([31a8513](https://github.com/maxdewald/vscode-universal-chat-provider/commit/31a85139241b747c33c2fc3b542e2bc60041397f))

## [0.38.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.38.1...v0.38.2) (2026-08-08)


### Bug Fixes

* cap managed server updates at 7.2.115 ([bd41029](https://github.com/maxdewald/vscode-universal-chat-provider/commit/bd41029ecaaae8dc85013db607379be115b43b23))

## [0.38.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.38.0...v0.38.1) (2026-08-08)


### Bug Fixes

* model provider metadata fallback ([fb32cf4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/fb32cf4b5df908c7d0c8d47fb7431dafdd962f87))

## [0.38.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.37.0...v0.38.0) (2026-08-07)


### Features

* track active requests and apply managed server updates when idle ([bba32a4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/bba32a4a5b3120c32184937903d19a0589e5ebae))

## [0.37.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.36.0...v0.37.0) (2026-08-07)


### Features

* use models.dev metadata for compatible models ([4c71dc2](https://github.com/maxdewald/vscode-universal-chat-provider/commit/4c71dc218bbe0aa4085d7c02f4785b2fe2f70ea6))


### Bug Fixes

* ignore empty text parts in request builder ([2658f90](https://github.com/maxdewald/vscode-universal-chat-provider/commit/2658f90d3c4d41ff3b54adbe3ebfa2a5d05746ec))

## [0.36.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.35.0...v0.36.0) (2026-08-05)


### Features

* replace debug setting with configurable debugLevel ([9d1a1e7](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9d1a1e7ce5168327eb13f811a75b36c091053e41))

## [0.35.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.34.1...v0.35.0) (2026-08-05)


### Features

* **models:** add provider status icons and improve family resolution ([1a1c2fa](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1a1c2facbe959e82446b58b7551cbade358b8461))

## [0.34.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.34.0...v0.34.1) (2026-07-31)


### Bug Fixes

* **quota:** report empty windows instead of error during backoff ([a22cef0](https://github.com/maxdewald/vscode-universal-chat-provider/commit/a22cef0e68552dbef416932b492544856beb566f))


### Performance Improvements

* **quota:** refresh quota only for active model provider ([6a7fb5e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/6a7fb5e5721c8b9c0e19e091dc96f19bb39ef9f3))

## [0.34.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.33.0...v0.34.0) (2026-07-30)


### Features

* **chat:** detect MIME types and support file inputs, fixes png inputs ([74f5be2](https://github.com/maxdewald/vscode-universal-chat-provider/commit/74f5be2fdc9b01d80e48a964d1f4833d6973e725))

## [0.33.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.32.1...v0.33.0) (2026-07-29)


### Features

* **cliproxy:** add default retry and cooldown settings ([93804ff](https://github.com/maxdewald/vscode-universal-chat-provider/commit/93804ff234ed6a5553b7aee3571e66d891f7812c))

## [0.32.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.32.0...v0.32.1) (2026-07-29)


### Bug Fixes

* **chat:** report utility model request failures ([705f39b](https://github.com/maxdewald/vscode-universal-chat-provider/commit/705f39b708bba30db9d00cd63a7bcbd6cf1f7a6e))
* **json:** include invalid value in validation error reports ([82160e4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/82160e447cd2a9804778a31cf4636d95d4ded4d8))

## [0.32.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.31.0...v0.32.0) (2026-07-28)


### Features

* **models:** expose context size in configuration schema ([fb7cba1](https://github.com/maxdewald/vscode-universal-chat-provider/commit/fb7cba17fed9a075fdabd85c49badc9a13caea47))
* **models:** support fast mode model variants ([323b350](https://github.com/maxdewald/vscode-universal-chat-provider/commit/323b3505fe3edc0388213959ac0330f7dc495dee))

## [0.31.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.30.3...v0.31.0) (2026-07-27)


### Features

* **quota:** modularize quota providers and add kimi support ([12cab17](https://github.com/maxdewald/vscode-universal-chat-provider/commit/12cab17c08865085f4f5b0a60a72578943585a93))


### Bug Fixes

* **quota:** refine rate-limit backoff and quota menu display, fix grok and claude quotas ([cb4f1da](https://github.com/maxdewald/vscode-universal-chat-provider/commit/cb4f1dab7b72311c66d31fc078bb0eaa300ef6c6))

## [0.30.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.30.2...v0.30.3) (2026-07-24)


### Refactoring

* display balance info in status bar quota tooltip ([7d56b5e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7d56b5eecb11a9ead1e3572bdc6b27480725266d))

## [0.30.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.30.1...v0.30.2) (2026-07-23)


### Refactoring

* support displaying used balance in quota menu ([1dee37d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1dee37d335bfd734fe68194addcb4df42359e685))

## [0.30.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.30.0...v0.30.1) (2026-07-23)


### Refactoring

* reorganize source and test files into subdirectories ([8f0e556](https://github.com/maxdewald/vscode-universal-chat-provider/commit/8f0e556f9b8da1d8ec713257c42b2dca16560c08))
* simplify command and quota quick pick menus ([50ebe1c](https://github.com/maxdewald/vscode-universal-chat-provider/commit/50ebe1c8ad09d90a9937760b2db052988bcad80c))
* use [@src](https://github.com/src) path alias for source imports ([77c52b3](https://github.com/maxdewald/vscode-universal-chat-provider/commit/77c52b39807991e87d0c964232addfc69cd3e2b0))

## [0.30.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.29.0...v0.30.0) (2026-07-23)


### Features

* display Claude extra usage balance and update utility model settings ([0bc4262](https://github.com/maxdewald/vscode-universal-chat-provider/commit/0bc4262b75e1a33cab8ff1e7b3f2810633d7b296))

## [0.29.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.28.1...v0.29.0) (2026-07-22)


### Features

* update CLIProxyAPI version to 7.2.94 and refine account auth flow ([feb97c2](https://github.com/maxdewald/vscode-universal-chat-provider/commit/feb97c2988daa8ad0055a86f3d9b01e160d82136))

## [0.28.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.28.0...v0.28.1) (2026-07-22)


### Bug Fixes

* handle null values in Claude quota responses ([c7e10af](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c7e10afc326dbba6e6e1bfd655bb4f8c25fc697e))

## [0.28.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.27.0...v0.28.0) (2026-07-22)


### Features

* log reason when restarting managed server ([336cd4a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/336cd4a24b4b63307f762e6e18ee183af6c68acc))

## [0.27.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.26.0...v0.27.0) (2026-07-22)


### Features

* persist OpenAI-compatible endpoints in secret storage ([78f6889](https://github.com/maxdewald/vscode-universal-chat-provider/commit/78f6889c19248572b1325509bae8278124d0b052))


### Bug Fixes

* handle null utilization in Claude quota reports ([ba96e61](https://github.com/maxdewald/vscode-universal-chat-provider/commit/ba96e613032d4d69f7368658d0af5a8bd6016f6a))

## [0.26.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.25.0...v0.26.0) (2026-07-22)


### Features

* report schema validation errors ([d183d3c](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d183d3c687af25065991c5672962476ee8c44c44))
* support OpenAI-compatible endpoints and refactor schema validation ([c29446f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c29446f1c1fa55822578cb10d90be7dc4b60c6a4))

## [0.25.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.24.0...v0.25.0) (2026-07-22)


### Features

* enable session affinity in managed CLIProxyAPI configs ([13a952e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/13a952e842c6680d41749a6f764bbc13d1452b63))
* represent missing Codex usage as unavailable ([8ce739a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/8ce739a527f9f470acf9d0506ae7c3aedea797ca))


### Bug Fixes

* avoid quota refreshes from auth logs ([63ce312](https://github.com/maxdewald/vscode-universal-chat-provider/commit/63ce3125a03619eb65b7ec19f52bf9db0d16293e))

## [0.24.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.23.0...v0.24.0) (2026-07-21)


### Features

* support thinking levels for OpenAI-compatible endpoints ([6186da9](https://github.com/maxdewald/vscode-universal-chat-provider/commit/6186da9b72ea133c14ba8560180e0ea9595c98ab))


### Bug Fixes

* harden log tailer rotation handling ([7f3bc38](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7f3bc3862d00c62c25c364551a36fe364b758da7))

## [0.23.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.22.0...v0.23.0) (2026-07-21)


### Features

* add provider aliases for OpenAI-compatible models ([60a1f3d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/60a1f3d386f934a5ae41372668b93ed21821aeb1))
* generate unique provider names for OpenAI-compatible endpoints ([412ae13](https://github.com/maxdewald/vscode-universal-chat-provider/commit/412ae13b7e25103e938d057293a35bb81d0ae46d))

## [0.22.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.21.0...v0.22.0) (2026-07-21)


### Features

* improve catalog model matching for model variants ([d7e531d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d7e531d5ab293282dd2446bacf7c49b3a17102f2))


### Documentation

* add OpenAI-compatible badge to README ([7d658ca](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7d658ca1d12d51c44ead9b589d55f65d751b06a0))

## [0.21.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.20.1...v0.21.0) (2026-07-21)


### Features

* support OpenAI-compatible endpoints ([2db9b83](https://github.com/maxdewald/vscode-universal-chat-provider/commit/2db9b8301e2df8c3442f3efbd59a7be1bf1782b3))
* support Retry-After backoff for quota fetching ([69875e0](https://github.com/maxdewald/vscode-universal-chat-provider/commit/69875e03051285148302d290657cff9ba1cf8fa7))

## [0.20.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.20.0...v0.20.1) (2026-07-21)


### Bug Fixes

* render empty track in quota usage bar ([5198312](https://github.com/maxdewald/vscode-universal-chat-provider/commit/5198312c079cf4bfc42433aeadecb9127aa2f727))

## [0.20.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.19.4...v0.20.0) (2026-07-21)


### Features

* group quota sections by account ([4d6065f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/4d6065fc332c3ff706d75a65b185e722ae94bff6))
* support multi-account quotas and improve login detection ([011a96a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/011a96a8381850c70f5be4f4c1ef690bc84e54d5))


### Bug Fixes

* handle null codex rate limit windows ([def71e9](https://github.com/maxdewald/vscode-universal-chat-provider/commit/def71e9f7225e355187f51bf963691d555772a7e))


### Refactoring

* use TypeBox schemas for runtime validation ([56b7bb2](https://github.com/maxdewald/vscode-universal-chat-provider/commit/56b7bb27e5a02ea3384a30c6d25af4867efccab9))

## [0.19.4](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.19.3...v0.19.4) (2026-07-17)


### Bug Fixes

* claim quota reset after modal hides picker ([6d9571c](https://github.com/maxdewald/vscode-universal-chat-provider/commit/6d9571c17b001cb064195707f2e041c14fb9514d))

## [0.19.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.19.2...v0.19.3) (2026-07-15)


### Bug Fixes

* parse chatgpt_account_id from id_token ([b2f16ad](https://github.com/maxdewald/vscode-universal-chat-provider/commit/b2f16ad41ea0a8fd48075730a559ec55dc59b434))

## [0.19.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.19.1...v0.19.2) (2026-07-14)


### Bug Fixes

* refresh models after server settles ([e382c4e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e382c4efbeb29c8851d4a7df8de117e16015c468))


### Refactoring

* preserve narrow type inference ([4c3bfa7](https://github.com/maxdewald/vscode-universal-chat-provider/commit/4c3bfa7c3c0733e44b50abe43e17ff4331bc097e))

## [0.19.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.19.0...v0.19.1) (2026-07-14)


### Bug Fixes

* do not trigger credential recovery on 403 errors ([acf8737](https://github.com/maxdewald/vscode-universal-chat-provider/commit/acf8737cc09418b8a6e8808384cc1616dd077b22))
* localize reset expiration time ([24acca0](https://github.com/maxdewald/vscode-universal-chat-provider/commit/24acca0ca291e87e648ab3a0b26bba05b98167fb))
* publish VS Marketplace release from built vsix ([1df14c7](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1df14c740cf947443f10408f3d00466eec07c299))

## [0.19.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.18.1...v0.19.0) (2026-07-14)


### Features

* publish releases to Open VSX ([777c7e8](https://github.com/maxdewald/vscode-universal-chat-provider/commit/777c7e84b2280372787d385494e7d14e91e90d9e))
* sync Explore with utility model ([b8b65fa](https://github.com/maxdewald/vscode-universal-chat-provider/commit/b8b65faf87ec70fb1f033c74320f889edd4daca8))


### Bug Fixes

* deduplicate model collision logs ([7c8c692](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7c8c69242edd761177dde0d4a41e9672e9082c90))
* delay model refresh after server restart ([9f496ab](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9f496abfde5d456016734ec84f09ed5bffb8d0b8))
* isolate cache prefix diagnostics ([ec9b25f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/ec9b25f0c63997b77c5342228d93d2710feef1b8))
* make managed server restarts reliable ([7446ae4](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7446ae47431cdbac5a32d8ea6bc31bad50459a07))

## [0.18.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.18.0...v0.18.1) (2026-07-14)


### Documentation

* simplify package description ([9314d32](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9314d325165a97eedf497cc415fa3c4e5bf373dd))

## [0.18.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.17.3...v0.18.0) (2026-07-14)


### Features

* add Codex reset credit redemption in quota menu ([715b853](https://github.com/maxdewald/vscode-universal-chat-provider/commit/715b853f97ea0fe57e8806b4b4d649a937bc4464))


### Refactoring

* simplify configurations, quota fetching, and stream parsing ([a66a73f](https://github.com/maxdewald/vscode-universal-chat-provider/commit/a66a73f6d832453f97b14171b1777d6e9d888aa7))

## [0.17.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.17.2...v0.17.3) (2026-07-13)


### Bug Fixes

* **cliproxy:** sync config port when adopting server to prevent broken OAuth callbacks ([186406d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/186406d9a664d5c289b209c8a90900dd14e4e740))
* preserve conflicting model aliases ([1946bd8](https://github.com/maxdewald/vscode-universal-chat-provider/commit/1946bd834e38f06a280c275960a98f463c5a33fd))


### Documentation

* add demo section with showcase image ([38f0d70](https://github.com/maxdewald/vscode-universal-chat-provider/commit/38f0d701177382d1b1c04240e10504d61c8d27cd))
* remove demo section description ([dda11cc](https://github.com/maxdewald/vscode-universal-chat-provider/commit/dda11cc60e77a9788fefd893e7158a110f9a4dec))

## [0.17.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.17.1...v0.17.2) (2026-07-13)


### Refactoring

* **status-bar:** show warning on crash and remove running tooltip ([bb9ec35](https://github.com/maxdewald/vscode-universal-chat-provider/commit/bb9ec3570aa8388abc02e3de3531e55f1345156d))

## [0.17.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.17.0...v0.17.1) (2026-07-13)


### Bug Fixes

* preserve model identity and system prompts ([d1c39b7](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d1c39b73f774b327c1332de34d7463a57cf5c2fd))

## [0.17.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.16.0...v0.17.0) (2026-07-13)


### Features

* show quota resets in status tooltip ([4edd509](https://github.com/maxdewald/vscode-universal-chat-provider/commit/4edd509d2860aeaea1974ec689f55936c66650a3))


### Bug Fixes

* separate reasoning summary parts ([e2175dc](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e2175dc6cae27267b4201e89cebe93f492a48607))


### Documentation

* update account load balancing description ([5657c6a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/5657c6a944de22dc7b5d29f7ab0f48af13d30483))

## [0.16.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.15.0...v0.16.0) (2026-07-12)


### Features

* add Grok quota support with resetsAt countdowns ([3a9ac0c](https://github.com/maxdewald/vscode-universal-chat-provider/commit/3a9ac0ccbe2a886a284b77cd8f058284762cf69e))
* add reasoningSummary setting and default to detailed ([3d51715](https://github.com/maxdewald/vscode-universal-chat-provider/commit/3d517152efab48297d0b33b9b954651140fb477d))


### Refactoring

* drop unused ProxyStreamError structured error ([26e849b](https://github.com/maxdewald/vscode-universal-chat-provider/commit/26e849b3a5dc594cf8739bd1df10e74b8b03e607))
* extract sevenDayFamily helper in quota ([c706431](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c706431b5176fc47ab46aac6ee19d2e0d9bcbec4))
* remove dead UsageContext label and requestInitiator fields ([afe10c7](https://github.com/maxdewald/vscode-universal-chat-provider/commit/afe10c7f421098a8874d476ea144d97b472de308))


### Documentation

* replace ascii diagram with visual assets ([d709eee](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d709eee1fbda5985d6379e30999e3ea7be487d1a))

## [0.15.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.14.0...v0.15.0) (2026-07-12)


### Features

* improve quota resilience with retry logic and deduplication ([37f258a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/37f258aa74bdc28712ad7122fb3022507d0ec13e))


### Documentation

* adjust spacing in readme ([9716d25](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9716d25365d9ffd8ee645dd290b8675e1151d546))
* format features table in readme ([5e6e783](https://github.com/maxdewald/vscode-universal-chat-provider/commit/5e6e78366471e0699b5afa520d310ce727e405ae))
* restructure and simplify readme ([558aa45](https://github.com/maxdewald/vscode-universal-chat-provider/commit/558aa450a0b6540101c3f2a11fdaac53dea51fcc))

## [0.14.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.13.0...v0.14.0) (2026-07-11)


### Features

* add Claude quota tracking and migrate HTTP clients to ky ([187d6c7](https://github.com/maxdewald/vscode-universal-chat-provider/commit/187d6c7259871f9447bbec8ec983af8262dc55bd))
* replace update suggestion with 3-mode update policy ([87ce0e8](https://github.com/maxdewald/vscode-universal-chat-provider/commit/87ce0e8a0c99e4de5909c04b4df92bf8a09c0051))
* strip reasoning summary sentinels from streaming ([6c15277](https://github.com/maxdewald/vscode-universal-chat-provider/commit/6c152772f53873b3f2892af439e2b85322bd97aa))


### Refactoring

* deduplicate quota fetching logic ([ecc468a](https://github.com/maxdewald/vscode-universal-chat-provider/commit/ecc468a9d54738d3ffe54756303d7892b9259aab))
* use Map.groupBy and remove unused helpers ([dd11744](https://github.com/maxdewald/vscode-universal-chat-provider/commit/dd117447b94f1336f52bc7870b3a17609843b2e6))

## [0.13.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.12.0...v0.13.0) (2026-06-25)


### Features

* add low quota warning to status bar ([2f404a2](https://github.com/maxdewald/vscode-universal-chat-provider/commit/2f404a26234014894e328f42ccd9a082340e395b))
* show quota details in status bar tooltip ([d86d3ba](https://github.com/maxdewald/vscode-universal-chat-provider/commit/d86d3bac63aa99cfea8b81fce0485983067ea996))

## [0.12.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.11.0...v0.12.0) (2026-06-24)


### Features

* add model quota tracking ([5ab9f2e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/5ab9f2eeb5d241f3c9a28a31954874ecf8b1bb1e))


### Bug Fixes

* update Antigravity badge and add CLIProxyAPI attribution ([97beb31](https://github.com/maxdewald/vscode-universal-chat-provider/commit/97beb31762e085810147fa389bda85584aec3cc6))

## [0.11.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.10.0...v0.11.0) (2026-06-22)


### Features

* preserve stream error metadata ([9d3d966](https://github.com/maxdewald/vscode-universal-chat-provider/commit/9d3d966fe5658588b6a1aee326c19d86f0e6020f))

## [0.10.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.9.0...v0.10.0) (2026-06-22)


### Features

* honor proxy default reasoning level, fall back to second-highest ([ffff853](https://github.com/maxdewald/vscode-universal-chat-provider/commit/ffff8538df65579c9e957d428c9316a0712990f8))


### Bug Fixes

* log cache diffs around divergence ([dc53d9b](https://github.com/maxdewald/vscode-universal-chat-provider/commit/dc53d9b3c93fc1ece5be5fbd3ce81d35ddd7393b))

## [0.9.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.8.3...v0.9.0) (2026-06-21)


### Features

* drop output-token fallback setting, skip models with no limit ([959ccd3](https://github.com/maxdewald/vscode-universal-chat-provider/commit/959ccd3c87db2b75c4bf80d9512eb21e650717e0))
* log and resolve model display name collisions ([423d2cd](https://github.com/maxdewald/vscode-universal-chat-provider/commit/423d2cdc1f02ce042ecd200e8c1d850e7095341b))
* support reasoning effort for utility models ([51571cc](https://github.com/maxdewald/vscode-universal-chat-provider/commit/51571cc9d90a6551036127cc42afe336aff48dd8))

## [0.8.3](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.8.2...v0.8.3) (2026-06-19)


### Bug Fixes

* moderndash startup crash because it was not bundled ([e01ad03](https://github.com/maxdewald/vscode-universal-chat-provider/commit/e01ad0320e273451ef2b207c03a5a6be2016a80c))

## [0.8.2](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.8.1...v0.8.2) (2026-06-19)


### Bug Fixes

* lockfile ([7bc0c46](https://github.com/maxdewald/vscode-universal-chat-provider/commit/7bc0c46af5686655b6ac803fbc744e0349c49238))

## [0.8.1](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.8.0...v0.8.1) (2026-06-19)


### Bug Fixes

* reasoning and thinking selectors brought back ([dd50d11](https://github.com/maxdewald/vscode-universal-chat-provider/commit/dd50d116375994d62aa3c19b1b9c079ab7b928e5))

## [0.8.0](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.7.4...v0.8.0) (2026-06-18)


### Features

* only use proposed apis and fix marketplace install ([26a14d7](https://github.com/maxdewald/vscode-universal-chat-provider/commit/26a14d73bfc6ad7eee6cb4c6695aa7ea497018e5))

## [0.7.4](https://github.com/maxdewald/vscode-universal-chat-provider/compare/v0.7.3...v0.7.4) (2026-06-18)


### Documentation

* add Kimi badge to README for visibility ([c11409e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/c11409e7e490f5c9d40f0204fc413b0594e4d94e))
* clarify VS Code Copilot Chat positioning, fix retired badges ([387037e](https://github.com/maxdewald/vscode-universal-chat-provider/commit/387037e374ecc6da68b699df5914c3f12a81e570))
* update package description for clarity and detail ([587654d](https://github.com/maxdewald/vscode-universal-chat-provider/commit/587654d2d0f72b9500a1795a1fc9442b5b75a009))
* update README badges for consistency and clarity ([ba881d9](https://github.com/maxdewald/vscode-universal-chat-provider/commit/ba881d9a77648ce92478d6cb9a94f3be3cf523d4))
* update README for command formatting and clarity ([def1fef](https://github.com/maxdewald/vscode-universal-chat-provider/commit/def1fef8f40bc33fc9644a51a71886985cf51438))

## [0.7.3](https://github.com/maxdewald/universal-chat-provider/compare/v0.7.2...v0.7.3) (2026-06-18)


### Bug Fixes

* normalize tilde-expanded config paths on Windows ([b0ed2b9](https://github.com/maxdewald/universal-chat-provider/commit/b0ed2b951c233522958caee9efcac6a01d9a7cd1))


### Documentation

* update README for Marketplace launch ([cd91053](https://github.com/maxdewald/universal-chat-provider/commit/cd910533a92d23efccd230bfd80d5d837dc05b41))

## [0.7.2](https://github.com/maxdewald/universal-chat-provider/compare/v0.7.1...v0.7.2) (2026-06-17)


### Bug Fixes

* drop unused contribSourceControlInputBoxMenu proposed api ([6d8ca95](https://github.com/maxdewald/universal-chat-provider/commit/6d8ca95dd896a066bd28c627d75cc58c822f5a70))

## [0.7.1](https://github.com/maxdewald/universal-chat-provider/compare/universal-chat-provider-v0.7.0...universal-chat-provider-v0.7.1) (2026-06-17)


### Bug Fixes

* publish to marketplace with proposed apis allowed ([f17edee](https://github.com/maxdewald/universal-chat-provider/commit/f17edee0ab622b8b8f373e68012250f5788f2776))

## [0.7.0](https://github.com/maxdewald/universal-chat-provider/compare/universal-chat-provider-v0.6.0...universal-chat-provider-v0.7.0) (2026-06-17)


### Features

* add CLIProxyAPI model provider ([6236438](https://github.com/maxdewald/universal-chat-provider/commit/6236438b949ecdfd50204305d6327c2cf6e169b1))
* add new dependencies and refactor async handling with improved retry logic ([0882506](https://github.com/maxdewald/universal-chat-provider/commit/088250600900bc48ab7aeaab83f20f0dfaf3ab04))
* add prompt cache key and session affinity ([1f24de6](https://github.com/maxdewald/universal-chat-provider/commit/1f24de66f2b83f227fa4d3f63d1af96ff347a30c))
* add prompt cache metrics tracking and open settings command ([eab26a8](https://github.com/maxdewald/universal-chat-provider/commit/eab26a870b66f1f00afb48c1f12d6c47c8c4f359))
* add update suggestion feature and related tests ([906076e](https://github.com/maxdewald/universal-chat-provider/commit/906076ee12cdd76a50367a4bbce476382885ebdd))
* **chat:** introduce local token estimation and background caching ([480621b](https://github.com/maxdewald/universal-chat-provider/commit/480621b998b625a22fd3882e7c548554013a70ad))
* deduplicate reasoning models in mapping function and add corresponding test ([752cb28](https://github.com/maxdewald/universal-chat-provider/commit/752cb2860946c8000df33ccf9aad2f342437036e))
* improve commit message generation and server management UI ([a0c0650](https://github.com/maxdewald/universal-chat-provider/commit/a0c0650540c7d1e0bdbb319e420223805950f1d3))
* introduce managed server for CLIProxyAPI with health checks and port management; refactor provider to support universal chat; update tests and configurations accordingly ([9c1209a](https://github.com/maxdewald/universal-chat-provider/commit/9c1209aaafc369585ed662c27e26495fbe542201))
* **managed:** manage sidecar server lifecycle using window leases ([baa8537](https://github.com/maxdewald/universal-chat-provider/commit/baa85377f38e6017d3f130c22e6572ae4c5c97de))


### Bug Fixes

* **chat:** advertise full context window as maxInputTokens ([709b79b](https://github.com/maxdewald/universal-chat-provider/commit/709b79bce0d8c8baf4dcfa4d05dd13c0eab7a1ae))
* support VS Code 1.124 ([d5478fa](https://github.com/maxdewald/universal-chat-provider/commit/d5478fa3add5fc85c23b7ddf1345248d3700dcb1))


### Refactoring

* **chat:** use local token estimation instead of remote counting ([ef79f16](https://github.com/maxdewald/universal-chat-provider/commit/ef79f165e00e73bbb3fd54b29b44cad099e4cee1))
* enhance tooltip generation and improve model description handling ([0aece2b](https://github.com/maxdewald/universal-chat-provider/commit/0aece2bac4ee7f55cc2528312f5ef5a6334fd917))
* remove untildify dependency and update path handling for home directory expansion ([a8725c1](https://github.com/maxdewald/universal-chat-provider/commit/a8725c18a75e96180dcf4b5d87f55334dc33cb8a))
* resolve requested binary version dynamically ([9371ec9](https://github.com/maxdewald/universal-chat-provider/commit/9371ec9251f085619e2d415814e71887fac92e3c))
* simplify process exit tracking ([c7dd144](https://github.com/maxdewald/universal-chat-provider/commit/c7dd144e0c82242be1c2ce738cdfef8fc7e58e1c))
* update README to clarify utility model and remove commit messages section ([aa1ca96](https://github.com/maxdewald/universal-chat-provider/commit/aa1ca96beb783dc2a3f345f0f1133655d9e10f37))
