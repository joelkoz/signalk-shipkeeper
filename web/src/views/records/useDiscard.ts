import { useConfirm } from '../../components/confirm'
import type { Draft } from '../../components/useDraft'

/** Cancel for a form that closes in place. It asks first if there are entries to lose, as dialogs do. */
export function useDiscard(draft: Pick<Draft<any>, 'unsaved' | 'done'>, close: () => void): () => Promise<void> {
  const confirm = useConfirm()
  return async () => {
    if (draft.unsaved()) {
      const discard = await confirm({ title: 'Discard your entries?', body: 'They have not been saved.', action: 'Discard', cancel: 'Keep editing', danger: true })
      if (!discard) return
    }
    draft.done()
    close()
  }
}
