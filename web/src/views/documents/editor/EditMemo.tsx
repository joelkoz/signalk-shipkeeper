// Changes a text that ShipKeeper keeps with all its versions (D112, D114).
import { TextInput } from '@mantine/core'
import { useRef } from 'react'
import { useOperation } from '../../../api/queries'
import { FormDialog, useDialogClose } from '../../../components/FormDialog'
import { SaveForm } from '../../../components/SaveForm'
import { QueryState } from '../../../components/states'
import { toast } from '../../../components/toast'
import { useDraft } from '../../../components/useDraft'
import { useSave } from '../../../components/useSave'
import { Changes } from './Changes'
import { MarkdownEditor } from './MarkdownEditor'

interface Values extends Record<string, unknown> {
  content: string
  comment: string
  /** Something is typed in a table that is not in `content` yet. */
  typing: boolean
}
/** A mark that some programs put at the start of a file. Nobody should have to edit around it. */
const plain = (text: string) => text.replace(/^\ufeff/, '')

export function EditMemo({ memoId, title, onClose }: { memoId: string; title: string; onClose(): void }) {
  const memo = useOperation('readMemo', { memoId })
  return (
    // Escape closes the menus of the editor, and must not take the text along.
    <FormDialog opened onClose={onClose} title={`Edit ${title}`} size="75rem" closeOnEscape={false}>
      <QueryState query={memo} what="this text">{({ content, revision }) => <Form memoId={memoId} content={plain(content)} revision={revision} onClose={onClose} />}</QueryState>
    </FormDialog>
  )
}

function Form({ memoId, content, revision, onClose }: { memoId: string; content: string; revision: number; onClose(): void }) {
  const save = useSave()
  const draft = useDraft<Values>({
    values: { content, comment: '', typing: false },
    revision,
    validate: (v) => (v.content.trim() ? {} : { content: 'The text cannot be empty' })
  })
  const { form } = draft
  /** The text these changes started from. */
  const base = useRef({ revision: draft.revision, content })
  /** That text as the formatted view writes it, while the changes are made there. */
  const tidied = useRef<string | null>(null)
  if (base.current.revision !== draft.revision) {
    base.current = { revision: draft.revision, content }
    // It was made from the older text, and must never pass for this one with other formatting.
    tidied.current = null
  }
  const close = useDialogClose()
  async function submit(v: Values) {
    if (v.content === base.current.content) {
      draft.done()
      toast.success('Nothing changed, so nothing was saved.')
      return onClose()
    }
    const tidy = tidied.current
    const saved = await save.operation('editMemo', {
      memoId, expectedRevision: draft.revision, content: v.content, comment: v.comment.trim() || null,
      ...(tidy !== null && tidy !== base.current.content ? { tidied: tidy } : {})
    }, { late: () => toast.success('Your text was saved.') })
    if (!saved) return
    draft.done()
    toast.success('Text saved.')
    onClose()
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action="Save">
      <MarkdownEditor
        label="Text" stored={base.current.content} value={form.values.content} error={form.errors.content as string | undefined} disabled={save.busy}
        onChange={(text) => form.setFieldValue('content', text)} onTidied={(text) => (tidied.current = text)} onTyping={(typing) => form.setFieldValue('typing', typing)}
      />
      {draft.outdated && <Changes label="What was changed elsewhere" before={base.current.content} after={content} />}
      <TextInput label="What did you change?" description="Optional. It is shown in the list of versions." maxLength={500} {...form.getInputProps('comment')} />
    </SaveForm>
  )
}
