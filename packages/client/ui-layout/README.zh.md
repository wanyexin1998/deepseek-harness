# @deepseek-ai/dsh-client-ui-layout

[English](README.md) | 中文

外壳插件：三栏 AppFrame（拖动手柄与让步链）加 `ctx.layout` 面板几何服务；它注册到运行时拥有的 `root` slot，并声明 `sidebar`、`conversation`、`details`、`session.pane.right`、`session.pane.bottom` 和 `shell.overlay`。侧边栏的缩放边界是不可见命中条带，详情栏边界则保留其浮动胶囊；让步期间只有详情栏会收缩并随后自动关闭。关闭的侧边栏仍保留 56px 控制栏，详情栏则关闭到零宽度。该包还提供主题呈现器：它消费解析后的 `ctx.theme` 快照，并将其投影到 document（用 `html { color-scheme }` 驱动原生 UA 控件，依据当前配色方案设置 `body[data-ds-dark-theme]`，并将主题的别名 token 设为 body 上的内联变量，同时拥有一个 `<meta name="theme-color">`，其内容随计算后的 body 背景色更新）。在应用调色板和 token 后进行测量，可确保渲染后的背景成为唯一的颜色依据；呈现器在 dispose（资源释放）时会移除其自有的元数据节点，并一并清除其写入的其他全局状态。

AppFrame 始终挂载会话栏和详情栏。Stock 容量下，它只渲染一次 current-session-optional Conversation；存在两个可见 Session 时，则在以 SessionId 为 key 的显式 `SessionProvider(sessionId)` 树下映射 Conversation，以及默认空置的 Pane 右侧与底部 seat。右侧 seat 占据 Pane 第二列并跨越两行，底部 seat 只占会话列的第二行；空 seat 不占用几何空间。面板 occupant 自己持有展开状态和尺寸，`focused` owner prop 只路由命令，不会挂载、卸载、展开或关闭另一个 Pane 的 occupant。指针捕获会在子操作前聚焦 Pane，关闭 Pane 委托给 `ctx.sessions.presentation`，全局 Details 跟随 focused Session。Split ratio 持久化在 `dsh.ui.sessionPanes.splitRatio`，并限制在 0.30–0.70。中心区宽度低于 760px 时只呈现 focused Pane，但另一棵树保持挂载，因此重新变宽会恢复其草稿、流、滚动状态和 Pane 面板。

面板 store 仍是瞬时状态：侧边栏以默认宽度启动，Details 保持关闭。Hero 和其他未选中状态会派生零宽 Details，但不改写该偏好。返回同一个 Session 会保留宽度，选择另一个 focused Session 则会在绘制前关闭 Details。Conversation owner share 为空，侧边栏 owner share 只包含 `collapsed` 和 `width`；注册方通过标准 hook 获取业务数据，并从自身 inject face 获取操作。

`/client` 导出表层包含插件主体（`apply`／`inject`）、`LayoutController` 和包括 `SessionPanePanelOwnerProps` 在内的 owner-share 接口。AppFrame、面板 store 与让步求解器仍属于包内部。

## 模型体验

无。布局外壳管理浏览器查看状态；这里没有任何内容进入模型请求。

#### KV Cache 影响

无；该包既不组装也不发送提供方请求。

## 已知限制与暂缓事项

- **侧边栏与 Details 几何是瞬时状态**：重新加载会恢复侧边栏默认值并关闭 Details；独立的双 Pane ratio 由浏览器持久化。
- **让步链自动关闭通过推导零宽度实现，不会改动宽度偏好**：窗口变宽时面板会自行恢复；消费方禁止把 store 中的详情宽度当作实际渲染状态。
- **挤压重排期间不提供滚动锚定**：布局变化可能移动读者的 viewport。
