/**
 * The Settings shell's own transient store: whether the modal is open. Mirrors
 * ui-layout's own panel-geometry store shape (stores.ts there) on purpose —
 * the SAME wiring pattern (registration-level store + inject-hook-attached
 * actions) is what lets `sidebar.settings`'s own registration hand a bound
 * "open" action across the package boundary to LayoutController
 * (attachSettingsOpener; see index.ts's shellInjected). A useState closure
 * captured at one particular SettingsRoot render is not a stable target for
 * that handoff — an external store's bound action is, exactly as it already
 * is for openDetails/closeDetails on the layout side. `open` is the ONLY
 * piece of shell state that moves here; the active section id stays
 * component-local viewing state in SettingsRoot (nothing outside this
 * package ever needs to read or drive it).
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-runtime/client'
import type { BoundActions } from '@deepseek-ai/dsh-client-ui-slots'

/** Settings shell store state: is the modal open. */
type SettingsShellState = { open: boolean }

/** The store's bound action set (framework-baked, draft params peeled) — the `inject` factory's parameter type. */
export type SettingsShellBoundActions = BoundActions<ReturnType<typeof createSettingsShellStore>>

/**
 * Annotation twin of the actions literal below (the export needs a declared
 * return type); drift fails assignability at the defineStore call.
 */
type SettingsShellActions = {
  open: (draft: SettingsShellState) => void
  close: (draft: SettingsShellState) => void
  toggle: (draft: SettingsShellState) => void
}

/**
 * Create the Settings shell store handle. `open` is idempotent (no-op once
 * already open — same outward contract as ui-layout's openDetails), so a
 * repeated external open request (ctx.layout.openSettings called twice) never
 * causes a second panel mount or re-triggers its focus-on-open effect.
 * `toggle` flips the flag unconditionally and backs ctx.layout.toggleSettings
 * (mirrors ui-layout's own toggleSidebar contract, applied to this store's
 * one piece of state instead of panel geometry).
 * @returns the store handle (spec + type + identity + factory in one).
 */
export function createSettingsShellStore(): EngineStoreHandle<SettingsShellState, SettingsShellActions> {
  const handle = defineStore({
    init: (): SettingsShellState => ({ open: false }),
    actions: {
      open: (d) => { if (!d.open) d.open = true },
      close: (d) => { d.open = false },
      toggle: (d) => { d.open = !d.open },
    },
  })
  return handle
}
