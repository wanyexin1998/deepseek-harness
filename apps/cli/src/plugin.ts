/**
 * `dsh plugin --profile <name> <args...>` — profile plugin management as a
 * thin pnpm forwarder: initialize the profile on first use, run
 * `pnpm <args...>` in the profile directory, then reconcile the
 * `dsh.profile.bundles` layer list against the installed state (a dependency
 * resolving to a package that declares `dsh.bundle` joins the layer stack; a
 * removed or bundle-less dependency leaves it). Reconciling by installed
 * state, not by dependency diff, means `update` activates a package that
 * gained its `dsh.bundle` declaration in a newer version.
 * @module @deepseek-ai/dsh/plugin
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  DEFAULT_PROFILE_BUNDLES,
  initProfile,
  PROFILE_TEMPLATES,
  readProfileManifest,
  resolveBundleDir,
  resolveProfileDir,
  writeProfileManifest,
  type ProfileManifest,
} from '@deepseek-ai/dsh-app-boot'
import { INSTALL_ANCHOR } from './profile-boot.ts'

const NAME = 'dsh'

/**
 * Whether a resolved dependency exports a profile patch, i.e. is a bundle.
 * @param packageName - the dependency's package name.
 * @param profileDir - the profile directory (resolution anchor).
 * @returns true when the package manifest declares `dsh.bundle`.
 */
function exportsPatch(packageName: string, profileDir: string): boolean {
  let dir: string
  try {
    dir = resolveBundleDir(NAME, packageName, INSTALL_ANCHOR, profileDir)
  } catch {
    return false // pnpm reported success yet the package is unresolvable — treat as plain
  }
  const manifest = readProfileManifest(NAME, dir)
  return manifest.dsh?.bundle?.patch !== undefined
}

/**
 * Reconcile `dsh.profile.bundles` against the installed state: pnpm has
 * already written the real installed names (so a git/path/tarball/alias spec
 * on the command line reconciles by its true package name) and materialized
 * the packages. A dependency that resolves to a `dsh.bundle`-declaring
 * package joins the layer stack (appended in dependency order); a
 * dependency-listed name that no longer does — removed, or the installed
 * version dropped the declaration — leaves it. In-box bundles from the
 * profile template are not dependencies and are never touched. Warns once
 * per newly-added bundle-less dependency (a plain library is fine; the
 * warning is orientation).
 */
function reconcilePlugins(before: ProfileManifest, profileDir: string): void {
  const after = readProfileManifest(NAME, profileDir)
  const beforeDeps = new Set(Object.keys(before.dependencies ?? {}))
  const dependencies = Object.keys(after.dependencies ?? {})
  const plugins = after.dsh?.profile?.bundles ?? []
  let changed = false
  for (const packageName of dependencies) {
    const isBundle = exportsPatch(packageName, profileDir)
    if (isBundle && !plugins.includes(packageName)) {
      plugins.push(packageName)
      changed = true
    } else if (!isBundle && !beforeDeps.has(packageName)) {
      process.stderr.write(
        `${NAME}: warning: ${packageName} declares no dsh.bundle — installed as a plain dependency, not a profile layer `
        + '(a later update that gains one activates it automatically)\n',
      )
    }
  }
  const dependencySet = new Set(dependencies)
  for (const packageName of [...plugins]) {
    // Only dependency-managed entries are subject to removal; template
    // bundles (dsh-base and friends) are not dependencies.
    const wasDependency = beforeDeps.has(packageName) || dependencySet.has(packageName)
    const stillBundle = dependencySet.has(packageName) && exportsPatch(packageName, profileDir)
    if (wasDependency && !stillBundle) {
      plugins.splice(plugins.indexOf(packageName), 1)
      changed = true
    }
  }
  if (!changed) return
  after.dsh = { ...after.dsh, profile: { ...after.dsh?.profile, bundles: plugins } }
  writeProfileManifest(profileDir, after)
}

/**
 * Quote one pnpm argument for the literal command line `spawnSync` builds when
 * `shell: true` resolves to `cmd.exe` on Windows: Node joins `[file, ...args]`
 * with plain spaces and hands the whole string to `cmd.exe /d /s /c` with NO
 * escaping of its own (the hazard Node's own DEP0190 deprecation warns about)
 * — an argument containing whitespace silently splits into multiple pnpm
 * arguments, which is exactly how `add "file:...\Vibe coding\...\pkg.tgz"`
 * became two arguments and resolved the second half as a bare relative path
 * against pnpm's cwd. Quoting has two independent layers because the string
 * is parsed twice by two different parsers before pnpm ever sees it:
 * 1. cmd.exe's own first pass, which is not suppressed by surrounding double
 *    quotes for its operator set (`& | < > ^ % !`) — `%…%`/`!…!` expansion in
 *    particular still fires inside a quoted section — so those characters are
 *    caret-escaped regardless of quoting.
 * 2. the CRT/`CommandLineToArgvW` argv parser that eventually splits the line
 *    cmd.exe passes down (pnpm's `.cmd` shim forwards its arguments to
 *    `node.exe` via `%*`, and `node.exe` parses its own command line that
 *    way): a backslash run is only literal-doubled immediately before a quote
 *    it must not escape, so trailing backslashes and embedded quotes need the
 *    documented doubling rule.
 * This is the same two-layer construction `node-cross-spawn` uses for Windows
 * shell escaping (https://github.com/moxystudio/node-cross-spawn, algorithm
 * documented at https://qntm.org/cmd) — reimplemented locally so this fix
 * stays self-contained and does not add a dependency. `packages/sandbox/
 * sandbox-windows-acl/src/spawn.ts` has a `quoteArg` that covers only the
 * second layer, for callers that build a `CreateProcess` command line
 * directly and never pass through cmd.exe.
 * 中文: 这里的字符串会被两层解析器先后处理,因此需要两层转义——第一层转义
 * cmd.exe 自身的元字符(& | < > ^ % !),因为双引号并不能压制 cmd.exe 对
 * %…%/!…! 展开的处理;第二层按 CRT/CommandLineToArgvW 规则对紧邻引号的反斜杠
 * 序列加倍,因为 pnpm 的 .cmd 垫片最终通过 %* 把参数转发给 node.exe,而
 * node.exe 按该规则解析自己的命令行。这与 node-cross-spawn 在 Windows 上做
 * shell 转义的方案相同,为保持本次修复自包含、不引入新依赖而在本地重新实现。
 * @param argument - one pnpm CLI argument, verbatim.
 * @returns the argument quoted and escaped for inclusion in a `cmd.exe /c`
 * command line built by plain space-joining.
 */
