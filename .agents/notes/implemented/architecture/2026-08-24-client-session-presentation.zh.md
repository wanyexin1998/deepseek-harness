# Agent Note: client session presentation multiplicity

Status: implemented

[English](2026-08-24-client-session-presentation.md) | 中文

## Problem

浏览器运行时只选择一个 `current` Session，并通过一个跟随 current 的 `SessionProvider` 绑定所有 Session 作用域 slot。在布局中重复 Conversation 标记无法产生第二个实时 Pane：两份树会收到相同的 Session bundle，独立历史窗口、作用域 store、流式状态与 teardown 都没有 owner。

## Decision

`SessionRuntime` 持有版本化 `presentation` face。其 observable 状态将稳定的从左到右 `visible` 成员关系与 `focused` 交互归属分离，并携带 effect 生命周期内的 `capacity`；protocol 2 支持容量一或二。`open` 会替换 focused 位置或在其旁边插入，`focus` 绝不重排，`close` 先选择右邻再选择左邻，所有存活容量请求取最大值。最后一个双 Pane 请求释放后，呈现会围绕 focused 收缩。

可见成员关系只打开每个 Session 的历史窗口一次。renderer host 为每个 Session 公开 identity 稳定的 provide source，`SessionProvider(sessionId)` 绑定明确 source；省略 id 时保留跟随 focused 的行为。AppFrame 以 SessionId React key 映射 `visible`，因此焦点变化会保留 Pane identity、作用域 store、草稿、滚动状态与流。Workspace 浏览器只在 Ctrl/Command-click 时发送 `beside`，普通打开继续采用 replace。

运行时持有 Session 成员关系与生命周期，ui-renderer 持有 hook 绑定，ui-layout 持有 Pane 几何，功能插件只请求容量或消费公开动作。Stock 组合不请求额外容量，因此保持单 Pane。

每个 Split Pane 还会在其显式 provider 下声明 Session 作用域的 `session.pane.right` 与 `session.pane.bottom` list slot。空 slot 不占用几何空间。Occupant 只接收 `focused`；它自己持有 Session 独立的展开状态和尺寸，因此焦点变化只路由命令，不会收起另一个 Pane，两个 Pane 可以同时显示右侧与底部表层。

Session 标题行把静态模式上下文和用户 action 保持在同一条轴线上。Session log 导出以 order 0 注册到 `conversation.session.header.actions`，位于负 order 模式标签之后；最右侧 utilities list 继续留给确实需要贴合 Pane 边缘的控件。

## Alternatives considered

**由外部插件复制 Conversation 组件**——拒绝。布局复制不能创建独立 Session 绑定或持有运行时 teardown，并且会依赖私有 DOM 结构。

**保留 `current + staged[]` 并在 focus 时交换 identity**——拒绝。focus 会因此改变空间成员关系，并把 Conversation 树移到不同 React 分支。

**发布完整 Harness fork carrier**——拒绝。每次上游发布都要复制并 forward-port 浏览器运行时、renderer、layout 与 Workspace 包。

## Consequences

- Presentation 成员关系只保留在进程内；刷新后从持久化 focused Session 恢复为单 Pane。
- Protocol 2 明确将可见 Session 上限设为二。更宽的网格需要新的已验证产品需求与协议修订。
- AppFrame 将 split ratio 持久化在中性的 `dsh.ui.sessionPanes.splitRatio` 浏览器键中；低于双 Pane 宽度下限时只显示 focused Pane，但另一棵树保持挂载。
- Pane 面板提供方必须注册显式 slot occupant 或版本化 adapter；ui-layout 不会搬移未知全局浮层，也不会通过私有 DOM 推断归属。
- Pane 浮层控件以标题行中心线对齐，而不是以外层 Pane 标题条对齐。
- 已寻址 subagent Session 保持 replace 行为；beside 呈现只支持列表中的 Session 行。
- Runtime、renderer、layout、Workspace 与真实 Web 组合测试共同固定这项决策。
