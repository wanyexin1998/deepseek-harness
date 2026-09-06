/**
 * The presentation state machine as pure transitions: membership, focus,
 * capacity collapse, and list reconciliation, plus the structural invariants
 * every command must preserve.
 */
import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  initialPresentationState,
  transitionPresentation,
  type SessionPresentationState,
} from '../src/client/sessions/presentation.ts'

const sid = (value: string): SessionId => value as SessionId

function state(
  visible: readonly string[],
  focused: string | undefined,
  capacity: 1 | 2 = 2,
): SessionPresentationState {
  return {
    visible: visible.map(sid),
    focused: focused === undefined ? undefined : sid(focused),
    capacity,
  }
}

describe('session presentation transitions', () => {
  it('starts empty with stock single-pane capacity', () => {
    expect(initialPresentationState()).toEqual({
      visible: [],
      focused: undefined,
      capacity: 1,
    })
  })

  it('opens the first session and appends a beside session after the focus', () => {
    const first = transitionPresentation(initialPresentationState(), {
      type: 'open',
      id: sid('a'),
      disposition: 'replace-focused',
    })
    const enabled = transitionPresentation(first, { type: 'set-capacity', capacity: 2 })
    const split = transitionPresentation(enabled, {
      type: 'open',
      id: sid('b'),
      disposition: 'beside',
    })

    expect(split).toEqual(state(['a', 'b'], 'b'))
  })

  it('focuses a visible session without changing spatial order', () => {
    const before = state(['a', 'b'], 'a')

    expect(transitionPresentation(before, { type: 'focus', id: sid('b') }))
      .toEqual(state(['a', 'b'], 'b'))
  })

  it('replaces the focused slot in place when opening normally or when full', () => {
    const before = state(['a', 'b'], 'a')

    expect(transitionPresentation(before, {
      type: 'open', id: sid('c'), disposition: 'replace-focused',
    })).toEqual(state(['c', 'b'], 'c'))
    expect(transitionPresentation(before, {
      type: 'open', id: sid('c'), disposition: 'beside',
    })).toEqual(state(['c', 'b'], 'c'))
  })

  it('focuses an already-visible session instead of duplicating it', () => {
    const before = state(['a', 'b'], 'a')

    expect(transitionPresentation(before, {
      type: 'open', id: sid('b'), disposition: 'beside',
    })).toEqual(state(['a', 'b'], 'b'))
  })

  it('closes the focus to its right neighbor, then its left neighbor', () => {
    expect(transitionPresentation(state(['a', 'b'], 'a'), {
      type: 'close', id: sid('a'),
    })).toEqual(state(['b'], 'b'))
    expect(transitionPresentation(state(['a', 'b'], 'b'), {
      type: 'close', id: sid('b'),
    })).toEqual(state(['a'], 'a'))
  })

  it('collapses capacity around the focus and reconciles removed sessions', () => {
    expect(transitionPresentation(state(['a', 'b'], 'b'), {
      type: 'set-capacity', capacity: 1,
    })).toEqual(state(['b'], 'b', 1))
    expect(transitionPresentation(state(['a', 'b'], 'a'), {
      type: 'reconcile', eligible: [sid('b')],
    })).toEqual(state(['b'], 'b'))
  })

  it('keeps no duplicate, absent focus, or over-capacity state after every command', () => {
    let current = initialPresentationState()
    const commands = [
      { type: 'set-capacity', capacity: 2 },
      { type: 'open', id: sid('a'), disposition: 'replace-focused' },
      { type: 'open', id: sid('b'), disposition: 'beside' },
      { type: 'open', id: sid('a'), disposition: 'beside' },
      { type: 'focus', id: sid('missing') },
      { type: 'close', id: sid('a') },
    ] as const

    for (const command of commands) {
      current = transitionPresentation(current, command)
      expect(new Set(current.visible).size).toBe(current.visible.length)
      expect(current.visible.length).toBeLessThanOrEqual(current.capacity)
      expect(current.focused === undefined || current.visible.includes(current.focused)).toBe(true)
      expect(current.visible.length === 0).toBe(current.focused === undefined)
    }
  })
})