export function quoteArgForWindowsShell(argument: string): string {
  // CRT/CommandLineToArgvW layer: a backslash run is only special immediately
  // before a quote (doubled so it cannot escape the closing quote we append)
  // or at the very end of the now-quoted string (same reason).
  const crtQuoted = `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`
  // cmd.exe layer: caret-escape its operator/expansion characters, including
  // the quotes just added, so cmd.exe's own first pass emits them literally
  // instead of acting on them.
  return crtQuoted.replace(/[()%!^"<>&|]/g, '^$&')
}

/**
 * Rewrite relative filesystem specs against the user's invoking directory.
 * pnpm runs with cwd = the profile directory, so a bare `.` or `../plugin`
 * (or their `file:`/`link:` forms) would silently resolve inside the profile
 * — `add .` from a plugin checkout would self-link the profile. Absolute
 * specs, registry names, and every other pnpm argument pass through
 * untouched.
 * @param argument - one pnpm argument, verbatim from argv.
 * @param cwd - the directory `dsh` was invoked from.
 * @returns the argument with a relative path spec anchored to `cwd`.
 */
function anchorPathSpec(argument: string, cwd: string): string {
  const match = /^(?<prefix>(?:file|link):)?(?<path>\.{1,2}(?:[/\\].*)?)$/.exec(argument)
  if (match?.groups?.path === undefined) return argument
  // A bare path stays bare and a prefixed spec keeps its prefix: pnpm's
  // link-vs-copy semantics differ between `file:` and a plain directory
  // path, and the anchor must not change which one the user asked for.
  const prefix = match.groups.prefix ?? ''
  return `${prefix}${resolve(cwd, match.groups.path)}`
}

/**
 * Run one `dsh plugin` invocation: init if needed, forward to pnpm, reconcile.
 * @param profile - the profile name.
 * @param args - pnpm arguments with relative path specs anchored to the invoking directory.
 * @returns the pnpm exit code.
 */
export function runPlugin(profile: string, args: readonly string[]): number {
  const dir = resolveProfileDir(profile)
  if (!existsSync(join(dir, 'package.json'))) {
    const template = PROFILE_TEMPLATES[profile]
    initProfile(
      dir,
      template?.bundles ?? DEFAULT_PROFILE_BUNDLES,
      template?.patchReload,
    )
    process.stderr.write(`${NAME}: initialized profile ${profile} at ${dir}\n`)
  }
  const before = readProfileManifest(NAME, dir)
  const isWin32 = process.platform === 'win32'
  const anchoredArgs = args.map(argument => anchorPathSpec(argument, process.cwd()))
  // Windows resolves pnpm through its .cmd shim, which spawn() refuses
  // without a shell since the CVE-2024-27980 hardening. With shell: true,
  // spawnSync space-joins [command, ...args] into one cmd.exe command line
  // with NO escaping of its own, so each argument must be pre-quoted for that
  // line (quoteArgForWindowsShell) — quoting here would corrupt the POSIX
  // path below, where shell: false passes every argv entry through untouched.
  const result = spawnSync('pnpm', isWin32 ? anchoredArgs.map(quoteArgForWindowsShell) : anchoredArgs, {
    cwd: dir,
    stdio: 'inherit',
    shell: isWin32,
  })
  if (result.error !== undefined) {
    const code = (result.error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      process.stderr.write(`${NAME}: pnpm not found on PATH — install pnpm to manage profile plugins\n`)
      return 127
    }
    throw result.error
  }
  const exitCode = result.status ?? 1
  if (exitCode === 0) {
    reconcilePlugins(before, dir)
  } else {
    // pnpm's own diagnostics name pnpm-workspace.yaml without saying WHICH
    // one; the profile owns it, and the commonest failure here is pnpm ≥10
    // blocking a git dependency's prepare (build) script until allowlisted.
    process.stderr.write(`${NAME}: pnpm failed in profile directory ${dir}\n`)
    if (args.some(argument => /^git\+|^github:|\.git(?:#|$)/.test(argument))) {
      process.stderr.write(
        `${NAME}: git-hosted plugins build on install via their prepare script, which pnpm blocks until allowed — `
        + `add the exact key pnpm printed above under allowBuilds in ${join(dir, 'pnpm-workspace.yaml')}, then re-run\n`,
      )
    }
  }
  return exitCode
}
