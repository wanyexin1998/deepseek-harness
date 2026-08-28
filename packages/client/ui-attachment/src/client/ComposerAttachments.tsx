import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ComposerAttachment, ComposerAttachmentsProps,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { AttachmentRail } from '../AttachmentRail.tsx'
import type { AttachmentRailItem } from '../AttachmentRail.tsx'
import { DropOverlay } from '../DropOverlay.tsx'
import { ImageLightbox } from '../ImageLightbox.tsx'
import { attachmentRailLabels, dropOverlayLabels, lightboxLabels } from './labels.ts'
import css from './ComposerAttachments.module.css'

/** Rail item retaining its browser-owned attachment for callbacks. */
interface ComposerRailItem extends AttachmentRailItem {
  attachment: ComposerAttachment
}

/** Draft-image rail, pane-scoped drop target, and original-image preview slot entry. */
export function ComposerAttachments({
  attachments, canAcceptDrop, onAddImages, onRemoveImage, dropLimits, t,
}: ComposerAttachmentsProps) {
  const [preview, setPreview] = useState<ComposerAttachment | null>(null)
  const [dragActive, setDragActive] = useState(false)
  // B2 audit: split view mounts one ComposerAttachments per pane. `scope`
  // is this instance's resolved pane (or `document` as the single-pane
  // fallback) and is used only as DropOverlay's portal root — the drag
  // listeners below always attach to `document` itself, see that effect.
  const [scope, setScope] = useState<Document | HTMLElement>(document)
  const dragDepth = useRef(0)
  // Always-rendered zero-size anchor: gives the effect below a node to walk
  // up from via `closest`, independent of drag/preview/rail render state.
  const anchorRef = useRef<HTMLSpanElement>(null)
  const closePreview = useCallback(() => { setPreview(null) }, [])

  useEffect(() => {
    if (preview !== null && !attachments.some(attachment => attachment.id === preview.id)) setPreview(null)
  }, [attachments, preview])

  useEffect(() => {
    // Resolve this instance's own pane (the public `[data-session-pane]`
    // host marker). `pane` only gates pane-LOCAL reactions below (`owns`,
    // used for the overlay and `onAddImages`) and picks DropOverlay's portal
    // root; it does NOT change where the listeners are attached — see the
    // comment on `document.addEventListener` further down. No pane ancestor
    // (single-pane presentation, or any future composer seat rendered
    // outside every pane — none exist today, e.g. a shell.overlay-hosted
    // composer) keeps the original drop-anywhere-on-the-document behavior
    // byte-for-byte: `owns` below always answers true, and `scope` falls
    // back to `document`. That is intentional for single-pane and is simply
    // something to watch if a non-pane composer seat is ever added.
    const pane = anchorRef.current?.closest<HTMLElement>('[data-session-pane]') ?? null
    setScope(pane ?? document)

    // Whether THIS instance owns a given drag event, i.e. it landed inside
    // this instance's own pane (or there is no pane at all). A single file
    // drop reaches every mounted instance's document-level listener, so
    // `owns` is what keeps a drop over pane A from also adding to pane B's
    // draft (the original B2 audit finding) — every pane-local reaction
    // (depth counting, the overlay, `onAddImages`, writing `dropEffect`) is
    // gated behind it. It deliberately does NOT gate `preventDefault` in
    // onDragOver/onDrop below: see the comment there.
    const owns = (event: globalThis.DragEvent): boolean =>
      pane === null || (event.target instanceof Node && pane.contains(event.target))

    const fileTransfer = (event: globalThis.DragEvent): DataTransfer | null => {
      const dataTransfer = event.dataTransfer
      if (dataTransfer === null || !dataTransfer.types.includes('Files')) return null
      return dataTransfer
    }
    const reset = (): void => {
      dragDepth.current = 0
      setDragActive(false)
    }
    const onDragEnter = (event: globalThis.DragEvent): void => {
      if (fileTransfer(event) === null) return
      // Deliberately asymmetric with onDragOver/onDrop below, which call
      // preventDefault unconditionally regardless of `owns`: an uncancelled
      // dragenter that makes some non-pane element (e.g. document.body) the
      // current drag target is harmless, because onDragOver below still
      // cancels every subsequent dragover over that same target, which is
      // what actually suppresses the browser's navigate-to-file default. Do
      // not "fix" this asymmetry by moving preventDefault above this guard.
      if (!owns(event)) return
      event.preventDefault()
      dragDepth.current += 1
      setDragActive(true)
    }
    const onDragOver = (event: globalThis.DragEvent): void => {
      const dataTransfer = fileTransfer(event)
      if (dataTransfer === null) return
      // Unconditional, regardless of `owns`: a file drag anywhere in the
      // document — the sidebar, the details column, the shell overlay, and
      // especially the split view's 8px DragHandle straddling the pane
      // border, all of which sit outside every pane — must still suppress
      // the browser's default navigate-to-file action. Skipping this for a
      // non-owning instance let the browser navigate away on drop and blew
      // away every pane's state (fix-round BLOCKING 1).
      event.preventDefault()
      if (!owns(event)) return
      // Only the owning instance may touch `dropEffect`. Every mounted
      // instance's listener runs for the same event (all attached to
      // `document`), so a non-owning instance writing 'none' after the
      // owner already wrote 'copy' would win as the last writer and
      // silently suppress a valid drop over the real target pane.
      // Accepted trade-off: over a region no pane owns (the sidebar, the
      // details column, the DragHandle between panes), nobody writes
      // `dropEffect` at all, so the browser keeps showing its default
      // "copy" drag cursor there even though the drop is inert (still
      // `preventDefault`d, just not forwarded to `onAddImages`) — chosen
      // over adding cross-instance coordination just to paint a "none"
      // cursor over dead space.
      dataTransfer.dropEffect = canAcceptDrop ? 'copy' : 'none'
    }
    const onDragLeave = (event: globalThis.DragEvent): void => {
      if (fileTransfer(event) === null) return
      // OS-sourced file drags never fire `dragend` — there is no
      // in-document source node for the browser to target — so this
      // exit-through-the-viewport-edge check is the only working reset for
      // that case (NOT the old commit-body claim that window `dragend` is
      // the global reset; `dragend` only fires for a same-document drag
      // source). It runs unconditionally, like the `dragend` listener
      // below: it signals the drag gesture itself ending, not a pane-local
      // leave, so every mounted instance resets itself regardless of `owns`.
      const leftViewport = event.clientX <= 0 || event.clientY <= 0
        || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight
      if ((event.target === document.documentElement || event.target === document.body) && leftViewport) {
        reset()
        return
      }
      if (!owns(event)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragActive(false)
    }
    const onDrop = (event: globalThis.DragEvent): void => {
      const dataTransfer = fileTransfer(event)
      if (dataTransfer === null) return
      // Unconditional, matching onDragOver above (fix-round BLOCKING 1).
      event.preventDefault()
      if (!owns(event)) return
      reset()
      if (canAcceptDrop) onAddImages([...dataTransfer.files])
    }
    // Listeners live on `document` unconditionally — NOT the resolved pane.
    // Per-pane ownership is enforced by `owns()` inside each handler above
    // instead of by listener placement, so a file drag anywhere in the
    // document still reaches every mounted instance and still gets
    // `preventDefault`d, even when it lands outside every pane.
    document.addEventListener('dragenter', onDragEnter)
    document.addEventListener('dragover', onDragOver)
    document.addEventListener('dragleave', onDragLeave)
    document.addEventListener('drop', onDrop)
    // dragend stays on window regardless of pane scope — it signals the
    // drag gesture itself ending, not a location-bound drag/drop event.
    window.addEventListener('dragend', reset)
    return () => {
      document.removeEventListener('dragenter', onDragEnter)
      document.removeEventListener('dragover', onDragOver)
      document.removeEventListener('dragleave', onDragLeave)
      document.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', reset)
    }
  }, [canAcceptDrop, onAddImages])

  const railItems = useMemo<ComposerRailItem[]>(() => attachments.map(attachment => ({
    id: attachment.id,
    previewUrl: attachment.previewUrl,
    alt: attachment.file.name || t('image.pending'),
    removeLabel: t('image.remove', { name: attachment.file.name }),
    attachment,
  })), [attachments, t])

  return (
    <>
      <span ref={anchorRef} data-dsh-attachments-pane-anchor hidden />
      {dragActive && (
        <DropOverlay
          disabled={!canAcceptDrop}
          labels={dropOverlayLabels(t, canAcceptDrop, dropLimits)}
          portalTarget={scope instanceof HTMLElement ? scope : document.body}
        />
      )}
      {railItems.length > 0 && (
        <div className={css.rail}>
          <AttachmentRail
            items={railItems}
            labels={attachmentRailLabels(t)}
            onOpen={(item) => { setPreview(item.attachment) }}
            onRemove={(item) => { onRemoveImage(item.attachment.id) }}
          />
        </div>
      )}
      {preview !== null && (
        <ImageLightbox
          src={preview.previewUrl}
          alt={preview.file.name || t('image.original')}
          labels={lightboxLabels(t)}
          onClose={closePreview}
        />
      )}
    </>
  )
}
