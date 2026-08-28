// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type {
  ComposerAttachment, ComposerAttachmentsOwnerProps, ComposerAttachmentsProps,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { ComposerAttachments } from '../src/client/ComposerAttachments.tsx'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const t = ((key: string, params?: Readonly<Record<string, unknown>>): string => {
  const messages: Record<string, string> = {
    'image.pending': '待发送图片',
    'image.original': '原图',
    'image.preview': '原图预览',
    'image.closePreview': '关闭原图预览',
    'image.openOriginal': '查看原图',
    'image.scrollLeft': '向左滚动图片',
    'image.scrollRight': '向右滚动图片',
    'image.dropBlocked': '当前无法添加图片',
    'image.dropTitle': '图片拖动到此处即可添加',
  }
  if (key === 'image.remove') {
    const name = params?.name
    return `移除图片 ${typeof name === 'string' ? name : ''}`
  }
  if (key === 'image.dropDesc') {
    const count = params?.count
    const size = params?.size
    return `最多 ${typeof count === 'number' ? String(count) : ''} 张，每张 ${typeof size === 'string' ? size : ''}`
  }
  return messages[key] ?? key
}) as ComposerAttachmentsProps['t']

function attachment(id: string, name = `${id}.png`): ComposerAttachment {
  return {
    kind: 'image',
    id: id as ComposerAttachment['id'],
    file: new File([Uint8Array.of(1)], name, { type: 'image/png' }),
    previewUrl: `blob:${id}`,
  }
}

function props(overrides: Partial<ComposerAttachmentsOwnerProps> = {}): ComposerAttachmentsProps {
  return {
    attachments: [],
    canAcceptDrop: true,
    onAddImages: () => {},
    onRemoveImage: () => {},
    t,
    ...overrides,
  } as unknown as ComposerAttachmentsProps
}

