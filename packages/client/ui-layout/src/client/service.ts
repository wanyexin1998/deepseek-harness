/**
 * LayoutController: the cross-plugin panel-action face behind ctx.layout.
 * Panel geometry itself lives in the root entry's layout store (stores.ts);
 * the current-session selection lives with the runtime sessions service, and
 * the per-session active view dissolved into ui-conversation's session store
 * (its only consumer). What remains here is the contract other plugins'
 * apply worlds reach for panel transitions (sidebar toggle from ui-sidebar,
 * details open/close from ui-conversation) — writes stay inside the store's
 * declared action set, delivered as the registration's bound actions.
 */
import type { BoundActions } from '@deepseek-ai/dsh-client-ui-slots'
import type { createLayoutStore } from './stores.ts'

/** The layout store's bound action set (framework-baked, draft params peeled). */
export type PanelActions = BoundActions<ReturnType<typeof createLayoutStore>>

/**
 * The outward layout face (`ctx.layout`): the panel transitions other
 * plugins may trigger — and exactly what a test fake must supply. The
 * attachPanels/attachSettingsOpener/attachSettingsToggle wiring hooks stay on
 * the concrete class (assembly-only; see LayoutController).
 */
export interface ILayout {
  /** Toggle the sidebar panel (closed ⟷ contract default width). */
  toggleSidebar(): void
  /** Open the details panel (no-op when already open). */
  openDetails(): void
  /** Close the details panel. */
  closeDetails(): void
  /**
   * Request the Settings surface open (no-op when already open — same
   * outward contract as openDetails). Settings is not panel geometry AppFrame
   * owns, so unlike the three verbs above this one is fail-soft rather than a
   * boot-order invariant: see LayoutController.openSettings's doc comment for
   * why a missing opener degrades to a no-op instead of throwing.
   */
  openSettings(): void
  /**
   * Toggle the Settings surface open ⟷ closed (same open/close symmetry as
   * toggleSidebar, applied to Settings instead of panel geometry). Same
   * fail-soft contract as openSettings: see LayoutController.toggleSettings's
   * doc comment for why a missing toggle degrades to a no-op instead of
   * throwing.
   */
  toggleSettings(): void
}

/** Cross-plugin panel-action face (ctx.layout). */
export class LayoutController implements ILayout {
  #panels: PanelActions | undefined
  #settingsOpener: (() => void) | undefined
  #settingsToggle: (() => void) | undefined

  /**
   * Adopt the root entry's bound store actions. Called from the root
   * registration's inject hook (a sanctioned assembly side effect), so the
   * face is live from the entry's first render; on entry re-register the
   * fresh actions overwrite the stale set.
   * @param actions - bound actions of the entry's layout store instance.
   */
  attachPanels(actions: PanelActions): void {
    this.#panels = actions
  }

  /**
   * Adopt the Settings shell's own open trigger. The modal is not part of
   * AppFrame's panel-geometry store (it belongs to a downstream package,
   * ui-settings-general, occupying the `sidebar.settings` seat) — so this is
   * a second, independent attach point rather than a PanelActions member.
   * Same sanctioned-assembly-side-effect shape as attachPanels, just called
   * from that package's OWN slot registration's inject hook instead of the
   * root entry's (see its shellInjected wiring for the call site); on
   * re-register the fresh opener overwrites the stale one, same as attachPanels.
   * @param opener - bound "open" action of the Settings shell's own store instance.
   */
  attachSettingsOpener(opener: () => void): void {
    this.#settingsOpener = opener
  }

  /**
   * Adopt the Settings shell's own toggle trigger. A second, independent
   * field alongside attachSettingsOpener rather than folding into it:
   * openSettings and toggleSettings are two distinct ILayout verbs (mirroring
   * toggleSidebar sitting beside openDetails/closeDetails on the panel side),
   * each needing its own bound action from the shell's store, and
   * openSettings's own idempotent contract must stay independently reachable
   * from a toggle call. Same sanctioned-assembly-side-effect shape as
   * attachSettingsOpener, called from the same shellInjected wiring (see its
   * call site); on re-register the fresh toggle overwrites the stale one.
   * @param toggle - bound "toggle" action of the Settings shell's own store instance.
   */
  attachSettingsToggle(toggle: () => void): void {
    this.#settingsToggle = toggle
  }

  /** Toggle the sidebar panel (closed ⟷ contract default width). */
  toggleSidebar(): void {
    this.#require().toggleSidebar()
  }

  /** Open the details panel (no-op when already open). */
  openDetails(): void {
    this.#require().openDetails()
  }

  /** Close the details panel. */
  closeDetails(): void {
    this.#require().closeDetails()
  }

  /**
   * Request the Settings surface open; forwards to the attached opener.
   * Deliberately fail-soft (no throw) unlike #require() below: the three
   * panel verbs are wired by THIS package's own root entry, so an unwired
   * call is a genuine boot-order bug — but the Settings opener is wired by a
   * separate, independently-loadable plugin (ui-settings-general), and a
   * deployment without it is a legitimate configuration, not a broken one.
   * A caller with no opener attached yet simply gets no visible effect.
   */
  openSettings(): void {
    this.#settingsOpener?.()
  }

  /**
   * Toggle the Settings surface open ⟷ closed; forwards to the attached
   * toggle action. Deliberately fail-soft (no throw), same reasoning as
   * openSettings: the toggle is wired by ui-settings-general, a separate,
   * independently-loadable plugin, so an unwired call is a legitimate
   * deployment shape, not a boot-order bug. A caller with no toggle attached
   * yet simply gets no visible effect.
   */
  toggleSettings(): void {
    this.#settingsToggle?.()
  }

  #require(): PanelActions {
    // Callers are UI gestures, which cannot fire before the root entry
    // rendered (the inject hook runs in its first render) — reaching this
    // unwired is a boot-order bug, not a race to tolerate.
    if (this.#panels === undefined) throw new Error('layout: panel actions not wired (root entry not mounted)')
    return this.#panels
  }
}
