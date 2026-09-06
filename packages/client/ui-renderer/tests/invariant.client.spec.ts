/**
 * Renderer invariant companion: the 'slots/changed' emission-order audit —
 * a fired key must already carry a bumped version (emission follows the
 * applied mutation), bogus payloads fail loud, foreign events pass — plus the
 * session-presentation structural audit the renderer's scope bindings rest on.
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import * as RendererInvariant from '../src/invariant.ts'
import { SlotRegistry } from '../src/client/registry.ts'

async function setup(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(InvariantRegistry, { enabled: true })
  await ctx.plugin(RendererInvariant).await()
  return ctx
}

const emit = (ctx: Context, event: string, ...args: unknown[]): void => {
  Reflect.apply(ctx.emit.bind(ctx), undefined, [event, ...args])
}

describe('renderer slots/changed invariant', () => {
  it('passes foreign events and a legitimate mutation-then-emission sequence', async () => {
    const ctx = await setup()
    expect(() => { emit(ctx, 'unrelated/event', 'x') }).not.toThrow()
    await ctx.plugin(SlotRegistry).await() // fiber must reach ACTIVE — the audit reads strict ctx.get
    // A real registration bumps the version first and re-emits through
    // onMutate — the audit sees version > 0 and stays quiet. (Erased call:
    // the typed register face rides the wave-1 ui-slots types.)
    const slots = ctx.slots as unknown as { register(options: object, component: unknown): () => void }
    expect(() => slots.register({ name: 'root' }, () => null)).not.toThrow()
  })

  it('fails loud on a missing key and on an emission with no applied mutation', async () => {
    const ctx = await setup()
    expect(() => { emit(ctx, 'slots/changed', '') }).toThrow(/without a slot key/)
    expect(() => { emit(ctx, 'slots/changed', 42) }).toThrow(/without a slot key/)
    await ctx.plugin(SlotRegistry).await()
    // Hand-emitted key that never saw a mutation: version 0 → violation.
    expect(() => { emit(ctx, 'slots/changed', 'never-mutated') })
      .toThrow(/before any mutation bumped its version/)
  })

  it('stays quiet when no slots service is mounted (nothing to audit against)', async () => {
    const ctx = await setup()
    expect(() => { emit(ctx, 'slots/changed', 'any-key') }).not.toThrow()
  })
})

/** Minimal duck-typed list feed: the audit reads only getSnapshot/subscribe. */
function presentationFeed(initial: PresentationSnapshot) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    list: {
      getSnapshot: () => snapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    set(next: PresentationSnapshot): void {
      snapshot = next
      for (const listener of [...listeners]) listener()
    },
  }
}

interface PresentationSnapshot {
  current: string | undefined
  presentation: { visible: readonly string[]; focused: string | undefined; capacity: number }
}

const sound: PresentationSnapshot = {
  current: 'a',
  presentation: { visible: ['a'], focused: 'a', capacity: 1 },
}

async function presentationBench(initial: PresentationSnapshot = sound) {
  const ctx = new Context()
  await ctx.plugin(InvariantRegistry, { enabled: true })
  const feed = presentationFeed(initial)
  ctx.provide('sessions', feed as never)
  await ctx.plugin(RendererInvariant).await()
  return feed
}

describe('renderer session presentation invariant', () => {
  it('accepts a sound presentation and audits every later publication', async () => {
    const feed = await presentationBench()
    expect(() => {
      feed.set({ current: undefined, presentation: { visible: [], focused: undefined, capacity: 2 } })
    }).not.toThrow()
    expect(() => {
      feed.set({ current: 'b', presentation: { visible: ['a', 'b'], focused: 'b', capacity: 2 } })
    }).not.toThrow()
  })

  it('rejects duplicate membership and over-capacity membership', async () => {
    const feed = await presentationBench()
    expect(() => {
      feed.set({ current: 'a', presentation: { visible: ['a', 'a'], focused: 'a', capacity: 2 } })
    }).toThrow(/duplicate Session ids/)
    expect(() => {
      feed.set({ current: 'a', presentation: { visible: ['a', 'b'], focused: 'a', capacity: 1 } })
    }).toThrow(/exceeds capacity/)
  })

  it('rejects focus that disagrees with membership or with the current selection', async () => {
    const feed = await presentationBench()
    expect(() => {
      feed.set({ current: undefined, presentation: { visible: ['a'], focused: undefined, capacity: 1 } })
    }).toThrow(/focus and visible emptiness disagree/)
    expect(() => {
      feed.set({ current: undefined, presentation: { visible: [], focused: 'a', capacity: 1 } })
    }).toThrow(/focus and visible emptiness disagree/)
    expect(() => {
      feed.set({ current: 'a', presentation: { visible: ['a', 'b'], focused: 'ghost', capacity: 2 } })
    }).toThrow(/focused is not visible/)
    expect(() => {
      feed.set({ current: 'b', presentation: { visible: ['a'], focused: 'a', capacity: 1 } })
    }).toThrow(/current differs from/)
  })

  it('detaches with the companion so a disposed application audits nothing', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry, { enabled: true })
    const feed = presentationFeed(sound)
    ctx.provide('sessions', feed as never)
    await ctx.plugin(RendererInvariant).await()
    expect(() => {
      feed.set({ current: 'a', presentation: { visible: ['a', 'a'], focused: 'a', capacity: 2 } })
    }).toThrow(/duplicate Session ids/)

    await ctx.fiber.dispose()

    expect(() => {
      feed.set({ current: 'a', presentation: { visible: ['a', 'a'], focused: 'a', capacity: 2 } })
    }).not.toThrow()
  })
})