describe('ComposerAttachments', () => {
  it('accepts file drops anywhere on the document when no session pane wraps it (single-pane fallback), and keeps non-file drags native', () => {
    const onAddImages = vi.fn()
    const view = render(<ComposerAttachments {...props({
      onAddImages,
      dropLimits: { count: 20, size: '5MB' },
    })} />)

    expect(fireEvent.dragEnter(document.body, { dataTransfer: null })).toBe(true)
    const textTransfer = { types: ['text/plain'], files: [], dropEffect: 'none' }
    expect(fireEvent.dragEnter(document.body, { dataTransfer: textTransfer })).toBe(true)
    expect(fireEvent.dragOver(document.body, { dataTransfer: textTransfer })).toBe(true)
    expect(fireEvent.drop(document.body, { dataTransfer: textTransfer })).toBe(true)
    expect(view.queryByRole('status')).toBeNull()

    const image = attachment('dropped').file
    const dataTransfer = { types: ['Files'], files: [image], dropEffect: 'none' }
    expect(fireEvent.dragEnter(document.body, { dataTransfer })).toBe(false)
    expect(view.getByRole('status').textContent).toContain('图片拖动到此处即可添加')
    expect(view.getByRole('status').textContent).toContain('最多 20 张，每张 5MB')
    expect(fireEvent.dragOver(document.body, { dataTransfer })).toBe(false)
    expect(dataTransfer.dropEffect).toBe('copy')
    expect(fireEvent.drop(document.body, { dataTransfer })).toBe(false)
    expect(onAddImages).toHaveBeenCalledWith([image])
    expect(view.queryByRole('status')).toBeNull()
  })

  it('tracks nested file drags and clears an aborted drag', () => {
    const view = render(<ComposerAttachments {...props()} />)
    const dataTransfer = { types: ['Files'], files: [], dropEffect: 'none' }
    fireEvent.dragLeave(document.body, {
      dataTransfer: { types: ['text/plain'], files: [], dropEffect: 'none' },
    })
    fireEvent.dragEnter(document.body, { dataTransfer })
    fireEvent.dragEnter(document.body, { dataTransfer })
    fireEvent.dragLeave(document.body, { dataTransfer, clientX: 5, clientY: 5 })
    expect(view.getByRole('status')).toBeTruthy()
    fireEvent.dragLeave(document.body, { dataTransfer, clientX: 5, clientY: 5 })
    expect(view.queryByRole('status')).toBeNull()
    fireEvent.dragEnter(document.documentElement, { dataTransfer })
    const leftViewport = new Event('dragleave', { bubbles: true, cancelable: true })
    Object.defineProperties(leftViewport, {
      dataTransfer: { value: dataTransfer },
      clientX: { value: -1 },
      clientY: { value: 5 },
    })
    fireEvent(document.documentElement, leftViewport)
    expect(view.queryByRole('status')).toBeNull()
    fireEvent.dragEnter(document.body, { dataTransfer })
    fireEvent.dragEnd(window, { dataTransfer })
    expect(view.queryByRole('status')).toBeNull()
  })

  it('shows a blocked drop without forwarding its files', () => {
    const onAddImages = vi.fn()
    const view = render(<ComposerAttachments {...props({ canAcceptDrop: false, onAddImages })} />)
    const image = attachment('blocked').file
    const dataTransfer = { types: ['Files'], files: [image], dropEffect: 'copy' }
    fireEvent.dragEnter(document.body, { dataTransfer })
    expect(view.getByRole('status').textContent).toBe('当前无法添加图片')
    fireEvent.dragOver(document.body, { dataTransfer })
    expect(dataTransfer.dropEffect).toBe('none')
    fireEvent.drop(document.body, { dataTransfer })
    expect(onAddImages).not.toHaveBeenCalled()
    expect(view.queryByRole('status')).toBeNull()
  })

  it('routes rail removal and closes previews on Escape or attachment removal', () => {
    const onRemoveImage = vi.fn()
    const image = attachment('draft-1', 'pixel.png')
    const initial = props({ attachments: [image], onRemoveImage })
    const view = render(<ComposerAttachments {...initial} />)

    fireEvent.click(view.getByRole('button', { name: '移除图片 pixel.png' }))
    expect(onRemoveImage).toHaveBeenCalledWith(image.id)
    fireEvent.click(view.getByTitle('查看原图'))
    expect(view.getByRole('dialog', { name: '原图预览' })).toBeTruthy()
    view.rerender(<ComposerAttachments {...props({ attachments: [], onRemoveImage })} />)
    expect(view.queryByRole('dialog', { name: '原图预览' })).toBeNull()

    view.rerender(<ComposerAttachments {...initial} />)
    fireEvent.click(view.getByTitle('查看原图'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(view.queryByRole('dialog', { name: '原图预览' })).toBeNull()
  })

  it('labels an unnamed attachment and its original-image preview', () => {
    const image = attachment('unnamed', '')
    const view = render(<ComposerAttachments {...props({ attachments: [image] })} />)
    expect(view.getByAltText('待发送图片')).toBeTruthy()
    fireEvent.click(view.getByTitle('查看原图'))
    expect(view.getByAltText('原图')).toBeTruthy()
  })
})

// B2 audit (packages/client/ui-attachment/src/client/ComposerAttachments.tsx):
// split view mounts one instance per pane. These pin the pane-scoping fix —
// a drop must reach only the pane it physically lands in, never a sibling
// pane, and never a pane at all when it lands outside every one of them —
// and the fix-round follow-up that keeps `preventDefault` firing everywhere
// regardless of ownership (BLOCKING 1: an un-prevented file drag anywhere in
// split view, e.g. the DragHandle between panes, made the browser navigate
// to the file and destroy both panes' state).
describe('ComposerAttachments pane scoping (split view, B2)', () => {
  const panes: HTMLElement[] = []

  function pane(id: string): HTMLElement {
    const el = document.createElement('div')
    el.setAttribute('data-session-pane', id)
    document.body.appendChild(el)
    panes.push(el)
    return el
  }

  // The panes above are appended straight to document.body outside
  // Testing Library's own container bookkeeping, so `cleanup()` (see the
  // file-level afterEach) unmounts the React trees inside them but never
  // removes the pane elements themselves — do that here so each test starts
  // from a clean document.body.
  afterEach(() => {
    panes.splice(0).forEach((el) => { el.remove() })
  })

  it('drops inside one pane reach only that pane, and its overlay stays inside it', () => {
    const paneA = pane('a')
    const paneB = pane('b')
    const onAddImagesA = vi.fn()
    const onAddImagesB = vi.fn()
    render(<ComposerAttachments {...props({ onAddImages: onAddImagesA })} />, { container: paneA })
    render(<ComposerAttachments {...props({ onAddImages: onAddImagesB })} />, { container: paneB })

    const image = attachment('pane-a-drop').file
    const dataTransfer = { types: ['Files'], files: [image], dropEffect: 'none' }

    // Fire on the pane element itself (a real drop surface), not the
    // hidden `[data-dsh-attachments-pane-anchor]` span — that anchor exists
    // only for `closest()` resolution and can never be a real event target.
    fireEvent.dragEnter(paneA, { dataTransfer })
    expect(paneA.querySelector('[role="status"]')).toBeTruthy()
    expect(paneB.querySelector('[role="status"]')).toBeNull()

    fireEvent.dragOver(paneA, { dataTransfer })
    fireEvent.drop(paneA, { dataTransfer })

    expect(onAddImagesA).toHaveBeenCalledWith([image])
    expect(onAddImagesB).not.toHaveBeenCalled()
    expect(paneA.querySelector('[role="status"]')).toBeNull()
  })

  it('a drop outside every pane reaches neither pane, and still suppresses browser navigation', () => {
    const paneA = pane('a')
    const paneB = pane('b')
    const onAddImagesA = vi.fn()
    const onAddImagesB = vi.fn()
    render(<ComposerAttachments {...props({ onAddImages: onAddImagesA })} />, { container: paneA })
    render(<ComposerAttachments {...props({ onAddImages: onAddImagesB })} />, { container: paneB })

    const image = attachment('outside-both-panes').file
    const dataTransfer = { types: ['Files'], files: [image], dropEffect: 'none' }
    // `.toBe(false)` is fireEvent's signal that `preventDefault()` ran.
    // Before the fix-round, a non-owning instance skipped preventDefault
    // entirely for an event outside its own pane, so with every mounted
    // instance non-owning here, nothing prevented the default and the
    // browser would navigate to the dropped file.
    expect(fireEvent.dragOver(document.body, { dataTransfer })).toBe(false)
    expect(fireEvent.drop(document.body, { dataTransfer })).toBe(false)

    expect(onAddImagesA).not.toHaveBeenCalled()
    expect(onAddImagesB).not.toHaveBeenCalled()
  })

  it('a full-viewport-exit reset clears every pane’s overlay regardless of ownership', () => {
    const paneA = pane('a')
    const paneB = pane('b')
    render(<ComposerAttachments {...props()} />, { container: paneA })
    render(<ComposerAttachments {...props()} />, { container: paneB })

    const image = attachment('viewport-exit-reset').file
    const dataTransfer = { types: ['Files'], files: [image], dropEffect: 'none' }

    fireEvent.dragEnter(paneA, { dataTransfer })
    fireEvent.dragEnter(paneB, { dataTransfer })
    expect(paneA.querySelector('[role="status"]')).toBeTruthy()
    expect(paneB.querySelector('[role="status"]')).toBeTruthy()

    // Simulate the drag leaving the browser window entirely — target is
    // document.body with out-of-viewport coordinates, exactly like the
    // single-pane "clears an aborted drag" test above. Neither pane
    // contains document.body, so this is the case a naive `owns()` gate on
    // the reset would break: an OS-sourced file drag never fires `dragend`
    // (no in-document source node), so this viewport-exit check is the
    // only working reset for it, and it must run for every mounted
    // instance or a non-owning pane's overlay would stay stuck forever.
    const leftViewport = new Event('dragleave', { bubbles: true, cancelable: true })
    Object.defineProperties(leftViewport, {
      dataTransfer: { value: dataTransfer },
      clientX: { value: -1 },
      clientY: { value: 5 },
    })
    fireEvent(document.body, leftViewport)

    expect(paneA.querySelector('[role="status"]')).toBeNull()
    expect(paneB.querySelector('[role="status"]')).toBeNull()
  })

  it('entering then leaving pane A hides its own overlay without touching pane B', () => {
    const paneA = pane('a')
    const paneB = pane('b')
    render(<ComposerAttachments {...props()} />, { container: paneA })
    render(<ComposerAttachments {...props()} />, { container: paneB })

    const image = attachment('enter-then-leave').file
    const dataTransfer = { types: ['Files'], files: [image], dropEffect: 'none' }

    fireEvent.dragEnter(paneA, { dataTransfer })
    expect(paneA.querySelector('[role="status"]')).toBeTruthy()
    expect(paneB.querySelector('[role="status"]')).toBeNull()

    fireEvent.dragLeave(paneA, { dataTransfer, clientX: 5, clientY: 5 })
    expect(paneA.querySelector('[role="status"]')).toBeNull()
    expect(paneB.querySelector('[role="status"]')).toBeNull()
  })

  it('dragging from over pane A to over pane B swaps which pane shows the overlay', () => {
    const paneA = pane('a')
    const paneB = pane('b')
    render(<ComposerAttachments {...props()} />, { container: paneA })
    render(<ComposerAttachments {...props()} />, { container: paneB })

    const image = attachment('a-to-b').file
    const dataTransfer = { types: ['Files'], files: [image], dropEffect: 'none' }

    fireEvent.dragEnter(paneA, { dataTransfer })
    expect(paneA.querySelector('[role="status"]')).toBeTruthy()
    expect(paneB.querySelector('[role="status"]')).toBeNull()

    // A real cross-pane drag fires dragleave on the pane being left before
    // dragenter on the one being entered.
    fireEvent.dragLeave(paneA, { dataTransfer, clientX: 5, clientY: 5 })
    fireEvent.dragEnter(paneB, { dataTransfer })

    expect(paneA.querySelector('[role="status"]')).toBeNull()
    expect(paneB.querySelector('[role="status"]')).toBeTruthy()
  })

  it('a non-owning pane never overwrites the owning pane’s dropEffect', () => {
    const paneA = pane('a')
    const paneB = pane('b')
    // B can't accept drops; if its handler ran unguarded it would write
    // 'none' after A's handler already wrote 'copy' for the same event
    // (both instances' listeners sit on the same `document` and receive
    // the identical dispatched event/dataTransfer pair).
    render(<ComposerAttachments {...props({ canAcceptDrop: true })} />, { container: paneA })
    render(<ComposerAttachments {...props({ canAcceptDrop: false })} />, { container: paneB })

    const image = attachment('drop-effect-non-interference').file
    const dataTransfer = { types: ['Files'], files: [image], dropEffect: 'none' }
    // This assertion only works because the test harness passes a plain
    // mutable object as `dataTransfer` (not a real, DnD-session-backed
    // `DataTransfer`), so a write from either instance's handler persists
    // on the same object fireEvent dispatched — jsdom's real `DataTransfer`
    // does not persist `dropEffect` writes outside an actual drag session.
    fireEvent.dragOver(paneA, { dataTransfer })
    expect(dataTransfer.dropEffect).toBe('copy')
  })
})
