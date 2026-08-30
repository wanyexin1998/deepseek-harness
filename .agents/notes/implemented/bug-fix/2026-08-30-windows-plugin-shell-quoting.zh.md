# Agent Note: 为 Windows 上的 cmd.exe 转义 pnpm 插件转发参数

Status: implemented

[English](2026-08-30-windows-plugin-shell-quoting.md) | 中文

## Problem 问题

`apps/cli/src/plugin.ts` 中的 `dsh plugin --profile <name> <args...>` 会转发到 `spawnSync('pnpm', args, { shell: process.platform === 'win32' })`。Windows 上必须使用 `shell: true`,因为 pnpm 是通过 `.cmd` 垫片解析的,而自 CVE-2024-27980 加固之后 `spawn()` 在不带 shell 的情况下会拒绝执行它。启用 `shell: true` 后,Node 自身的 child_process 实现会把 `[command, ...args]` 用普通空格拼接成一整条字符串,原样交给 `cmd.exe /d /s /c`,不做任何转义——这正是 Node 的 DEP0190 弃用警告所警示的那个隐患——于是任何含空格的参数都会被悄悄拆分成多个 pnpm 参数。一份现场报告精确复现了这一点:`dsh plugin --profile web add "file:E:\...\Vibe coding\...\pkg.tgz"` 在 "Vibe coding" 的空格处被拆成了 `file:E:\...\Vibe` 与 `coding\...\pkg.tgz` 两段,pnpm 把后半段当作相对路径,按自己的工作目录(即 profile 目录)去解析,于是报出一个用户根本没有输入过的路径的 ENOENT。Windows 用户名普遍带空格(如 `C:\Users\John Smith`),下游 bootstrap 安装器的默认下载目录(`%USERPROFILE%\dsh-workbench\downloads\`)也继承了这一点,因此该问题是默认路径下就会触发的,而不仅仅是异常输入才会触发。

## Decision 决策

`quoteArgForWindowsShell`(`apps/cli/src/plugin.ts`,为便于测试而导出)在 `spawnSync` 把参数拼进 cmd.exe 命令行之前,对每一个 pnpm 参数做转义,且只应用在 `runPlugin` 的 win32 分支;POSIX 分支继续以 `shell: false` 原样传递 `args`,因为在那里加引号反而会破坏 Node 通过 `execve` 传递的字面 argv。这个字符串在到达 pnpm 之前会被解析两次,因此该函数需要两层独立的转义:cmd.exe 自身的分词器先运行,它的运算符/展开字符集(`& | < > ^ % !`)即便处在被引号包裹的区域内也依然生效,所以这些字符无论是否被引号包裹都要用 `^` 转义;随后,`node.exe`(pnpm 的 `.cmd` 垫片通过 `%*` 把参数转发给它)按 CRT/`CommandLineToArgvW` 规则解析 cmd.exe 传下来的内容,该规则要求只有紧邻一个"不应被转义掉"的引号之前的连续反斜杠才需要加倍。每个参数都无条件地先按该反斜杠加倍规则包上双引号,再对包括刚加上的引号在内的每一个 cmd.exe 元字符做 `^` 转义。这与 `node-cross-spawn` 在 Windows 上做 shell 转义所用的两层结构完全相同(`https://github.com/moxystudio/node-cross-spawn`,算法出处 `https://qntm.org/cmd`),此处在本地重新实现,以保持修复自包含、不引入新依赖。

该修复已通过一次真实的 `spawnSync(..., { shell: true })` 往返验证,验证对象是一个模拟 pnpm 自身 `%*` 转发形态的 `.cmd` 夹具(`apps/cli/tests/fixtures/echo-argv.cmd`),覆盖了报告中路径含空格的场景、内嵌引号、连续反斜杠结尾、空参数,以及包括蓄意注入尝试(`foo & echo INJECTED`、`%PATH%` 展开)在内的 cmd.exe 元字符。把 `quoteArgForWindowsShell` 还原成一个恒等函数会精确复现现场报告中的参数拆分问题,并使 `apps/cli/tests/plugin.spec.ts` 中的每一个测试失败。

对仓库全量搜索 `spawn`/`spawnSync` 调用点确认,`apps/cli/src/plugin.ts` 是仓库中唯一使用 `shell: true` 的调用点;其余所有 `child_process` 调用方都以不带 shell 的方式使用 `spawn`、`spawnSync` 或 `execFile(Sync)`,完全绕开了 cmd.exe 的命令行解析,不受此隐患影响。

## Alternatives considered 备选方案

**只对含空格的参数加引号。** 已拒绝:裸露的 `%`、`&` 或 `|` 即便不含空格也需要 `^` 转义,而一条按条件走的快速路径会带来一个可能与往返测试脱节却没有实际收益的分支——`node-cross-spawn` 自身的实现出于同样的原因选择无条件转义。

**复用 `packages/sandbox/sandbox-windows-acl/src/spawn.ts` 中的 `quoteArg`。** 已拒绝:该函数只实现了 CRT/`CommandLineToArgvW` 这一层,服务于那些直接构造 `CreateProcess` 命令行、完全不经过 cmd.exe 的调用方。它没有处理 cmd.exe 自身的运算符/展开字符,而这些字符在本处 `spawnSync` 构造的外层 `cmd.exe /d /s /c` 命令行上依然生效。

**引入 `cross-spawn` 作为依赖。** 已拒绝:为了一个约十行的函数引入一个运行时依赖及其自身的传递依赖并不划算,而该转义算法本身是有据可查的公开知识(`https://qntm.org/cmd`),并非那种需要靠上游长期维护才能受益的场景。

**彻底避免 `shell: true`,改为解析 pnpm 的真实入口并直接 spawn `node.exe`**,做法类似 `scripts/pnpm-invocation.ts` 通过 `npm_execpath` 解析 `pnpm run` 生命周期脚本自身所在的 pnpm 进程。已拒绝,视为超出本次修复范围:`dsh plugin` 是由用户直接调用的,并非通过 `pnpm run` 调用,因此 `npm_execpath` 不保证一定被设置;重新设计 pnpm 的解析方式是比本次报告的转义缺陷大得多的改动。

## Consequences 后果

在 Windows 上,`dsh plugin` 的参数中若含有空格、引号或 cmd.exe 元字符,现在会完整无损地送达 pnpm,而不会被悄悄拆分,元字符也不会被 shell 解释执行。该修复只新增了一个经过单元测试的纯函数,不引入新依赖。`apps/cli/tests/plugin.spec.ts` 中的真实往返测试套件只在 win32 上运行(POSIX 运行器上不存在 cmd.exe),转义结果表本身在所有平台上都会运行。
