# Agent Note: Quote pnpm plugin-forwarder arguments for cmd.exe on Windows

Status: implemented

English | [中文](2026-08-30-windows-plugin-shell-quoting.zh.md)

## Problem

`dsh plugin --profile <name> <args...>` forwards to `spawnSync('pnpm', args, { shell: process.platform === 'win32' })` in `apps/cli/src/plugin.ts`. Windows needs `shell: true` because pnpm resolves through a `.cmd` shim that `spawn()` refuses to execute without a shell since the CVE-2024-27980 hardening. With `shell: true`, Node's own child_process implementation joins `[command, ...args]` with plain spaces and hands that single string to `cmd.exe /d /s /c` with no escaping of its own — the exact hazard behind Node's DEP0190 deprecation warning — so an argument containing whitespace silently splits into multiple pnpm arguments. A field report reproduced this precisely: `dsh plugin --profile web add "file:E:\...\Vibe coding\...\pkg.tgz"` split at the space in "Vibe coding" into `file:E:\...\Vibe` and `coding\...\pkg.tgz`, and pnpm resolved the second half as a relative path against its own working directory (the profile directory), producing an ENOENT for a path the user never typed. Windows usernames commonly contain spaces (`C:\Users\John Smith`), and the downstream bootstrap installer's default download directory (`%USERPROFILE%\dsh-workbench\downloads\`) inherits that, so this was reachable through the default path, not only through unusual input.

## Decision

`quoteArgForWindowsShell` (`apps/cli/src/plugin.ts`, exported for testing) quotes every pnpm argument before `spawnSync` joins it into the cmd.exe command line, applied only on the win32 branch of `runPlugin`; the POSIX branch keeps passing `args` through `shell: false` untouched, since quoting there would corrupt the literal argv Node passes through `execve`. The string is parsed twice before pnpm ever sees it, so the function applies two independent layers: cmd.exe's own tokenizer runs first, and its operator/expansion character set (`& | < > ^ % !`) stays live even inside a quoted section, so those characters are caret-escaped regardless of quoting; then the CRT/`CommandLineToArgvW`-style argv parser `node.exe` applies to whatever cmd.exe hands down (pnpm's `.cmd` shim forwards its arguments to `node.exe` via `%*`) requires a backslash run to be doubled only immediately before a quote it must not escape. Every argument is unconditionally wrapped in double quotes with that backslash-doubling rule applied first, then every cmd.exe metacharacter — including the quotes just added — is caret-escaped. This is the same two-layer construction `node-cross-spawn` uses for Windows shell escaping (`https://github.com/moxystudio/node-cross-spawn`, algorithm documented at `https://qntm.org/cmd`), reimplemented locally so the fix stays self-contained and adds no dependency.

The fix is verified against a real `spawnSync(..., { shell: true })` round-trip through a `.cmd` fixture that mirrors pnpm's own `%*`-forwarding shape (`apps/cli/tests/fixtures/echo-argv.cmd`), covering the reported space-in-path case, embedded quotes, trailing backslash runs, an empty argument, and cmd.exe metacharacters including deliberate injection attempts (`foo & echo INJECTED`, `%PATH%` expansion). Reverting `quoteArgForWindowsShell` to an identity function reproduces the exact field-reported argument split and fails every test in `apps/cli/tests/plugin.spec.ts`.

A repository-wide grep for `spawn`/`spawnSync` callers confirms `apps/cli/src/plugin.ts` is the only `shell: true` call site in the repository; every other `child_process` caller uses `spawn`, `spawnSync`, or `execFile(Sync)` without a shell, which bypasses cmd.exe's command-line parsing entirely and carries none of this hazard.

## Alternatives considered

**Only quote arguments containing whitespace.** Rejected: a bare `%`, `&`, or `|` needs caret-escaping even without whitespace, and a conditional fast path adds a branch that can drift from the round-trip test without adding real value — `node-cross-spawn`'s own implementation quotes unconditionally for the same reason.

**Reuse `packages/sandbox/sandbox-windows-acl/src/spawn.ts`'s `quoteArg`.** Rejected: that function applies only the CRT/`CommandLineToArgvW` layer, for callers that build a `CreateProcess` command line directly and never pass through cmd.exe. It has no answer for cmd.exe's own operator/expansion characters, which stay live on the outer `cmd.exe /d /s /c` line `spawnSync` builds here.

**Add `cross-spawn` as a dependency.** Rejected: pulling in a runtime dependency, plus its own transitive footprint, for one function of roughly ten lines is disproportionate, and the escaping algorithm is well-documented public-domain knowledge (`https://qntm.org/cmd`) rather than something that benefits from upstream maintenance for this narrow use.

**Avoid `shell: true` entirely by resolving pnpm's actual entrypoint and spawning `node.exe` directly**, the way `scripts/pnpm-invocation.ts` resolves a `pnpm run` lifecycle script's own pnpm process through `npm_execpath`. Rejected as out of scope: `dsh plugin` is invoked directly by the user, not through `pnpm run`, so `npm_execpath` is not guaranteed to be set; redesigning pnpm resolution is a larger change than the reported quoting defect calls for.

## Consequences

A `dsh plugin` argument containing a space, a quote, or a cmd.exe metacharacter reaches pnpm intact on Windows instead of silently splitting or, for metacharacters, being interpreted by the shell. The fix adds one pure, unit-tested function and no new dependency. `apps/cli/tests/plugin.spec.ts` gates its real round-trip suite to win32 (cmd.exe is absent on POSIX runners); the quoting table itself runs on every platform.
