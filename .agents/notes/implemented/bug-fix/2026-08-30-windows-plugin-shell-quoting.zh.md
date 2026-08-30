# Agent Note: 为 Windows 上的 cmd.exe 转义 pnpm 插件转发参数

Status: implemented

[English](2026-08-30-windows-plugin-shell-quoting.md) | 中文

## Problem 问题

`apps/cli/src/plugin.ts` 中的 `dsh plugin --profile <name> <args...>` 会转发到 `spawnSync('pnpm', args, { shell: process.platform === 'win32' })`。Windows 上必须使用 `shell: true`,因为 pnpm 是通过 `.cmd` 垫片解析的,而自 CVE-2024-27980 加固之后 `spawn()` 在不带 shell 的情况下会拒绝执行它。启用 `shell: true` 后,Node 自身的 child_process 实现会把 `[command, ...args]` 用普通空格拼接成一整条字符串,原样交给 `cmd.exe /d /s /c`,不做任何转义——这正是 Node 的 DEP0190 弃用警告所警示的那个隐患——于是任何含空格的参数都会被悄悄拆分成多个 pnpm 参数。一份现场报告精确复现了这一点:`dsh plugin --profile web add "file:E:\...\Vibe coding\...\pkg.tgz"` 在 "Vibe coding" 的空格处被拆成了 `file:E:\...\Vibe` 与 `coding\...\pkg.tgz` 两段,pnpm 把后半段当作相对路径,按自己的工作目录(即 profile 目录)去解析,于是报出一个用户根本没有输入过的路径的 ENOENT。Windows 用户名普遍带空格(如 `C:\Users\John Smith`),下游 bootstrap 安装器的默认下载目录(`%USERPROFILE%\dsh-workbench\downloads\`)也继承了这一点,因此该问题是默认路径下就会触发的,而不仅仅是异常输入才会触发。

## Decision 决策

`quoteArgForWindowsShell`(`apps/cli/src/plugin.ts`,为便于测试而导出)在 `spawnSync` 把参数拼进 cmd.exe 命令行之前,对每一个 pnpm 参数做转义,且只通过抽出来的 `buildPnpmArgs(args, platform)` 应用在 `runPlugin` 的 win32 分支(`buildPnpmArgs` 同样为测试而导出,把 `platform` 作为参数传入,这样这一分支决策就能在任意主机上单测——`runPlugin` 本身因为会碰文件系统、spawn pnpm 而不便单测);POSIX 分支继续以 `shell: false` 原样传递 `args`,因为在那里加引号反而会破坏 Node 通过 `execve` 传递的字面 argv。这个字符串在到达 pnpm 之前会被解析两次,因此该函数需要两层独立的转义。cmd.exe 自身的分词器先运行,它对两类字符的处理并不相同:`& | < > ^` 以及字面双引号,在真正的、未转义的 cmd.exe 引号区间内确实会失效——已实测确认(`cmd.exe /d /s /c "echo \"a&echo INJECTED&b\""` 会把整个带引号的字符串原样打印出来,INJECTED 从未执行)。但 `%` 展开不是这样:已实测确认它在真正的引号内依然会展开(`cmd.exe /d /s /c "echo \"a%PATH%b\""` 里的 `%PATH%` 照样被展开)——无论是不是引号包裹,都挡不住 `%` 展开;文档记载延迟展开的 `!…!` 在开启时行为相同(本进程默认关闭延迟展开,详见"已知限制")。本函数从未让 cmd.exe 进入真正的引号区间,所以第一类字符本来能靠引号获得的豁免也不存在——包裹参数的两个引号本身也在下面的 caret 转义字符集里,所以 cmd.exe 的分词器永远看不到一个未转义的 `"` 作为定界符,`& | < > ^ "` 每一个都必须逐个用 `^` 转义,加引号只是为了第二层解析,对 cmd.exe 自身这一遍完全没有保护作用。`%` 无论采用什么加引号策略都需要单独转义,而且这个转义本身也不是真正的转义:`^%` 会把插入的 `^` 并入 cmd.exe 在两个百分号之间查找的变量名——`a^%PATH^%b` 之所以保持字面量,只是因为环境里恰好没有一个真的叫 `PATH^` 的变量;已用真实 `spawnSync` 往返(通过 `echo-argv.cmd` 夹具)实测确认:定义一个字面名为 `FOO^` 的变量后,同样的 `^%FOO^%` 构造会展开成该变量的值,而名字是普通 `FOO`(不带尾随 `^`)时则不会展开。随后,`node.exe`(pnpm 的 `.cmd` 垫片通过 `%*` 把参数转发给它)按 CRT/`CommandLineToArgvW` 规则解析 cmd.exe 传下来的内容,该规则要求只有紧邻一个"不应被转义掉"的引号之前的连续反斜杠才需要加倍。每个参数都无条件地先按该反斜杠加倍规则包上双引号,再对包括刚加上的引号在内的每一个 cmd.exe 元字符做 `^` 转义;源码在这个字符集旁标注了一条不变量——`"` 必须留在类里,否则 cmd.exe 会重新把包裹用的引号当成真正的定界符(已用变异测试确认,见"后果")。这与 `node-cross-spawn` 在 Windows 上做 shell 转义所用的两层结构相同(`https://github.com/moxystudio/node-cross-spawn`,算法出处 `https://qntm.org/cmd`),此处在本地重新实现,以保持修复自包含、不引入新依赖——但下面的字符集是针对本调用点收窄过的,并非照抄:它省略了空格、`[`、`]`、反引号、`;`、逗号、`*`、`?`,也没有 `doubleEscapeMetaChars` 分支。这些省略对 pnpm 参数本身无害(cmd.exe 只用首个 token 定位命令名,其余原样转发,这里不涉及任何 glob),但不能把这个字符集当作 cross-spawn 的等价替代——挪作他用需要单独审查,不能假定等价。

`runPlugin` 的 win32 分支会在参数到达 `spawnSync` 之前,拒绝任何含字面 `"`、`\n` 或 `\r` 的参数(`findUnsafeWindowsShellArg`,为测试而导出),写出 `dsh: argument ... contains a double quote or newline character, which cannot be forwarded to pnpm safely through cmd.exe on Windows — remove it and try again` 并返回退出码 1。这修的是一个真实的回归,不只是一个未修的缺口:同一参数里同时含字面 `"` 与 cmd 运算符——`a"&echo MARKER_PWNED&b`,已针对 `echo-argv.cmd` 夹具实测确认(转义后 argv 变成 `["a\""]`,`MARKER_PWNED` 被打印到 stdout,注入的 `echo` 确实执行了)——转义后 cmd.exe 自身第一遍看到的内容和 CRT 层原本想表达的不一致:CRT 层的 `\"` 加倍对 cmd.exe 的分词器不可见,shim 用 `%*` 二次解析这行已经加了引号的内容时,cmd.exe 会把这个加倍的反斜杠引号读成一个真正的闭合引号,其后的运算符随即生效。修复前那个不转义的版本至少还把整个字符串当作一个字面参数,所以照原样加引号反而比完全不转义更糟。这个检查选择无条件拒绝裸 `"`,而不是只拒绝紧邻运算符的引号——理由见"考虑过的替代方案"。可达性很低:这些参数直接来自用户自己的 `process.argv`(`apps/cli/src/bin.ts`),不跨越任何权限边界,所以这是一次加固性收口,而不是修一个外部可达的漏洞。

该修复已通过一次真实的 `spawnSync(..., { shell: true })` 往返验证,验证对象是一个模拟 pnpm 自身 `%*` 转发形态的 `.cmd` 夹具(`apps/cli/tests/fixtures/echo-argv.cmd`),覆盖了报告中路径含空格的场景、内嵌引号、连续反斜杠结尾(包括紧邻引号前分别为奇数根与偶数根反斜杠的两种情形,用来钉住 CRT 层的反斜杠加倍规则——在补上这两个用例之前,该规则未被覆盖,变异测试下是死代码)、空参数,以及包括蓄意注入尝试(`foo & echo INJECTED`、`%PATH%` 展开)在内的 cmd.exe 元字符。把 `quoteArgForWindowsShell` 还原成一个恒等函数会精确复现现场报告中的参数拆分问题,并使 `apps/cli/tests/plugin.spec.ts` 中的每一个测试失败。三个真实 spawn 用例都各自带上了显式的 25 秒 `spawnSync` 超时,外加 30 秒的 vitest 单测超时(与 `source-launch.compat.spec.ts` 的 `timeout: 25_000` / `it(..., 30_000)` 约定一致),因为在真实门禁争抢下,一次真实的 cmd.exe + node.exe 启动组合实测最长跑到过约 11 秒——远超 vitest 默认的 5000ms。

对仓库全量搜索 `spawn`/`spawnSync` 调用点确认,`apps/cli/src/plugin.ts` 是仓库中唯一使用 `shell: true` 的调用点;其余所有 `child_process` 调用方都以不带 shell 的方式使用 `spawn`、`spawnSync` 或 `execFile(Sync)`,完全绕开了 cmd.exe 的命令行解析,不受此隐患影响。

## Alternatives considered 备选方案

**只对含空格的参数加引号。** 已拒绝:裸露的 `%`、`&` 或 `|` 即便不含空格也需要 `^` 转义,而一条按条件走的快速路径会带来一个可能与往返测试脱节却没有实际收益的分支——`node-cross-spawn` 自身的实现出于同样的原因选择无条件转义。

**复用 `packages/sandbox/sandbox-windows-acl/src/spawn.ts` 中的 `quoteArg`。** 已拒绝:该函数只实现了 CRT/`CommandLineToArgvW` 这一层,给参数包上的是真正的、未转义的双引号——对于直接交给 `CreateProcess` 的调用方来说足够,因为那条路径根本不经过 cmd.exe 的分词器。但如果拿来用在本处 `spawnSync` 构造的外层 `cmd.exe /d /s /c` 命令行上,这些真引号反而会让 cmd.exe 进入一个真正的引号区间,其中 `& | < > ^` 实际上会失效(已实测,见"决策")。真正的缺口比"对 cmd.exe 元字符没有任何处理"要窄:`%` 展开(以及开启延迟展开时的 `!`)不受任何引号形式的压制,所以单用 `quoteArg` 仍会让一个普通 pnpm 参数里的 `%PATH%` 之类展开保持生效——而 `quoteArg` 没有 caret 转义这一层来堵上这个缺口。

**引入 `cross-spawn` 作为依赖。** 已拒绝:为了一个约十行的函数引入一个运行时依赖及其自身的传递依赖并不划算,而该转义算法本身是有据可查的公开知识(`https://qntm.org/cmd`),并非那种需要靠上游长期维护才能受益的场景。

**彻底避免 `shell: true`,改为解析 pnpm 的真实入口并直接 spawn `node.exe`**,做法类似 `scripts/pnpm-invocation.ts` 通过 `npm_execpath` 解析 `pnpm run` 生命周期脚本自身所在的 pnpm 进程。已拒绝,视为超出本次修复范围:`dsh plugin` 是由用户直接调用的,并非通过 `pnpm run` 调用,因此 `npm_execpath` 不保证一定被设置;重新设计 pnpm 的解析方式是比本次报告的转义缺陷大得多的改动。

**只拒绝紧邻 cmd 运算符的引号,而不是拒绝任何字面引号。** 已拒绝:要在 cmd.exe 自身的分词规则下可靠判断"紧邻",等于重新引入本次修复本想避免的那种逐案例解析逻辑,而且没有实际收益——合法的 pnpm 参数(Windows 路径、包规格、semver 范围)根本不会含字面双引号,所以无条件拒绝在实践中不会误伤任何东西。

## Consequences 后果

在 Windows 上,`dsh plugin` 的参数中若含有空格、引号或 cmd.exe 元字符,现在会完整无损地送达 pnpm,而不会被悄悄拆分,元字符也不会被 shell 解释执行;而这套构造根本无法安全承载的参数——字面引号,或内嵌的 `\n`/`\r`——会在最前面就被拒绝(`findUnsafeWindowsShellArg`),而不是被错误地转义。该修复新增了三个经过单元测试的纯函数(`quoteArgForWindowsShell`、`findUnsafeWindowsShellArg`、`buildPnpmArgs`),不引入新依赖;`buildPnpmArgs` 把 `runPlugin` 里"win32 转义 / POSIX 原样传递"这一个此前只能靠代码走查确认的分支给堵上了,因为 `runPlugin` 本身没有任何单测覆盖。`apps/cli/tests/plugin.spec.ts` 中的真实往返测试套件只在 win32 上运行(POSIX 运行器上不存在 cmd.exe),三个真实 spawn 用例都各自带上了显式的 25 秒 `spawnSync` 超时外加 30 秒的 vitest 单测超时,与 `source-launch.compat.spec.ts` 的约定一致——在真实门禁争抢下,一次真实的 cmd.exe + node.exe 启动组合实测最长跑到过约 11 秒,远超 vitest 默认的 5000ms。转义结果表、拒绝检查、以及 `buildPnpmArgs` 的两个平台分支,都在所有平台上运行。`knip.json` 的 `ignoreBinaries` 里加入了 `echo-argv.cmd`,与仓库里其他测试夹具二进制放在一起——往返测试特意通过 `PATH` 按裸命令名解析这个夹具,以镜像真实 `pnpm` 命令名的解析方式,knip 因此会把它标记为未登记的二进制,需要显式豁免。

## Known limitations 已知限制

- **同一参数里字面引号与 cmd 运算符同时出现,这套构造没有安全的引号表示方式**(与 `node-cross-spawn` 在这类输入上的限制相同)。此前这类输入干脆没有处理;现在 `findUnsafeWindowsShellArg` 会在参数到达 `quoteArgForWindowsShell` 之前,直接拒绝任何含字面 `"` 的参数,而不是尝试去转义它——见"决策"与"考虑过的替代方案"。
- **内嵌换行符或回车符出于同样的理由被直接拒绝**,而不是被错误地转义。在 `findUnsafeWindowsShellArg` 出现之前,这类参数会在换行处被静默截断(`quoteArgForWindowsShell('a\nb')` 在另一端产生的 argv 是 `["a"]`,退出码 0);已实测确认被截断的尾部从未作为单独命令执行——不是注入,只是静默丢数据、容易让人困惑——现在这个检查已经让这整类输入在 `runPlugin` 里根本不可达。
- **`!` 的转义假定延迟展开处于关闭状态。** 针对本进程的真实启动路径已核实:这台机器的注册表里没有 `DelayedExpansion` 覆盖项,Node 用 `/d` 启动 cmd.exe(禁用 autorun;这一点是和本路径整体一起端到端核实的,不是孤立核实),本次修复测试所用的两种真实 pnpm shim 形态也都没有开启延迟展开。如果某个调用方碰巧在开启延迟展开的环境下运行,`!…!` 序列会像下一条里的 `%…%` 一样意外展开。
- **`%` 的保护靠的是变量名污染,不是真正的转义**,而且 `%` 展开根本不受任何引号形式压制(已实测确认:即便在真正的、未转义的 cmd.exe 引号区间内,`%PATH%` 依然会展开)。`^%NAME^%` 之所以保持字面量,只是因为环境里恰好没有一个名字里带插入的 `^` 的变量;已实测确认,一个真实名字以 `^` 结尾的变量(合法但罕见)确实会通过这套构造被展开。
- **最坏情况下转义会让参数长度大致翻倍**(每个字符都可能同时需要反斜杠加倍与 caret 前缀),这让单个参数的实用上限约为 4090 字符,再多就有触及 cmd.exe 约 8191 字符命令行长度上限的风险。真实的 pnpm 包规格远低于这个量级。
