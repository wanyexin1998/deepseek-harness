/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-client-ui-renderer`.
 * @module @deepseek-ai/dsh-client-ui-renderer/invariant
 */

/* jscpd:ignore-start */
/* oxlint-disable typescript/no-redundant-type-constituents --
 * `keyof SlotMap & string` is the declaration-merge key pattern: SlotMap is
 * empty in this compilation unit but consumers merge concrete keys into it. */
import type { Context } from '@deepseek-ai/cordis'
import type { SlotMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-renderer'

/** Cordis companion plugin name. */
export const name = 'client-ui-renderer-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/** The presentation face this audit reads, duck-typed to keep the renderer domain-free. */
interface AuditableSessions {
  list: {
    getSnapshot(): {
      current: string | undefined
      presentation: { visible: readonly string[]; focused: string | undefined; capacity: number }
    }
    subscribe(listener: () => void): () => void
  }
}

/**
 * Verify that each `slots/changed` dispatch observes its mutation already
 * applied to the renderer-owned slot registry, and that the multi-session
 * presentation the renderer resolves scope bindings from stays structurally
 * sound.
 */
const install: InvariantInstaller = (ctx, fail) => {
  // 呈现审计落在渲染器的伴生件里,因为它就是 fork 那份 client/runtime
  // invariant 的直系后代(slots/changed 那段一模一样搬到了这里);而且 sessions
  // 面是鸭子类型读的,渲染器不会因此长出对 session-controller 的依赖边。
  ctx.inject(['sessions'], (sessionCtx) => {
    const { list } = (sessionCtx as unknown as { sessions: AuditableSessions }).sessions
    const audit = (): void => {
      const { current, presentation } = list.getSnapshot()
      const unique = new Set(presentation.visible)
      if (unique.size !== presentation.visible.length) {
        fail('sessions.presentation.visible contains duplicate Session ids')
      }
      if (presentation.visible.length > presentation.capacity) {
        fail('sessions.presentation.visible exceeds capacity')
      }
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
    sessionCtx.effect(() => list.subscribe(audit), 'client-ui-renderer invariant: session presentation')
  })
  ctx.on('internal/dispatch', (_mode, eventName, args) => {
    if (eventName !== 'slots/changed') return
    const key: unknown = args[0]
    if (typeof key !== 'string' || key === '') {
      fail("'slots/changed' dispatched without a slot key argument")
      return
    }
    const slots = ctx.get('slots')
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
