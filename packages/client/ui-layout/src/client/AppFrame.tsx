/**
 * Three-column shell frame, registered into the built-in 'root' slot (the web
 * shell renders only 'root'). Owns the grid tracks (sidebar | center |
 * details), the drag handles (pointer capture + rAF throttle), the concession
 * chain (columns.ts), and the child-slot render decisions: the sidebar slot
 * renders HERE with live parameters from the concession solve, and the
 * session-aware occupants render in fixed column positions; strict entries
 * gate themselves on current-session availability while session-maybe
 * entries retain identity. Pure component: everything arrives
 * through the three framework shares — zero cordis or framework imports,
 * zero self-made hooks.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots'
import {
  computeColumns, SIDEBAR_AUTO_COLLAPSE, SIDEBAR_DEFAULT, SPLIT_MIN_CENTER,
} from './columns.ts'
import { DocumentTitle } from './DocumentTitle.tsx'
import type { NS } from './locales.ts'
import type { createLayoutStore } from './stores.ts'
import css from './AppFrame.module.css'

/** Layout-owned callbacks and reactive facts bound by the slot renderer. */
export interface AppFrameInjected {
  /** Presentation verbs the pane chrome drives; membership itself belongs to sessions. */
  presentationActions: {
    focus(id: string): void
    close(id: string): void
  }
  /** Persisted split position writer (clamped by the plugin half). */
  splitRatio: { set(value: number): void }
  /** Reactive split position; the renderer binds it into `useSplitRatio`. */
  hooks: { splitRatio: HostObservable<number> }
}

/** Full composed props: runtime share + child-slot render share + store share + inject face. */
export type AppFrameProps =
  & PropsRuntime<'root'>
  & PropsRenderSlots<
    'sidebar' | 'conversation' | 'details'
    | 'session.pane.right' | 'session.pane.bottom' | 'shell.overlay'
  >
  & PropsStore<ReturnType<typeof createLayoutStore>>
  & InjectFace<AppFrameInjected>
  & PropsLocale<typeof NS>

/** Center column grid item (session-body building block). */
function CenterColumn(props: { children?: ReactNode }) {
  return <div className={css.centerCol}>{props.children}</div>
}

/** Details column grid item; width 0 keeps the subtree mounted (never unmount on close). */
function DetailsColumn(props: { children?: ReactNode }) {
  return <div className={css.detailsCol}>{props.children}</div>
}

/**
 * One drag handle: pointer capture, rAF-throttled dx reports against the drag-start origin.
 * `side` keys the hover-reveal CSS to the owning column.
 */
function DragHandle(props: { side: 'sidebar' | 'details' | 'split'; left: number; onStart: () => void; onDrag: (dx: number) => void; onEnd: () => void }) {
  const [dragging, setDragging] = useState(false)
  const origin = useRef(0)
  const latest = useRef(0)
  const frame = useRef<number | null>(null)
  const callbacks = useRef({ onStart: props.onStart, onDrag: props.onDrag, onEnd: props.onEnd })
  callbacks.current = { onStart: props.onStart, onDrag: props.onDrag, onEnd: props.onEnd }

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    origin.current = e.clientX
    latest.current = e.clientX
    callbacks.current.onStart()
    setDragging(true)
  }, [])
  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    latest.current = e.clientX
    frame.current ??= requestAnimationFrame(() => {
      frame.current = null
      callbacks.current.onDrag(latest.current - origin.current)
    })
  }, [])
  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    e.currentTarget.releasePointerCapture(e.pointerId)
    if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null }
    callbacks.current.onDrag(latest.current - origin.current)
    setDragging(false)
    callbacks.current.onEnd()
  }, [])

  return (
    <div
      className={css.handle}
      style={{ left: props.left }}
      data-side={props.side}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    />
  )
}

