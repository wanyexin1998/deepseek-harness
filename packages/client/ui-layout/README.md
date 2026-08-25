# @deepseek-ai/dsh-client-ui-layout

English | [中文](README.zh.md)

Shell plugin: three-column AppFrame (drag handles and concession chain) plus the `ctx.layout` panel-geometry service; it registers into the runtime-owned `root` slot and declares `sidebar`, `conversation`, `details`, `session.pane.right`, `session.pane.bottom`, and `shell.overlay`. The sidebar resize boundary is an invisible hit strip, while the details boundary retains its floating pill; only details shrinks during concession and then auto-closes. A closed sidebar retains a 56px control rail while details closes to zero width. The package also seats the theme presenter: it consumes resolved `ctx.theme` snapshots and projects them onto the document (`html { color-scheme }` for native UA chrome, `body[data-ds-dark-theme]` from the active color scheme, the theme's alias tokens as inline variables on body, and one owned `<meta name="theme-color">` whose content follows the computed body background). Measuring after palette and token application keeps the rendered background as the single color authority; disposing the presenter removes its metadata node with its other global writes.

AppFrame always mounts the conversation and details columns. At stock capacity it renders the current-session-optional Conversation once; with two visible Sessions it maps the Conversation plus empty-by-default right and bottom Pane seats under explicit `SessionProvider(sessionId)` trees keyed by SessionId. The right seat occupies the Pane's second column across both rows, and the bottom seat occupies only the conversation column's second row; empty seats consume no geometry. Panel occupants own open state and dimensions, while the `focused` owner prop routes commands without mounting, unmounting, opening, or closing another Pane's occupant. Pointer capture focuses a Pane before its child action, closing a Pane delegates to `ctx.sessions.presentation`, and global Details follows the focused Session. The split ratio persists under `dsh.ui.sessionPanes.splitRatio` and clamps to 0.30–0.70. A center width below 760px presents only the focused Pane while keeping the other tree mounted, so widening restores its draft, stream, scroll state, and Pane panels.

The panel store remains transient: the sidebar starts at its default width and Details closed. Hero and other unselected states derive zero rendered Details width without changing that preference. Returning to the same Session preserves the width, while selecting a different focused Session closes Details before paint. The conversation owner share is empty, while the sidebar owner share contains only `collapsed` and `width`; registrants obtain business data from standard hooks and actions from their own inject faces.

The `/client` exports are the plugin body (`apply`/`inject`), `LayoutController`, and the owner-share interfaces including `SessionPanePanelOwnerProps`. AppFrame, the panel store, and the concession solver remain package-internal.

## Model Experience

None, as the layout shell manages browser viewing state; nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- **Sidebar and Details geometry is transient** — reload restores the sidebar default and Details closed; the separate two-Pane ratio is browser-persisted.
- **Concession-chain auto-close derives a zero width without touching the preferred width** — the panel restores itself when the window widens; consumers must not read the stored details width as the rendered truth.
- **No scroll anchoring during squeeze reflow** — layout changes may move the reader's viewport.
