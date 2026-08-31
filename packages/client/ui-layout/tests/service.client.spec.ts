/**
 * LayoutController behavior: the cross-plugin panel-action face. Geometry
 * lives in the entry store (layout-store.spec.ts) — here we assert the
 * delegation contract: attachPanels wiring, the three actions forwarding, the
 * unwired fail-loud, and re-attach overwriting a stale action set. The
 * Settings opener (attachSettingsOpener/openSettings) and toggle
 * (attachSettingsToggle/toggleSettings) each get their own group below: same
 * delegation and re-attach shape, but fail-SOFT when unwired (see
 * openSettings's own doc comment for why).
 */
import { describe, expect, it, vi } from 'vitest'
import { LayoutController } from '@deepseek-ai/dsh-client-ui-layout/src/client/service.ts'
import type { PanelActions } from '@deepseek-ai/dsh-client-ui-layout/src/client/service.ts'

function fakePanels(): PanelActions {
  return {
    setSidebar: vi.fn(),
    setDetails: vi.fn(),
    toggleSidebar: vi.fn(),
    setNarrow: vi.fn(),
    openDetails: vi.fn(),
    closeDetails: vi.fn(),
  }
}

describe('LayoutController', () => {
  it('forwards the three panel actions to the attached set', () => {
    const service = new LayoutController()
    const panels = fakePanels()
    service.attachPanels(panels)

    service.toggleSidebar()
    service.openDetails()
    service.closeDetails()

    expect(panels.toggleSidebar).toHaveBeenCalledTimes(1)
    expect(panels.openDetails).toHaveBeenCalledTimes(1)
    expect(panels.closeDetails).toHaveBeenCalledTimes(1)
    expect(panels.setSidebar).not.toHaveBeenCalled()
    expect(panels.setDetails).not.toHaveBeenCalled()
  })

  it('fails loud before the root entry wired its actions', () => {
    const service = new LayoutController()
    expect(() => { service.toggleSidebar() }).toThrow(/panel actions not wired/)
    expect(() => { service.openDetails() }).toThrow(/panel actions not wired/)
    expect(() => { service.closeDetails() }).toThrow(/panel actions not wired/)
  })

  it('re-attach overwrites the stale action set (entry re-register)', () => {
    const service = new LayoutController()
    const stale = fakePanels()
    const fresh = fakePanels()
    service.attachPanels(stale)
    service.attachPanels(fresh)

    service.toggleSidebar()

    expect(stale.toggleSidebar).not.toHaveBeenCalled()
    expect(fresh.toggleSidebar).toHaveBeenCalledTimes(1)
  })
})

describe('LayoutController Settings opener', () => {
  it('forwards openSettings to the attached opener', () => {
    const service = new LayoutController()
    const opener = vi.fn()
    service.attachSettingsOpener(opener)

    service.openSettings()

    expect(opener).toHaveBeenCalledTimes(1)
  })

  it('fails soft (no throw, no-op) before a Settings opener is attached', () => {
    const service = new LayoutController()
    expect(() => { service.openSettings() }).not.toThrow()
  })

  it('re-attach overwrites the stale opener (Settings shell re-register)', () => {
    const service = new LayoutController()
    const stale = vi.fn()
    const fresh = vi.fn()
    service.attachSettingsOpener(stale)
    service.attachSettingsOpener(fresh)

    service.openSettings()

    expect(stale).not.toHaveBeenCalled()
    expect(fresh).toHaveBeenCalledTimes(1)
  })
})

describe('LayoutController Settings toggle', () => {
  it('forwards toggleSettings to the attached toggle', () => {
    const service = new LayoutController()
    const toggle = vi.fn()
    service.attachSettingsToggle(toggle)

    service.toggleSettings()

    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('fails soft (no throw, no-op) before a Settings toggle is attached', () => {
    const service = new LayoutController()
    expect(() => { service.toggleSettings() }).not.toThrow()
  })

  it('re-attach overwrites the stale toggle (Settings shell re-register)', () => {
    const service = new LayoutController()
    const stale = vi.fn()
    const fresh = vi.fn()
    service.attachSettingsToggle(stale)
    service.attachSettingsToggle(fresh)

    service.toggleSettings()

    expect(stale).not.toHaveBeenCalled()
    expect(fresh).toHaveBeenCalledTimes(1)
  })

  it('openSettings and toggleSettings are independently wired (attaching one does not satisfy the other)', () => {
    const service = new LayoutController()
    const opener = vi.fn()
    service.attachSettingsOpener(opener)

    service.toggleSettings()

    expect(opener).not.toHaveBeenCalled()
  })
})
