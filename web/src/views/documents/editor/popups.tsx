// Keeps the pop-ups for links where they can be seen and used (D114). By itself the
// editor places them once, by the selection, however much of that is out of sight.
import { type RectData, activeEditor$, addComposerChild$, linkDialogState$, realmPlugin, useRealm } from '@mdxeditor/editor'
import type { LexicalEditor } from 'lexical'
import { useEffect } from 'react'

/** The height of the largest of them with its arrow, which has to fit above or below the selection. */
const ROOM = 290

/** What can be seen of the text that `root` is part of. */
function visibleArea(root: HTMLElement) {
  const area = { top: 0, bottom: window.innerHeight }
  for (let e = root.parentElement; e; e = e.parentElement) {
    if (getComputedStyle(e).overflowY === 'visible') continue
    const { top, bottom } = e.getBoundingClientRect()
    area.top = Math.max(area.top, top)
    area.bottom = Math.min(area.bottom, bottom)
  }
  const toolbar = root.closest('.mdxeditor')?.querySelector('[role=toolbar]')?.getBoundingClientRect()
  if (toolbar) area.top = Math.max(area.top, toolbar.bottom)
  return area
}

/** The part of the selection that can be seen, and no more of it than leaves room for the pop-up. */
function placeFor(selection: RectData, root: HTMLElement): RectData {
  const area = visibleArea(root)
  const within = (y: number) => Math.max(area.top, Math.min(y, area.bottom))
  const top = within(selection.top)
  let bottom = within(selection.top + selection.height)
  if (top < ROOM) bottom = Math.min(bottom, Math.max(top, window.innerHeight - ROOM))
  return { ...selection, top, height: bottom - top }
}

/**
 * Where on the screen the selection is, or the image a link is for. With the caret in
 * a link it is that link. What the editor says itself is wrong in Safari before 18,
 * which has `backdropFilter` only with a prefix.
 */
function measure(editor: LexicalEditor, root: HTMLElement, imageKey?: string): RectData | null {
  if (imageKey !== undefined) return editor.getElementByKey(imageKey)?.getBoundingClientRect() ?? null
  const selection = getSelection()
  const at = selection?.anchorNode
  if (!selection || !at || !root.contains(at)) return null
  if (!selection.isCollapsed) {
    const range = selection.getRangeAt(0).getBoundingClientRect()
    return range.height ? range : null
  }
  const { top, left, height } = (at instanceof Element ? at : at.parentElement!).getBoundingClientRect()
  return { top, left, height, width: 0 }
}

function LinkPopupPlace() {
  const realm = useRealm()
  useEffect(() => {
    /** Where the selection was when it was measured, and where its text was then. */
    let found: { selection: RectData; text: DOMRect } | null = null
    /** The last place given to the pop-up, by the editor or here. */
    let given: RectData | undefined
    const place = () => {
      const state = realm.getValue(linkDialogState$)
      const root = realm.getValue(activeEditor$)?.getRootElement()
      if (state.type === 'inactive' || !root || !found) return
      const now = root.getBoundingClientRect()
      const { selection: { top, left, width, height }, text } = found
      const rectangle = placeFor({ top: top + now.top - text.top, left: left + now.left - text.left, width, height }, root)
      const { rectangle: before } = state
      if (rectangle.top === before.top && rectangle.left === before.left && rectangle.width === before.width && rectangle.height === before.height) return
      given = rectangle
      realm.pub(linkDialogState$, { ...state, rectangle })
    }
    const stop = realm.sub(linkDialogState$, (state) => {
      // From the link to its form and back, the editor passes on the place it had.
      if (state.type !== 'inactive' && state.rectangle === given) return
      given = state.rectangle
      const editor = realm.getValue(activeEditor$)
      const root = editor?.getRootElement()
      found = state.type === 'inactive' || !root ? null : { selection: measure(editor!, root, state.decoratorNodeKey) ?? state.rectangle, text: root.getBoundingClientRect() }
      // Not at once, or whoever is told next would get the editor's own place last. It is still before anything is drawn.
      if (found) queueMicrotask(place)
    })
    // By itself the editor hears Escape only while the focus is in the text.
    const pressed = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || realm.getValue(linkDialogState$).type !== 'preview') return
      if (!(event.target instanceof Element && event.target.closest('.mdxeditor-popup-container'))) return
      realm.getValue(activeEditor$)?.focus(() => realm.pub(linkDialogState$, { type: 'inactive' }))
    }
    // The text scrolls, and so does the dialog around it. Neither tells the window.
    document.addEventListener('scroll', place, true)
    document.addEventListener('keydown', pressed)
    return () => {
      stop()
      document.removeEventListener('scroll', place, true)
      document.removeEventListener('keydown', pressed)
    }
  }, [realm])
  return null
}

export const linkPopupPlace = realmPlugin({ init: (realm) => realm.pub(addComposerChild$, LinkPopupPlace) })
