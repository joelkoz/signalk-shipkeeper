// A dialog that holds a form. It never closes by accident: not on a tap outside,
// and not with entries in it unless the person agrees.
import { Modal, type ModalProps } from '@mantine/core'
import { IconChevronLeft } from '@tabler/icons-react'
import { type ReactNode, createContext, useContext, useEffect, useRef, useState } from 'react'
import { useLayout } from '../app/layout'
import { ApiError } from '../api/errors'
import { inPanel } from '../lib/embedded'
import { justAnswered, useConfirm } from './confirm'
import { toast } from './toast'

/** Open dialogs, the newest last. Every one of them hears Escape, and only the newest should act on it. */
const open: symbol[] = []
let handled: Event | undefined

/** What a dialog needs to know of a save begun inside it. */
export interface HeldSave {
  /** Gives up a save that has not been sent yet. False if there is none. */
  stop(): boolean
  /** Sent, and not finished yet. It reports its own outcome. */
  underway(): boolean
  /** The person has left, so its result may no longer move them or close anything. */
  leave(): void
}
interface Holder {
  /** The form inside says whether closing would lose something. */
  hold(unsaved: () => boolean): () => void
  holdSave(save: HeldSave): () => void
  /** A save has ended, so a question about closing during it no longer applies. */
  saveEnded(): void
  close(): void
}
const Context = createContext<Holder | null>(null)
export const useFormDialog = () => useContext(Context)
/** Tells the dialog around it about a save. `useSave` does this for itself. */
export function useSaveInDialog(save: HeldSave, busy: boolean) {
  const dialog = useFormDialog()
  const latest = useRef(save)
  latest.current = save
  useEffect(() => dialog?.holdSave({ stop: () => latest.current.stop(), underway: () => latest.current.underway(), leave: () => latest.current.leave() }), [])
  const was = useRef(busy)
  useEffect(() => {
    if (was.current && !busy) dialog?.saveEnded()
    was.current = busy
  }, [busy])
}
/** For entries that no SaveForm in the dialog holds. */
export function useUnsavedInDialog(unsaved: () => boolean) {
  const dialog = useFormDialog()
  const latest = useRef(unsaved)
  latest.current = unsaved
  useEffect(() => dialog?.hold(() => latest.current()), [])
}
/**
 * The Cancel action of a form in a dialog, which asks first if there are entries.
 * Does nothing outside a dialog. A SaveForm already reports its own entries, so
 * give `unsaved` only for others.
 */
export function useDialogClose(unsaved: () => boolean = () => false): () => void {
  const dialog = useFormDialog()
  useUnsavedInDialog(unsaved)
  return () => dialog?.close()
}

/**
 * As every other dialog opens, except that it ends without a transform. With one, a dialog holds
 * and cuts off whatever is fixed to the screen, such as the pop-ups of the editor.
 */
const TRANSITION: ModalProps['transitionProps'] = {
  duration: 100,
  transition: { in: { opacity: 1, transform: 'none' }, out: { opacity: 0, transform: 'scale(.9) translateY(10px)' }, transitionProperty: 'transform, opacity' }
}

export function FormDialog({ onClose, locked = false, closeOnEscape = true, children, ...props }: Pick<ModalProps, 'opened' | 'title' | 'size' | 'closeOnEscape'> & {
  /** Runs once nothing would be lost, or the person agreed to lose it. The form calls it itself after saving. */
  onClose(): void
  /** Keeps it open while work is under way, such as an upload. */
  locked?: boolean
  children: ReactNode
}) {
  const compact = useLayout() === 'compact'
  const confirm = useConfirm()
  const forms = useRef(new Set<() => boolean>())
  const saves = useRef(new Set<HeldSave>())
  /** The question about closing, while it waits for an answer. */
  const asking = useRef<{ taken: AbortController; whileSaving: boolean } | null>(null)
  const [self] = useState(() => Symbol())
  useEffect(() => {
    if (!props.opened) return
    open.push(self)
    return () => {
      open.splice(open.indexOf(self), 1)
      // Closed some other way, as after a save.
      asking.current?.taken.abort()
    }
  }, [props.opened])
  async function close() {
    if (asking.current || justAnswered() || open.at(-1) !== self || (handled !== undefined && window.event === handled)) return
    handled = window.event
    // Closing calls off a save that has not left yet, so what the question says stays true.
    const stopped = [...saves.current].map((save) => save.stop()).includes(true)
    const underway = [...saves.current].some((save) => save.underway())
    if ([...forms.current].some((unsaved) => unsaved())) {
      asking.current = { taken: new AbortController(), whileSaving: underway }
      const discard = await confirm(
        underway
          ? { title: 'Close while saving?', body: 'A message will say how the save ended. Anything that is not part of it is lost.', action: 'Close', cancel: 'Stay here' }
          : { title: 'Discard your entries?', body: 'They have not been saved.', action: 'Discard', cancel: 'Keep editing', danger: true },
        asking.current.taken.signal
      )
      asking.current = null
      if (!discard) return
    } else if (stopped) toast.failure('Not saved', new ApiError(0, { code: 'stopped', message: 'You closed this before it was sent.' }))
    for (const save of saves.current) save.leave()
    onClose()
  }
  return (
    <Modal
      {...props} onClose={() => void close()} closeOnClickOutside={false} fullScreen={compact}
      closeOnEscape={closeOnEscape && !locked} withCloseButton={!locked} closeButtonProps={{ 'aria-label': inPanel.yes ? 'Back' : 'Close', size: 44, ...(inPanel.yes ? { icon: <IconChevronLeft size={22} aria-hidden /> } : {}) }}
      transitionProps={TRANSITION}
    >
      <Context
        value={{
          hold(unsaved) {
            forms.current.add(unsaved)
            return () => void forms.current.delete(unsaved)
          },
          holdSave(save) {
            saves.current.add(save)
            return () => void saves.current.delete(save)
          },
          saveEnded() {
            if (asking.current?.whileSaving) asking.current.taken.abort()
          },
          close: () => void close()
        }}
      >
        {children}
      </Context>
    </Modal>
  )
}
