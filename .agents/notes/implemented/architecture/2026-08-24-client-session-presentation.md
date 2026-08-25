# Agent Note: client session presentation multiplicity

Status: implemented

English | [中文](2026-08-24-client-session-presentation.zh.md)

## Problem

The browser runtime selected one `current` Session and bound every session-scoped slot through one current-following `SessionProvider`. Repeating Conversation markup in a layout could not create a second live pane: both copies received the same Session bundle, while independent history windows, scoped stores, streaming state, and teardown remained unavailable.

## Decision

`SessionRuntime` owns a versioned `presentation` face. Its observable state separates stable left-to-right `visible` membership from `focused` interaction ownership and carries an effect-lifetime `capacity`; protocol 2 supports capacity one or two. `open` either replaces the focused position or inserts beside it, `focus` never reorders, `close` selects the right neighbor then the left, and the maximum live capacity request wins. Releasing the last dual-pane request collapses the presentation around the focus.

Visible membership opens each Session history window once. The renderer host exposes an identity-stable provide source per Session, and `SessionProvider(sessionId)` binds an explicit source; omission retains focused-session behavior. AppFrame maps `visible` with SessionId React keys, so focus changes preserve pane identity, scoped stores, drafts, scroll state, and streams. The Workspace browser sends `beside` only for Ctrl/Command-click; ordinary opens keep replace behavior.

The runtime owns Session membership and lifecycle, ui-renderer owns hook binding, ui-layout owns pane geometry, and feature plugins only request capacity or consume the public actions. Stock compositions request no extra capacity and remain single-pane.

Each split Pane also declares session-scoped `session.pane.right` and `session.pane.bottom` list slots under its explicit provider. Empty slots consume no geometry. Occupants receive only `focused`; they own their Session-specific open state and dimensions, so focus changes route commands without collapsing another Pane and both Panes may show right and bottom surfaces simultaneously.

The Session title row keeps static mode context and user actions on one axis. Session log export registers in `conversation.session.header.actions` at order 0, after the negative-order mode label; the far-edge utilities list remains available for controls that intentionally align to the Pane edge.

## Alternatives considered

**Copy Conversation components in an external plugin** — rejected because layout duplication cannot mint an independent Session binding or own runtime teardown and would depend on private DOM structure.

**Keep `current + staged[]` and swap identities on focus** — rejected because focus would change spatial membership and move Conversation trees between React branches.

**Ship a complete forked Harness carrier** — rejected because each upstream release would duplicate and forward-port the browser runtime, renderer, layout, and Workspace packages.

## Consequences

- Presentation membership is process-local; reload restores the persisted focused Session as a single pane.
- Protocol 2 deliberately caps visible Sessions at two. Wider grids require a new verified product requirement and protocol revision.
- AppFrame persists the split ratio under the neutral `dsh.ui.sessionPanes.splitRatio` browser key and shows only the focused pane below the two-pane width floor while keeping the other tree mounted.
- Pane panel providers must register explicit slot occupants or versioned adapters; ui-layout never relocates an unknown global overlay or infers ownership from private DOM.
- Pane overlays align their controls to the title row's center rather than to the outer Pane title strip.
- Addressed subagent Sessions retain replace behavior; beside presentation is supported for listed Session rows.
- Runtime, renderer, layout, Workspace, and real web composition tests jointly pin the decision.
