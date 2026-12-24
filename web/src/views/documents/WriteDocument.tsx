// A document that begins in ShipKeeper, as an empty page (D113).
import { useRef, useState } from 'react'
import { call, readRecord } from '../../api/client'
import { uploadIntent } from '../../api/files'
import { useRecords } from '../../api/queries'
import { FormDialog, useDialogClose } from '../../components/FormDialog'
import { SaveForm } from '../../components/SaveForm'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { uuid } from '../../lib/uuid'
import { DescriptionFields, type Description, checkDescription } from './DescriptionFields'
import { MarkdownEditor } from './editor/MarkdownEditor'
import type { Described } from './filters'
import { typeToStore } from './types'

interface Values extends Description {
  content: string
  /** Something is typed in a table that is not in `content` yet. */
  typing: boolean
}
const EMPTY: Values = { typing: false, title: '', type: 'Owner notes', documentRevision: '', locator: '', partyId: null, content: '' }
/** A name for the file, for when it is downloaded. */
const fileName = (title: string) => `${title.normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'document'}.md`

export function WriteDocument({ onClose, onAdded }: { onClose(): void; onAdded(id: string, added: Described): void }) {
  return (
    <FormDialog opened onClose={onClose} title="Write a document" size="75rem" closeOnEscape={false}>
      <Form onAdded={onAdded} />
    </FormDialog>
  )
}

function Form({ onAdded }: { onAdded(id: string, added: Described): void }) {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const save = useSave()
  const [id] = useState(uuid)
  const draft = useDraft<Values>({
    values: EMPTY, revision: 0,
    validate: (v) => ({ ...checkDescription(v, false), ...(v.content.trim() ? {} : { content: 'Write something first' }) })
  })
  const { form } = draft
  const close = useDialogClose()
  /** An earlier try can have been stored although its answer was lost. */
  const tried = useRef(false)
  async function submit(v: Values) {
    const about = { title: v.title.trim(), type: typeToStore(v.type, documents), documentRevision: v.documentRevision.trim(), partyId: v.partyId }
    const file = new File([v.content], fileName(about.title), { type: 'text/markdown', lastModified: 0 })
    const late = () => toast.success(`${about.title} added to Documents.`)
    const there = tried.current ? await readRecord('shipkeeperDocuments', id).catch(() => null) : null
    tried.current = true
    if (there?.memoId) {
      // This form is the only one that knows the ID, so what is there is what it sent before.
      const memo = await call('readMemo', { memoId: there.memoId }).catch(() => null)
      if (!memo || !(await save.operation('editMemo', { memoId: there.memoId, expectedRevision: memo.revision, content: v.content }))) return
      if (!(await save.record('shipkeeperDocuments', id, { revision: there.revision, ...about, documentRevision: about.documentRevision || null }))) return
      draft.done()
      late()
      return onAdded(id, { ...about, originalFilename: there.originalFilename, locator: null })
    }
    const stored = await save.run(uploadIntent({ id, file, text: v.content, ...about, readOnly: false }, 0, { signal: new AbortController().signal, onProgress() {} }), { late })
    if (!stored) return
    draft.done()
    late()
    onAdded(stored.id, { ...about, originalFilename: file.name, locator: null })
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action="Save">
      <DescriptionFields form={form as never} external={false} />
      <MarkdownEditor label="Text" stored="" value={form.values.content} error={form.errors.content as string | undefined} disabled={save.busy} onChange={(text) => form.setFieldValue('content', text)} onTidied={() => {}} onTyping={(typing) => form.setFieldValue('typing', typing)} />
    </SaveForm>
  )
}
