// CLIProxyAPI renames tools on cloaked Claude OAuth requests to `mcp__<word>_<word>__<word>_<tool>`
// and restores the name in the response, but leaves names the model garbled untouched, e.g. a
// missing alias prefix (`mirror_bash`) or one added to a tool that never had it (`mcp__a_b__web_search`).
const ALIAS_SERVER = /^mcp__[a-z]+_[a-z]+__/
const ALIAS_TOOL_ID = /^[a-z]+_/

export function repairToolName(name: string, declared: readonly string[]): string {
  if (declared.includes(name))
    return name
  const withoutServer = name.replace(ALIAS_SERVER, '')
  const matches = new Set([
    withoutServer,
    withoutServer.replace(ALIAS_TOOL_ID, ''),
  ].filter(candidate => declared.includes(candidate)))
  return matches.size === 1
    ? [...matches][0]!
    : name
}
