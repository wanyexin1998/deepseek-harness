/**
 * Pure state transitions for the client session presentation stage. Spatial
 * order and interaction focus are independent: focusing a visible session
 * never moves its pane, while opening or closing changes membership at a
 * defined position.
 * @module @deepseek-ai/dsh-api-session-controller/session-presentation
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Presentation protocol 2 supports the stock single pane or two visible panes. */
export type SessionPresentationCapacity = 1 | 2

/** How an opened session enters the visible presentation. */
export type SessionOpenDisposition = 'replace-focused' | 'beside'

/** Stable spatial membership plus the session receiving interaction focus. */
export interface SessionPresentationState {
  /** Visible sessions in left-to-right order. */
  readonly visible: readonly SessionId[]
  /** Session receiving keyboard actions and focused-session projections. */
  readonly focused: SessionId | undefined
  /** Maximum number of visible sessions. */
  readonly capacity: SessionPresentationCapacity
}

/** One state-machine input from navigation, layout, capacity, or list reconciliation. */
export type SessionPresentationCommand =
  | { readonly type: 'open'; readonly id: SessionId; readonly disposition: SessionOpenDisposition }
  | { readonly type: 'focus'; readonly id: SessionId }
  | { readonly type: 'close'; readonly id: SessionId }
  | { readonly type: 'set-capacity'; readonly capacity: SessionPresentationCapacity }
  | { readonly type: 'reconcile'; readonly eligible: readonly SessionId[] }

/**
 * Create the stock presentation state.
 * @param focused - restored selected session, when one is already resolved.
 * @returns single-pane state containing the restored session, or the empty stage.
 */
export function initialPresentationState(focused?: SessionId): SessionPresentationState {
  return {
    visible: focused === undefined ? [] : [focused],
    focused,
    capacity: 1,
  }
}

/**
 * Apply one presentation command without mutating the prior state.
 * @param state - current valid presentation state.
 * @param command - requested membership, focus, capacity, or eligibility change.
 * @returns next valid state; unsupported focus/close requests preserve identity.
 */
export function transitionPresentation(
  state: SessionPresentationState,
  command: SessionPresentationCommand,
): SessionPresentationState {
  switch (command.type) {
    case 'open':
      return open(state, command.id, command.disposition)
    case 'focus':
      return focus(state, command.id)
    case 'close':
      return close(state, command.id)
    case 'set-capacity':
      return setCapacity(state, command.capacity)
    case 'reconcile':
      return reconcile(state, command.eligible)
    default:
      return assertNever(command)
  }
}

function open(
  state: SessionPresentationState,
  id: SessionId,
  disposition: SessionOpenDisposition,
): SessionPresentationState {
  if (state.visible.includes(id)) return focus(state, id)
  if (state.focused === undefined || state.visible.length === 0) {
    return { ...state, visible: [id], focused: id }
  }

  const focusedAt = state.visible.indexOf(state.focused)
  if (focusedAt < 0) return { ...state, visible: [id], focused: id }
  if (disposition === 'beside' && state.visible.length < state.capacity) {
    const visible = [...state.visible]
    visible.splice(focusedAt + 1, 0, id)
    return { ...state, visible, focused: id }
  }

  const visible = [...state.visible]
  visible[focusedAt] = id
  return { ...state, visible, focused: id }
}

function focus(state: SessionPresentationState, id: SessionId): SessionPresentationState {
  if (state.focused === id || !state.visible.includes(id)) return state
  return { ...state, focused: id }
}

function close(state: SessionPresentationState, id: SessionId): SessionPresentationState {
  const at = state.visible.indexOf(id)
  if (at < 0) return state
  const visible = state.visible.filter(existing => existing !== id)
  if (state.focused !== id) return { ...state, visible }
  return {
    ...state,
    visible,
    focused: visible[at] ?? visible[at - 1],
  }
}

function setCapacity(
  state: SessionPresentationState,
  capacity: SessionPresentationCapacity,
): SessionPresentationState {
  if (capacity === state.capacity) return state
  if (state.visible.length <= capacity) return { ...state, capacity }
  return {
    visible: state.focused === undefined ? [] : [state.focused],
    focused: state.focused,
    capacity,
  }
}

function reconcile(
  state: SessionPresentationState,
  eligible: readonly SessionId[],
): SessionPresentationState {
  const allowed = new Set(eligible)
  const visible = state.visible.filter(id => allowed.has(id))
  if (visible.length === state.visible.length) return state
  if (state.focused !== undefined && allowed.has(state.focused)) return { ...state, visible }

  const focusedAt = state.focused === undefined ? -1 : state.visible.indexOf(state.focused)
  const right = state.visible.slice(focusedAt + 1).find(id => allowed.has(id))
  const left = state.visible.slice(0, Math.max(0, focusedAt)).findLast(id => allowed.has(id))
  return { ...state, visible, focused: right ?? left ?? visible[0] }
}

function assertNever(value: never): never {
  throw new Error(`unknown session presentation command: ${String(value)}`)
}
