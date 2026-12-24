// A document that begins in ShipKeeper, as an empty page (D113).
import { useRef, useState } from 'react'
import { call, readRecord } from '../../api/client'
import { ApiError, UnverifiedError } from '../../api/errors'
import { uploadIntent } from '../../api/files'
import { useRecords } from '../../api/queries'
import { type Intent, recordIntent, reflects } from '../../api/saving'
import type { Document } from '../../api/types'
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

type About = Pick<Description, 'title' | 'type' | 'documentRevision' | 'partyId'>
/**
 * Stores the text as a new document. An earlier try can have been stored although
 * its answer was lost, so a later one looks first, and corrects what is there.
 * Once there is something, no error may say that nothing was saved.
 */
function writeIntent(id: string, file: File, content: string, about: About, tried: { current: boolean }): Intent<Document> {
  const upload = uploadIntent({ id, file, text: content, ...about, readOnly: false }, 0, { signal: new AbortController().signal, onProgress() {} })
  const requestId = uuid()
  /** A lost connection is not caught here, so that it is looked into again. */
  const unclear = (message: string) => (error: unknown): never => {
    throw error instanceof ApiError ? new UnverifiedError(`${message} ${error.message}`) : error
  }
  async function correct(): Promise<Document> {
    const there = await readRecord('shipkeeperDocuments', id).catch(unclear('It is not clear whether your earlier try was saved.'))
    if (!there?.memoId) return upload.settle!()
    // This form is the only one that knows the ID, so what is there is what it sent before.
    const older = unclear('An earlier try was saved, with the text it had then. The changes since are only here.')
    const memo = await call('readMemo', { memoId: there.memoId }).catch(older)
    if (memo.content !== content) await call('editMemo', { memoId: there.memoId, expectedRevision: memo.revision, content }, { requestId }).catch(older)
    const record = { ...about, documentRevision: about.documentRevision || null }
    if (!reflects(there, record)) {
      await recordIntent('shipkeeperDocuments', id, { revision: there.revision, ...record }).send().catch(unclear('Your text is saved, but the title, type and other details are still those of an earlier try.'))
    }
    return { ...there, ...record }
  }
  return {
    key: upload.key,
    send() {
      if (tried.current) return correct()
      tried.current = true
      return upload.send()
    },
    settle: correct
  }
}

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
  const tried = useRef(false)
  async function submit(v: Values) {
    const about = { title: v.title.trim(), type: typeToStore(v.type, documents), documentRevision: v.documentRevision.trim(), partyId: v.partyId }
    const file = new File([v.content], fileName(about.title), { type: 'text/markdown', lastModified: 0 })
    const late = () => toast.success(`${about.title} added to Documents.`)
    const stored = await save.run(writeIntent(id, file, v.content, about, tried), { late })
    if (!stored) return
    draft.done()
    late()
    onAdded(stored.id, { ...about, originalFilename: stored.originalFilename, locator: null })
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action="Save">
      <DescriptionFields form={form as never} external={false} />
      <MarkdownEditor label="Text" stored="" value={form.values.content} error={form.errors.content as string | undefined} disabled={save.busy} onChange={(text) => form.setFieldValue('content', text)} onTidied={() => {}} onTyping={(typing) => form.setFieldValue('typing', typing)} />
    </SaveForm>
  )
}