/** The three-column frame (see module doc). */
export function AppFrame({
  useStore,
  useSessions,
  actions,
  renderSlot,
  SessionProvider,
  presentationActions,
  splitRatio,
  useSplitRatio,
  t,
}: AppFrameProps) {
  const panels = useStore(s => s)
  const presentation = useSessions(s => s.presentation)
  const paneTitles = useSessions(s => s.byId)
  const splitRatioValue = useSplitRatio(value => value)
  const detailsSession = useSessions((s) => {
    const current = s.current
    return current !== undefined && s.byId[current]?.blank === false ? current : undefined
  })
  const documentTitle = useSessions((s) => {
    const current = s.current
    return current === undefined ? undefined : s.byId[current]?.title
  })
  const frameRef = useRef<HTMLDivElement | null>(null)
  const [viewport, setViewport] = useState(() => window.innerWidth)

  const lastSession = useRef(detailsSession)
  useLayoutEffect(() => {
    if (detailsSession === undefined) return
    if (lastSession.current !== undefined && lastSession.current !== detailsSession) {
      actions.closeDetails()
    }
    lastSession.current = detailsSession
  }, [actions, detailsSession])

  // Track the frame's own box (not the window): rAF-throttled ResizeObserver.
  useEffect(() => {
    const el = frameRef.current
    /* v8 ignore next -- the ref is always attached by effect time: the frame div renders unconditionally. */
    if (el === null) return
    let raf: number | null = null
    const observer = new ResizeObserver(() => {
      raf ??= requestAnimationFrame(() => {
        raf = null
        const width = el.getBoundingClientRect().width
        if (width > 0) setViewport(width)
      })
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [])

  // Narrow viewports auto-collapse the sidebar; the store mirror keeps
  // toggleSidebar's semantics right (narrow toggles flip the manual
  // re-expand override, stores.ts). Collapsed is decided here, so the
  // solver stays breakpoint-free: a narrow re-expand passes the preference
  // (or the default when the wide preference is closed) and the center
  // absorbs the squeeze.
  const narrow = viewport < SIDEBAR_AUTO_COLLAPSE
  useEffect(() => { actions.setNarrow(narrow) }, [actions, narrow])
  const sidebarCollapsed = narrow ? !panels.narrowExpanded : panels.sidebar === 0
  const sidebarPreference = sidebarCollapsed
    ? 0
    : panels.sidebar === 0 ? SIDEBAR_DEFAULT : panels.sidebar
  const cols = computeColumns(viewport, sidebarPreference, detailsSession === undefined ? 0 : panels.details)
  const colsRef = useRef(cols)
  colsRef.current = cols
  const centerWidth = viewport - cols.sidebar - cols.details
  // Below two usable pane widths the split degrades to the focused pane only:
  // two unusable columns are worse than one usable one, and the presentation
  // membership stays untouched so widening restores both.
  const splitNarrow = presentation.visible.length > 1 && centerWidth < SPLIT_MIN_CENTER

  // The drag base is the rendered width captured at drag start (grabbing a
  // concession-clamped panel must not jump back to the stored preference);
  // it stays frozen for the whole gesture so dx deltas do not compound.
  const sidebarBase = useRef(0)
  const detailsBase = useRef(0)
  // Track-level transitions pause for the whole gesture: eased tracks would
  // detach the column edge from the pointer (AppFrame.module.css).
  const [dragging, setDragging] = useState(false)
  const onDragEnd = useCallback(() => { setDragging(false) }, [])
  const onSidebarStart = useCallback(() => { sidebarBase.current = colsRef.current.sidebar; setDragging(true) }, [])
  const onDetailsStart = useCallback(() => { detailsBase.current = colsRef.current.details; setDragging(true) }, [])
  const onSidebarDrag = useCallback((dx: number) => {
    actions.setSidebar(sidebarBase.current + dx)
  }, [actions])
  const onDetailsDrag = useCallback((dx: number) => {
    actions.setDetails(detailsBase.current - dx)
  }, [actions])
  const splitRatioBase = useRef(0)
  const splitCenterBase = useRef(0)
  const onSplitStart = useCallback(() => {
    splitRatioBase.current = splitRatioValue
    splitCenterBase.current = centerWidth
    setDragging(true)
  }, [centerWidth, splitRatioValue])
  const onSplitDrag = useCallback((dx: number) => {
    if (splitCenterBase.current > 0) splitRatio.set(splitRatioBase.current + dx / splitCenterBase.current)
  }, [splitRatio])
  const productTitle = process.env.DSH_CLIENT_TITLE ?? t('brand.localBuild')

  return (
    <div
      ref={frameRef}
      className={css.frame}
      style={{ gridTemplateColumns: `${cols.sidebar}px minmax(0, 1fr) ${cols.details}px` }}
      data-sidebar-collapsed={sidebarCollapsed || undefined}
      data-details-collapsed={cols.details === 0 || undefined}
      data-dragging={dragging || undefined}
    >
      <DocumentTitle
        productTitle={productTitle}
        {...documentTitle === undefined ? {} : { title: documentTitle }}
      />
      <div className={css.sidebarCol}>
        {/* Render-site slot call with live concession output: a closed
            sidebar keeps the mounted slot at the compact-rail width, and the
            component sees its rendered state as owner params decided here
            (collapsed follows the resolved rail, so a derived auto-collapse
            renders the rail UI too). */}
        {renderSlot('sidebar', {
          collapsed: sidebarCollapsed,
          width: cols.sidebar,
        })}
      </div>
      <>
        {/* Both column occupants stay at fixed tree positions from first
            paint — no loading gate: a bare status line reads worse than
            the shell's own pending rendering. The conversation
            is session-maybe; SessionProvider withholds the strict details
            entry while no session is current. */}
        <CenterColumn>
          {presentation.visible.length <= 1
            ? renderSlot('conversation', {})
            : (
              <div
                className={css.split}
                data-session-split
                data-split-narrow={splitNarrow || undefined}
                style={{ gridTemplateColumns: splitNarrow ? '1fr' : `${splitRatioValue}fr ${1 - splitRatioValue}fr` }}
              >
                {presentation.visible.map((sessionId) => {
                  const title = paneTitles[sessionId]?.displayTitle ?? t('pane.untitled')
                  const focused = sessionId === presentation.focused
                  return (
                    <section
                      key={sessionId}
                      className={css.pane}
                      data-session-pane={sessionId}
                      data-focused={focused || undefined}
                      data-pane-hidden={splitNarrow && !focused || undefined}
                      aria-hidden={splitNarrow && !focused || undefined}
                      onPointerDownCapture={() => { presentationActions.focus(sessionId) }}
                    >
                      <header className={css.paneHeader}>
                        <button
                          type="button"
                          className={css.paneTitle}
                          aria-label={`${t('pane.focus')} ${title}`}
                          onClick={() => { presentationActions.focus(sessionId) }}
                        >
                          {title}
                        </button>
                        <button
                          type="button"
                          className={css.paneClose}
                          aria-label={`${t('pane.close')} ${title}`}
                          onClick={() => { presentationActions.close(sessionId) }}
                        >
                          ×
                        </button>
                      </header>
                      {/* The addressed seat rebinds the whole subtree to THIS
                          pane's session: conversation, pane docks and every
                          scoped store inside them read their own session. */}
                      <SessionProvider sessionId={sessionId}>
                        <div className={css.paneSurface}>
                          <div className={css.paneBody}>
                            {renderSlot('conversation', {})}
                          </div>
                          <aside className={css.paneRight} data-session-pane-right>
                            {renderSlot('session.pane.right', { focused })}
                          </aside>
                          <aside className={css.paneBottom} data-session-pane-bottom>
                            {renderSlot('session.pane.bottom', { focused })}
                          </aside>
                        </div>
                      </SessionProvider>
                    </section>
                  )
                })}
              </div>
            )}
        </CenterColumn>
        <DetailsColumn>
          <SessionProvider>{renderSlot('details', {})}</SessionProvider>
        </DetailsColumn>
      </>
      <div className={css.overlayLayer} data-shell-overlay>
        {renderSlot('shell.overlay', {})}
      </div>
      {/* The collapsed rail is fixed-width: no resize handle while closed. */}
      {!sidebarCollapsed && <DragHandle side="sidebar" left={cols.sidebar} onStart={onSidebarStart} onDrag={onSidebarDrag} onEnd={onDragEnd} />}
      {cols.details > 0 && <DragHandle side="details" left={viewport - cols.details} onStart={onDetailsStart} onDrag={onDetailsDrag} onEnd={onDragEnd} />}
      {presentation.visible.length > 1 && !splitNarrow && (
        <DragHandle
          side="split"
          left={cols.sidebar + centerWidth * splitRatioValue}
          onStart={onSplitStart}
          onDrag={onSplitDrag}
          onEnd={onDragEnd}
        />
      )}
    </div>
  )
}
