// A document that begins in ShipKeeper, as an empty page (D113).
import { Text } from '@mantine/core'
import { useRef, useState } from 'react'
import { call, readRecord } from '../../api/client'
import { ApiError, ConnectionError, OutsideRefusal, UnverifiedError } from '../../api/errors'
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
interface Try {
  content: string
  record: Omit<About, 'documentRevision'> & { documentRevision: string | null }
}
/**
 * Stores the text as a new document. An earlier try can have been stored although
 * its answer was lost, so a later one looks first, and corrects what is there. It
 * replaces only what this form sent itself, because others can edit it by then.
 * Once there is something, no error may say that nothing was saved.
 */
function writeIntent(id: string, file: File, content: string, about: About, tries: Try[]): Intent<Document> {
  const upload = uploadIntent({ id, file, text: content, ...about, readOnly: false }, 0, { signal: new AbortController().signal, onProgress() {} })
  const requestId = uuid()
  const record = { ...about, documentRevision: about.documentRevision || null }
  const earlier = tries.length > 0
  tries.push({ content, record })
  /** No answer of ShipKeeper's own, as while it restarts, so it is looked into again like a lost connection. */
  const settled = (error: unknown): ApiError => {
    if (!(error instanceof ApiError) || error instanceof OutsideRefusal || error.status >= 500) throw error instanceof ConnectionError ? error : new ConnectionError(error)
    return error
  }
  /** Something of it is stored. The fields at fault are still marked. */
  const partly = (message: string) => (error: unknown): never => {
    const { message: why, fields } = settled(error)
    throw new ApiError(409, { code: 'alreadyStored', message: `${message} ${why}`, fields })
  }
  /** What is there is not from this form. That is fine if it sent only one version, which others then went on from. */
  function changedByOthers() {
    if (tries.every((t) => t.content === content && reflects(t.record, record))) return
    throw new ApiError(409, { code: 'alreadyStored', message: 'An earlier try was saved, and someone has changed it since. Copy what you added, and put it into the document in Documents.' })
  }
  async function correct(): Promise<Document> {
    const there = await readRecord('shipkeeperDocuments', id).catch((error) => {
      throw new UnverifiedError(`It is not clear whether your earlier try was saved. ${settled(error).message}`)
    })
    if (!there) {
      await upload.settle!()
      // An earlier try may have arrived just before it, and would then be what is there.
      return correct()
    }
    if (!there.memoId) return there
    const older = partly('An earlier try was saved, with the text it had then.')
    const memo = await call('readMemo', { memoId: there.memoId }).catch(older)
    if (memo.content !== content) {
      if (tries.some((t) => t.content === memo.content)) await call('editMemo', { memoId: there.memoId, expectedRevision: memo.revision, content }, { requestId }).catch(older)
      else changedByOthers()
    }
    if (!reflects(there, record)) {
      if (tries.some((t) => reflects(there, t.record))) {
        await recordIntent('shipkeeperDocuments', id, { revision: there.revision, ...record }).send().catch(partly('Your text is saved, but the title, type and other details are still those of an earlier try.'))
      } else changedByOthers()
    }
    return { ...there, ...record }
  }
  return { key: upload.key, send: () => (earlier ? correct() : upload.send()), settle: correct }
}

interface Writing {
  onAdded(id: string, added: Described): void
  /** It was stored after the person closed this, so nothing else has become of it. */
  onLate?(id: string): void
  /** What else becomes of it, where it is written for some record. */
  note?: string
}
export function WriteDocument({ onClose, ...writing }: Writing & { onClose(): void }) {
  return (
    <FormDialog opened onClose={onClose} title="Write a document" size="75rem" closeOnEscape={false}>
      <Form {...writing} />
    </FormDialog>
  )
}

function Form({ onAdded, onLate, note }: Writing) {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const save = useSave()
  const [id] = useState(uuid)
  const draft = useDraft<Values>({
    values: EMPTY, revision: 0,
    validate: (v) => ({ ...checkDescription(v, false), ...(v.content.trim() ? {} : { content: 'Write something first' }) })
  })
  const { form } = draft
  const close = useDialogClose()
  /** Everything this form has sent. */
  const tries = useRef<Try[]>([])
  async function submit(v: Values) {
    const about = { title: v.title.trim(), type: typeToStore(v.type, documents), documentRevision: v.documentRevision.trim(), partyId: v.partyId }
    const file = new File([v.content], fileName(about.title), { type: 'text/markdown', lastModified: 0 })
    const said = () => toast.success(`${about.title} added to Documents.`)
    const late = () => (said(), onLate?.(id))
    const stored = await save.run(writeIntent(id, file, v.content, about, tries.current), { late })
    if (!stored) return
    draft.done()
    said()
    onAdded(stored.id, { ...about, originalFilename: stored.originalFilename, locator: null })
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action="Save">
      {note && <Text c="dimmed">{note}</Text>}
      <DescriptionFields form={form as never} external={false} />
      <MarkdownEditor label="Text" stored="" value={form.values.content} error={form.errors.content as string | undefined} disabled={save.busy} onChange={(text) => form.setFieldValue('content', text)} onTidied={() => {}} onTyping={(typing) => form.setFieldValue('typing', typing)} />
    </SaveForm>
  )
}
