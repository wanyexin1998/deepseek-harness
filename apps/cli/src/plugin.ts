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
 * 1. cmd.exe's own first pass, which treats two different kinds of
 *    characters differently. `& | < > ^` and a literal `"` are genuinely
 *    inert inside a real, unescaped cmd.exe quoted section — confirmed by
 *    hand (`cmd.exe /d /s /c "echo \"a&echo INJECTED&b\""` prints the whole
 *    quoted string literally, `INJECTED` never runs). `%`-expansion is not:
 *    confirmed by hand it fires INSIDE real quotes too
 *    (`cmd.exe /d /s /c "echo \"a%PATH%b\""` still expands `%PATH%`) —
 *    quoting, real or otherwise, is not a defense against it, and delayed
 *    expansion's `!…!` is documented to work the same way when enabled
 *    (this process runs with it off; see the Agent Note's known-limitations
 *    section). This construction never gives cmd.exe a real quoted section
 *    for the first group to be suppressed inside anyway: the two quote
 *    characters this function wraps the argument in are themselves in the
 *    caret-escaped set below, so cmd.exe's tokenizer never sees an
 *    unescaped `"` to treat as a delimiter, and `& | < > ^ "` each have to
 *    be individually caret-escaped on every occurrence instead — the
 *    quoting exists solely for layer 2, and buys the first group nothing
 *    from cmd.exe's own pass. `%` needs its own escape regardless of
 *    quoting strategy, and that escape is not a real one either: `^%`
 *    inserts the caret into the variable name cmd.exe looks up between the
 *    percent signs, so `a^%PATH^%b` stays literal only because no
 *    environment variable happens to be named `PATH^` — confirmed by hand
 *    with a real `spawnSync` round-trip: defining one literally named
 *    `FOO^` and asking for `%FOO%` through this exact construction
 *    (`^%FOO^%`) DOES expand to that variable's value, while the same
 *    construction with an ordinary `FOO` (no trailing caret) does not.
 * 2. the CRT/`CommandLineToArgvW` argv parser that eventually splits the line
 *    cmd.exe passes down (pnpm's `.cmd` shim forwards its arguments to
 *    `node.exe` via `%*`, and `node.exe` parses its own command line that
 *    way): a backslash run is only literal-doubled immediately before a quote
 *    it must not escape, so trailing backslashes and embedded quotes need the
 *    documented doubling rule.
 * This adopts the same two-layer construction `node-cross-spawn` uses for
 * Windows shell escaping (https://github.com/moxystudio/node-cross-spawn,
 * algorithm documented at https://qntm.org/cmd), reimplemented locally so
 * this fix stays self-contained and does not add a dependency — but the
 * character class below is narrowed to this call site, not copied verbatim:
 * it omits space, `[`, `]`, a backtick, `;`, a comma, `*`, and `?`, and has
 * no `doubleEscapeMetaChars` branch. Those omissions are harmless for pnpm
 * argv specifically (cmd.exe locates only the first token as a command name
 * and forwards the rest verbatim; nothing here globs), but this class is not
 * a drop-in replacement for cross-spawn's — widening its use needs its own
 * audit, not an assumption of equivalence. `packages/sandbox/
 * sandbox-windows-acl/src/spawn.ts` has a `quoteArg` that covers only the
 * second layer, for callers that build a `CreateProcess` command line
 * directly and never pass through cmd.exe.
 * 中文: 这里的字符串会被两层解析器先后处理,因此需要两层转义。第一层是
 * cmd.exe 自身的分词器,它对两类字符的处理并不相同。& | < > ^ 以及字面双
 * 引号,在真正的、未转义的 cmd.exe 引号区间内确实会失效——已实测确认
 * (`cmd.exe /d /s /c "echo \"a&echo INJECTED&b\""` 会把整个带引号的字符串
 * 原样打印出来,INJECTED 从未执行)。但 % 展开不是这样:已实测确认它在真正的
 * 引号内依然会展开(`cmd.exe /d /s /c "echo \"a%PATH%b\""` 里的 %PATH% 照样
 * 被展开)——无论是不是引号包裹,都挡不住 % 展开;文档记载延迟展开的 !…! 在
 * 开启时行为相同(本进程默认关闭延迟展开,详见 Agent Note 的已知限制小节)。
 * 本函数从未让 cmd.exe 进入真正的引号区间,所以第一类字符本来能靠引号获得的
 * 豁免也不存在——包裹参数的两个引号本身也在下面的 caret 转义字符集里,所以
 * cmd.exe 的分词器永远看不到一个未转义的 " 作为定界符,& | < > ^ " 每一个都
 * 必须逐个用 ^ 转义,加引号只是为了第二层解析,对 cmd.exe 自身这一遍完全没有
 * 保护作用。% 无论采用什么加引号策略都需要单独转义,而且这个转义本身也不是
 * 真正的转义:^% 会把插入的 ^ 并入 cmd.exe 在两个百分号之间查找的变量名——
 * a^%PATH^%b 之所以保持字面量,只是因为环境里恰好没有一个真的叫 PATH^ 的
 * 变量;已用真实 spawnSync 往返实测确认:定义一个字面名为 FOO^ 的变量后,
 * 同样的 ^%FOO^% 构造会展开成该变量的值,而名字是普通 FOO(不带尾随 ^)时则
 * 不会展开。第二层按
 * CRT/CommandLineToArgvW 规则对紧邻引号的反斜杠序列加倍,因为 pnpm 的 .cmd
 * 垫片最终通过 %* 把参数转发给 node.exe,而 node.exe 按该规则解析自己的命令
 * 行。这里采用的是与 node-cross-spawn 在 Windows 上做 shell 转义相同的两层
 * 结构,为保持本次修复自包含、不引入新依赖而在本地重新实现——但下面的字符集
 * 只是针对本调用点收窄过的,并非照抄:它省略了空格、[、]、反引号、;、逗号、
 * *、? ,也没有 doubleEscapeMetaChars 分支。这些省略对 pnpm 参数本身无害
 * (cmd.exe 只用首个 token 定位命令名,其余原样转发,这里不涉及任何 glob),
 * 但不能把这个字符集当作 cross-spawn 的等价替代——挪作他用需要单独审查,不能
 * 假定等价。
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
  // the quotes just added — INVARIANT: `"` must stay in this class. Dropping
  // it would let cmd.exe treat the wrapping quotes as real delimiters again,
  // silently reopening the exact defect this function fixes (see the Agent
  // Note's mutation-testing evidence for this call site).
  // 中文不变量: " 必须留在这个字符集里,否则 cmd.exe 会把包裹用的引号当成
  // 真正的定界符,悄悄重新引入本函数要修的那个 bug。
  return crtQuoted.replace(/[()%!^"<>&|]/g, '^$&')
}

/** Characters `quoteArgForWindowsShell` cannot carry safely to pnpm's argv on Windows. */
const UNSAFE_WINDOWS_SHELL_CHARS = /["\n\r]/

/**
 * Find the first pnpm argument `quoteArgForWindowsShell` cannot forward safely on Windows, so `runPlugin`
 * can reject it before it ever reaches `spawnSync`.
 *
 * A literal `"` combined with a cmd.exe operator (`&`, `|`, …) in the SAME argument is a real regression
 * versus not quoting at all: the CRT layer's `\"` doubling is invisible to cmd.exe's own first-pass
 * tokenizer, so when the shim's `%*` re-parses the line, cmd.exe reads that doubled backslash-quote as a
 * genuine closing quote and the operator after it goes live — e.g. `a"&echo PWNED&b` quotes to an argv of
 * `["a\""]` with `PWNED` executed, where the *unquoted* string before this fix at least kept the whole
 * thing as one literal argument. A bare `"` with no operator is safe, but a plain pnpm argument (a Windows
 * path, a package spec) never legitimately contains one, so this rejects `"` unconditionally rather than
 * trying to detect "quote next to an operator" — that distinction is exactly the kind of case-by-case logic
 * this file is trying to avoid. `\n`/`\r` are rejected for a separate reason: this construction has no
 * representation for a raw newline (see the Agent Note's known-limitations section for what happened before
 * this check existed), so an argument containing one cannot round-trip at all.
 * 中文: 若同一参数里字面双引号与 cmd 运算符同时出现,是相对于"完全不转义"的真实回归——CRT 层 \" 加倍对
 * cmd.exe 自身的第一遍分词器不可见,shim 用 %* 二次解析该行时,cmd.exe 会把这个加倍的反斜杠引号读成真正的
 * 闭合引号,其后的运算符随即生效。单独的 " 本身是安全的,但合法的 pnpm 参数(路径、包规格)从不会包含字面
 * 引号,所以这里选择无条件拒绝 ",而不是去判断"引号是否紧邻运算符"这种逐案例的逻辑。\n/\r 被拒绝是另一个
 * 原因:这套构造没有办法表示原始换行符,含换行的参数根本无法往返。
 * @param args - pnpm arguments, already anchored against the invoking cwd.
 * @returns the first unsafe argument, or `undefined` when every argument can be quoted safely.
 */
export function findUnsafeWindowsShellArg(args: readonly string[]): string | undefined {
  return args.find(argument => UNSAFE_WINDOWS_SHELL_CHARS.test(argument))
}

/**
 * Decide how pnpm arguments reach `spawnSync`'s argv slot: Windows forwards through cmd.exe (`shell:
 * true`) and needs `quoteArgForWindowsShell`'s two-layer quoting; every other platform's `shell: false`
 * path hands argv straight to `execve` with no shell in between, so quoting there would corrupt it instead
 * of protecting it. Pulled out of `runPlugin` as its own pure function so the branch is unit-testable on
 * any host — `runPlugin` itself is not (it touches the filesystem and spawns pnpm) — and takes `platform`
 * as a parameter rather than reading `process.platform` so a non-Windows CI runner can still assert the
 * win32 branch.
 * 中文: 从 runPlugin 里抽出来的纯函数,只做"走哪条转义路径"的判断,便于在任意平台上单测这个分支——
 * runPlugin 本身因为会碰文件系统、spawn pnpm 而不便单测。platform 作为参数传入而不是读
 * process.platform,这样非 Windows 的 CI 也能断言 win32 分支的行为。
 * @param args - pnpm arguments, already anchored against the invoking cwd and checked by
 * `findUnsafeWindowsShellArg`.
 * @param platform - `process.platform`, injected so both branches are testable off Windows.
 * @returns argv ready for `spawnSync`'s second argument.
 */
export function buildPnpmArgs(args: readonly string[], platform: NodeJS.Platform): string[] {
  return platform === 'win32' ? args.map(quoteArgForWindowsShell) : [...args]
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
  if (isWin32) {
    const unsafe = findUnsafeWindowsShellArg(anchoredArgs)
    if (unsafe !== undefined) {
      process.stderr.write(
        `${NAME}: argument ${JSON.stringify(unsafe)} contains a double quote or newline character, which `
        + 'cannot be forwarded to pnpm safely through cmd.exe on Windows — remove it and try again\n',
      )
      return 1
    }
  }
  // Windows resolves pnpm through its .cmd shim, which spawn() refuses
  // without a shell since the CVE-2024-27980 hardening. With shell: true,
  // spawnSync space-joins [command, ...args] into one cmd.exe command line
  // with NO escaping of its own, so each argument must be pre-quoted for that
  // line (buildPnpmArgs / quoteArgForWindowsShell) — quoting here would
  // corrupt the POSIX path below, where shell: false passes every argv entry
  // through untouched.
  const result = spawnSync('pnpm', buildPnpmArgs(anchoredArgs, process.platform), {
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
