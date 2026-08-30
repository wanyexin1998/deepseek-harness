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
import { buildPnpmArgs, findUnsafeWindowsShellArg, quoteArgForWindowsShell } from '../src/plugin.ts'

const isWin32 = process.platform === 'win32'

/**
 * Table cases: input argument -> the exact cmd.exe-line fragment
 * quoteArgForWindowsShell must produce. Every case is fully quoted (matching
 * node-cross-spawn's Windows behavior) because the function always wraps in
 * quotes rather than only when whitespace is present — a bare `%`/`&`/etc.
 * needs caret-escaping even without whitespace, so there is no safe
 * unquoted fast path. Values here are cross-checked against the real
 * spawnSync round-trip below (see 'quote-verify' manual check in the PR).
 * `a\"b` and `a\\"b` pin the CRT layer's backslash-doubling ($1$1 in
 * quoteArgForWindowsShell) for both an odd and an even backslash run
 * immediately before a quote — the only shape that exercises that doubling
 * at all; without them the doubling is dead code by mutation testing (see
 * the Agent Note). Values captured from a real run of the function, not
 * hand-derived.
 */
const cases: Array<[input: string, quoted: string]> = [
  ['', '^"^"'],
  ['add', '^"add^"'],
  ['a b', '^"a b^"'],
  ['a"b', '^"a\\^"b^"'],
  ['a\\b', '^"a\\b^"'],
  ['a b\\', '^"a b\\\\^"'],
  ['a b\\\\', '^"a b\\\\\\\\^"'],
  ['a\\"b', '^"a\\\\\\^"b^"'],
  ['a\\\\"b', '^"a\\\\\\\\\\^"b^"'],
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

  // Both the CRT layer (backslash-doubling) and the cmd.exe layer
  // (caret-escaping) independently spawn cmd.exe + node.exe; under real gate
  // contention that pair has been observed to take well over vitest's 5000ms
  // default (up to ~11s), so each round-trip gets its own generous
  // spawnSync-level timeout plus a matching per-test timeout, mirroring
  // apps/cli/tests/source-launch.compat.spec.ts's execa `timeout: 25_000` /
  // `it(..., 30_000)` pairing.
  function roundTrip(argv: readonly string[]): unknown {
    const result = spawnSync('echo-argv.cmd', argv.map(quoteArgForWindowsShell), {
      shell: true,
      encoding: 'utf8',
      env: envWithFixturesOnPath,
      timeout: 25_000,
    })
    if (result.status !== 0) {
      throw new Error(`echo-argv.cmd exited ${String(result.status)}: ${result.stderr}`)
    }
    return JSON.parse(result.stdout)
  }

  it('recovers the original argv for the reported bug — a space inside a file: spec', () => {
    const argv = ['add', 'file:E:\\wyx_code\\Vibe coding\\wb-e2e\\downloads\\wanyexin1998-dsh-workbench-0.2.0-rc.1.tgz']
    expect(roundTrip(argv)).toEqual(argv)
  }, 30_000)

  it('recovers embedded quotes, trailing backslash runs, and an empty argument', () => {
    // 'a\\"b' and 'a\\\\"b' pin the CRT layer's backslash-doubling through a
    // real cmd.exe + node.exe parse, independently of the pure-function table
    // above (see its comment for why these two shapes are the only ones that
    // exercise that doubling).
    const argv = ['a"b', 'a\\b', 'a b\\', 'a b\\\\', 'a\\"b', 'a\\\\"b', '']
    expect(roundTrip(argv)).toEqual(argv)
  }, 30_000)

  it('recovers cmd.exe metacharacters as literal text instead of acting on them', () => {
    // Equality with the exact original strings is the injection check: a
    // successful `&`/`|` split or `%PATH%` expansion would change what
    // node.exe's argv parser sees, not just how it looks quoted.
    const argv = ['foo & echo INJECTED', 'bar | whoami', 'a%PATH%b', 'a^b', 'a<b>c', 'a(b)c', 'a!b']
    expect(roundTrip(argv)).toEqual(argv)
  }, 30_000)
})

describe('findUnsafeWindowsShellArg', () => {
  it('flags an argument mixing a literal quote with a cmd.exe operator — the closed regression', () => {
    // Confirmed by hand against the echo-argv.cmd fixture above: quoting
    // this string with quoteArgForWindowsShell and round-tripping it through
    // a real spawnSync(..., { shell: true }) produces argv ["a\""] with
    // MARKER_PWNED printed to stdout — the injected `echo` ran. The Agent
    // Note additionally confirms this against corepack's pnpm.CMD IF/ELSE
    // block and npm cmd-shim's compound %* line. The unquoted PRE-fix
    // behavior at least kept this whole string as one literal argument, so
    // quoting it as-is would be a regression, not just an unfixed gap —
    // runPlugin rejects it outright instead.
    expect(findUnsafeWindowsShellArg(['a"&echo MARKER_PWNED&b'])).toBe('a"&echo MARKER_PWNED&b')
  })

  it('flags a bare double quote with no operator, embedded newlines, and carriage returns', () => {
    expect(findUnsafeWindowsShellArg(['a"b'])).toBe('a"b')
    expect(findUnsafeWindowsShellArg(['a\nb'])).toBe('a\nb')
    expect(findUnsafeWindowsShellArg(['a\rb'])).toBe('a\rb')
  })

  it('finds the first unsafe argument among otherwise-safe ones', () => {
    expect(findUnsafeWindowsShellArg(['add', 'file:C:\\path with space\\pkg.tgz', 'a"b', 'later'])).toBe('a"b')
  })

  it('passes every argument through when none of them are unsafe', () => {
    expect(findUnsafeWindowsShellArg(['add', 'file:C:\\path with space\\pkg.tgz', 'a\\b', 'a^b', 'a&b'])).toBeUndefined()
  })
})

describe('buildPnpmArgs', () => {
  // runPlugin itself has no unit coverage (it touches the filesystem and
  // spawns pnpm), so this pure branch — which of the two spawnSync argv
  // shapes runPlugin actually sends — is the only thing standing between a
  // correct quoteArgForWindowsShell and it never being called. Both branches
  // are asserted here, on whichever host this suite runs on, mirroring how
  // apps/cli/tests/windows-shell.spec.ts pins both platform outcomes side by
  // side rather than relying on process.platform.
  const args = ['add', 'a b', 'a"b']

  it('quotes every argument for cmd.exe on the win32 branch', () => {
    expect(buildPnpmArgs(args, 'win32')).toEqual(args.map(quoteArgForWindowsShell))
  })

  it('passes every argument through untouched on every non-win32 branch', () => {
    expect(buildPnpmArgs(args, 'linux')).toEqual(args)
    expect(buildPnpmArgs(args, 'darwin')).toEqual(args)
  })
})
