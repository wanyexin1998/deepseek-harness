/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-client-runtime`.
 * @module @deepseek-ai/dsh-client-runtime/invariant
 */

/* jscpd:ignore-start */
/* oxlint-disable typescript/no-redundant-type-constituents --
 * `keyof SlotMap & string` is the declare-merge key pattern: SlotMap is empty
 * in this compilation unit (intersection reads `never`) but consumers merge
 * keys in; the rule fires on the empty-map view, not on real redundancy. */
import type { Context } from '@deepseek-ai/cordis'
import type { SlotMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-client-runtime'

/** Cordis companion plugin name. */
export const name = 'client-runtime-invariant'
/** Service required before the companion can register. */
export const inject = ['invariants']

/**
 * Owned relation: every 'slots/changed'(key) emission must observe the
 * mutation already applied — SlotCore bumps the key's version synchronously
 * before the service re-emits, so a zero version at dispatch time means the
 * event fired without (or ahead of) its mutation.
 */
const install: InvariantInstaller = (ctx, fail) => {
  ctx.inject(['sessions'], (sessionCtx) => {
    const sessions = (sessionCtx as unknown as {
      sessions: {
        list: {
          getSnapshot(): {
            current?: string
            presentation: { visible: readonly string[]; focused?: string; capacity: number }
          }
          subscribe(listener: () => void): () => void
        }
      }
    }).sessions
    const audit = (): void => {
      const { current, presentation } = sessions.list.getSnapshot()
      const unique = new Set(presentation.visible)
      if (unique.size !== presentation.visible.length) fail('sessions.presentation.visible contains duplicate Session ids')
      if (presentation.visible.length > presentation.capacity) fail('sessions.presentation.visible exceeds capacity')
      if ((presentation.visible.length === 0) !== (presentation.focused === undefined)) {
        fail('sessions.presentation focus and visible emptiness disagree')
      }
      if (presentation.focused !== undefined && !unique.has(presentation.focused)) {
        fail('sessions.presentation.focused is not visible')
      }
      if (current !== undefined && current !== presentation.focused) {
        fail('sessions.current differs from sessions.presentation.focused')
      }
    }
    audit()
    sessionCtx.effect(() => sessions.list.subscribe(audit), 'client-runtime invariant: session presentation')
  })
  ctx.on('internal/dispatch', (_mode, eventName, args) => {
    if (eventName !== 'slots/changed') return
    const key: unknown = args[0]
    if (typeof key !== 'string' || key === '') {
      fail("'slots/changed' dispatched without a slot key argument")
      return
    }
    const slots = ctx.get('slots')
    // Event payloads carry keys as plain strings; getVersion is statically
    // keyed, so restore the SlotMap-key type after the runtime string check.
    if (slots !== undefined && slots.getVersion(key as keyof SlotMap & string) === 0) {
      fail(`'slots/changed' fired for "${key}" before any mutation bumped its version — emission must follow the applied mutation`)
    }
  }, { global: true })
}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
