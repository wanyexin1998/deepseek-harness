// @vitest-environment jsdom
/**
 * createSettingsShellStore unit account: init shape and the two-action write
 * set (open is idempotent, mirroring ui-layout's own openDetails contract).
 * Uses the test-sanctioned path: factory self-call + .create() gives the
 * real engine instance (same create path as production — see
 * ui-layout/tests/layout-store.client.spec.ts for the sibling precedent).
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
})
