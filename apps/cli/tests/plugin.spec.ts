/**
 * `quoteArgForWindowsShell` unit table plus a REAL `spawnSync(..., { shell:
 * true })` round-trip through a `.cmd` shim — the exact shape `runPlugin`
 * uses to forward to pnpm's own `.cmd` shim on Windows. The round-trip is the
 * regression pin for the reported bug: `spawnSync('pnpm', args, { shell:
 * true })` on Windows joins `[command, ...args]` with plain spaces and NO
 * escaping of its own (Node's DEP0190 hazard), so an argument containing a
 * space — a `file:` spec built from a "Vibe coding"-style Windows path, in
 * the field report — silently split into two pnpm arguments and the second
 * half resolved as a bare relative path against pnpm's cwd. Confirmed by
 * hand: `spawnSync('echo-argv.cmd', ['add', 'file:E:\\a\\Vibe coding\\b.tgz'],
 * { shell: true })` with unquoted args returns
 * `['add', 'file:E:\\a\\Vibe', 'coding\\b.tgz']`.
 *
 * The fixture's `%*` forwarding line mirrors pnpm's real shim
 * (`"%~dp0\node.exe" "%~dp0\...\pnpm.cjs" %*`), so the round-trip exercises
 * both parsing layers `quoteArgForWindowsShell` accounts for: cmd.exe's own
 * first pass (operators/expansion) and the CRT/`CommandLineToArgvW` argv
 * parser `node.exe` applies to what cmd.exe hands it.
 */

import { spawnSync } from 'node:child_process'
import { delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { quoteArgForWindowsShell } from '../src/plugin.ts'

const isWin32 = process.platform === 'win32'

/**
 * Table cases: input argument -> the exact cmd.exe-line fragment
 * quoteArgForWindowsShell must produce. Every case is fully quoted (matching
 * node-cross-spawn's Windows behavior) because the function always wraps in
 * quotes rather than only when whitespace is present — a bare `%`/`&`/etc.
 * needs caret-escaping even without whitespace, so there is no safe
 * unquoted fast path. Values here are cross-checked against the real
 * spawnSync round-trip below (see 'quote-verify' manual check in the PR).
 */
const cases: Array<[input: string, quoted: string]> = [
  ['', '^"^"'],
  ['add', '^"add^"'],
  ['a b', '^"a b^"'],
  ['a"b', '^"a\\^"b^"'],
  ['a\\b', '^"a\\b^"'],
  ['a b\\', '^"a b\\\\^"'],
  ['a b\\\\', '^"a b\\\\\\\\^"'],
  ['a&b', '^"a^&b^"'],
  ['a|b', '^"a^|b^"'],
  ['a%PATH%b', '^"a^%PATH^%b^"'],
  ['a^b', '^"a^^b^"'],
  ['a<b>c', '^"a^<b^>c^"'],
  ['a(b)c', '^"a^(b^)c^"'],
  ['a!b', '^"a^!b^"'],
]

describe('quoteArgForWindowsShell', () => {
  it.each(cases)('quotes %j as %j', (input, quoted) => {
    expect(quoteArgForWindowsShell(input)).toBe(quoted)
  })
})

describe.skipIf(!isWin32)('spawnSync shell:true round-trip through a .cmd shim (the real pnpm.cmd shape)', () => {
  const fixturesDir = fileURLToPath(new URL('./fixtures', import.meta.url))
  // cmd.exe's implicit current-directory search for external commands is
  // opt-out via NoDefaultCurrentDirectoryInExePath (set on this machine) —
  // resolving the fixture through PATH instead of cwd matches how the real
  // `pnpm` command name resolves and keeps the test host-independent.
  const envWithFixturesOnPath = { ...process.env, PATH: `${fixturesDir}${delimiter}${process.env.PATH ?? ''}` }

  function roundTrip(argv: readonly string[]): unknown {
    const result = spawnSync('echo-argv.cmd', argv.map(quoteArgForWindowsShell), {
      shell: true,
      encoding: 'utf8',
      env: envWithFixturesOnPath,
    })
    if (result.status !== 0) {
      throw new Error(`echo-argv.cmd exited ${String(result.status)}: ${result.stderr}`)
    }
    return JSON.parse(result.stdout)
  }

  it('recovers the original argv for the reported bug — a space inside a file: spec', () => {
    const argv = ['add', 'file:E:\\wyx_code\\Vibe coding\\wb-e2e\\downloads\\wanyexin1998-dsh-workbench-0.2.0-rc.1.tgz']
    expect(roundTrip(argv)).toEqual(argv)
  })

  it('recovers embedded quotes, trailing backslash runs, and an empty argument', () => {
    const argv = ['a"b', 'a\\b', 'a b\\', 'a b\\\\', '']
    expect(roundTrip(argv)).toEqual(argv)
  })

  it('recovers cmd.exe metacharacters as literal text instead of acting on them', () => {
    // Equality with the exact original strings is the injection check: a
    // successful `&`/`|` split or `%PATH%` expansion would change what
    // node.exe's argv parser sees, not just how it looks quoted.
    const argv = ['foo & echo INJECTED', 'bar | whoami', 'a%PATH%b', 'a^b', 'a<b>c', 'a(b)c', 'a!b']
    expect(roundTrip(argv)).toEqual(argv)
  })
})
