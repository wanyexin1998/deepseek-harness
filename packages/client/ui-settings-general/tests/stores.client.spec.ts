// @vitest-environment jsdom
/**
 * createSettingsShellStore unit account: init shape and the three-action
 * write set (open is idempotent, mirroring ui-layout's own openDetails
 * contract; toggle flips unconditionally, mirroring ui-layout's own
 * toggleSidebar contract). Uses the test-sanctioned path: factory self-call +
 * .create() gives the real engine instance (same create path as production —
 * see ui-layout/tests/layout-store.client.spec.ts for the sibling
 * precedent).
 */
import { describe, expect, it } from 'vitest'
import { createSettingsShellStore } from '../src/client/stores.ts'

describe('createSettingsShellStore', () => {
  it('initializes closed', () => {
    const { store } = createSettingsShellStore().create()
    expect(store.getSnapshot()).toEqual({ open: false })
  })

  it('each create() is an independent instance (factory is not a singleton)', () => {
    const a = createSettingsShellStore().create()
    const b = createSettingsShellStore().create()
    a.actions.open()
    expect(b.store.getSnapshot().open).toBe(false)
  })

  it('open sets open true; a second open() while already open is a no-op', () => {
    const { store, actions } = createSettingsShellStore().create()
    actions.open()
    expect(store.getSnapshot()).toEqual({ open: true })
    actions.open()
    expect(store.getSnapshot()).toEqual({ open: true })
  })

  it('close sets open false, including from the already-closed state', () => {
    const { store, actions } = createSettingsShellStore().create()
    actions.open()
    actions.close()
    expect(store.getSnapshot()).toEqual({ open: false })
    actions.close()
    expect(store.getSnapshot()).toEqual({ open: false })
  })

  it('toggle flips closed to open', () => {
    const { store, actions } = createSettingsShellStore().create()
    actions.toggle()
    expect(store.getSnapshot()).toEqual({ open: true })
  })

  it('toggle flips open to closed', () => {
    const { store, actions } = createSettingsShellStore().create()
    actions.open()
    actions.toggle()
    expect(store.getSnapshot()).toEqual({ open: false })
  })

  it('two toggles in a row return to the starting state', () => {
    const { store, actions } = createSettingsShellStore().create()
    actions.toggle()
    actions.toggle()
    expect(store.getSnapshot()).toEqual({ open: false })
  })
})
