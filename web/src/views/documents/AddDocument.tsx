import { Alert, Button, FileButton, Group, Progress, SegmentedControl, Stack, Text } from '@mantine/core'
import { IconCamera, IconFile } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { MAX_UPLOAD_BYTES, uploadIntent } from '../../api/files'
import { useRecords } from '../../api/queries'
import { recordIntent } from '../../api/saving'
import type { Document } from '../../api/types'
import { SaveForm } from '../../components/SaveForm'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { MAX_MEMO_BYTES, capitalized, formatBytes, imageType, isMarkdown } from '../../lib/files'
import { uuid } from '../../lib/uuid'
import { FormDialog, useDialogClose } from '../../components/FormDialog'
import { DescriptionFields, type Description, checkDescription } from './DescriptionFields'
import classes from './Documents.module.css'
import type { Described } from './filters'
import { NotShownHere } from './OpenDocument'
import { typeToStore } from './types'

interface Values extends Description {
  kind: 'upload' | 'external'
}
const EMPTY: Values = { kind: 'upload', title: '', type: '', documentRevision: '', locator: '', partyId: null, readOnly: true }
/** Phones and tablets offer the camera. A computer's file chooser has no use for it. */
const touch = window.matchMedia('(pointer: coarse)').matches

interface Adding {
  /** Which of the two it starts with. */
  kind?: Values['kind']
  /** `chosen` is whether its person was chosen here, rather than filled in from `performerId`. */
  onAdded(id: string, added: Described, chosen: boolean): void
  /** It was stored after the person closed this, so nothing else has become of it. */
  onLate?(id: string): void
  note?: string
  /** Who did the work it is added to, if that is known. The person is filled in with it (D98). */
  performerId?: string | null
}
/** Adds an upload or a reference to a document kept elsewhere, and reports its ID (D29). */
export function AddDocument({ onClose, ...adding }: Adding & { onClose(): void }) {
  // Closing by accident during a long upload would lose it.
  const [sending, setSending] = useState(false)
  return (
    <FormDialog opened onClose={onClose} title="Add a document" size="lg" locked={sending}>
      <Form {...adding} onSending={setSending} />
    </FormDialog>
  )
}

function Form({ kind = 'upload', onAdded, onLate, note, performerId = null, onSending }: Adding & { onSending(sending: boolean): void }) {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const save = useSave()
  // Each file gets its own ID, so sending it again after a lost answer adds nothing twice.
  const [picked, setPicked] = useState<{ id: string; file: File } | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [referenceId] = useState(uuid)
  const [sent, setSent] = useState<number | null>(null)
  const [stopping, setStopping] = useState(false)
  const transfer = useRef<AbortController | null>(null)
  const attempt = useRef(0)
  const suggested = useRef({ title: '', type: '' })
  useEffect(() => () => transfer.current?.abort(), [])
  // Once stopped, only an answer is missing, and closing loses nothing.
  useEffect(() => onSending(sent !== null && !stopping), [sent, stopping])
  const [initial] = useState<Values>({ ...EMPTY, kind, partyId: performerId })
  const [personChosen, setPersonChosen] = useState(false)
  const draft = useDraft<Values>({ values: initial, revision: 0, validate: (v) => checkDescription(v, v.kind === 'external') })
  const { form } = draft
  const external = form.values.kind === 'external'
  const text = !external && picked !== null && picked.file.size <= MAX_MEMO_BYTES && isMarkdown({ mediaType: picked.file.type, originalFilename: picked.file.name })
  // It can be corrected elsewhere while this is open.
  useEffect(() => {
    if (!personChosen && form.values.partyId !== performerId) form.setFieldValue('partyId', performerId)
  }, [performerId])
  const close = useDialogClose(() => picked !== null)

  function choose(file: File | null, photo = false) {
    if (!file) return
    if (file.size > MAX_UPLOAD_BYTES) return setFileError(`This file is ${formatBytes(file.size)}. The most the server takes is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`)
    if (file.size === 0) return setFileError('This file is empty.')
    setFileError(null)
    setPicked({ id: uuid(), file })
    // A camera names every picture the same, so only a chosen file suggests a title.
    const name = photo ? '' : file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim()
    const next = { title: name, type: file.type.startsWith('image/') || imageType({ mediaType: file.type, originalFilename: file.name }) ? capitalized('photo') : '' }
    // What the last file suggested goes with it. What the person typed stays.
    const pick = (now: string, was: string, then: string) => (now === '' || now === was ? then : now)
    const was = suggested.current
    form.setValues((now) => ({ title: pick(now.title!, was.title, next.title), type: pick(now.type!, was.type, next.type) }))
    suggested.current = next
  }

  async function submit(v: Values) {
    const about = { title: v.title.trim(), type: typeToStore(v.type, documents), documentRevision: v.documentRevision.trim(), partyId: v.partyId }
    let id: string | undefined
    const said = () => toast.success(`${about.title} added to Documents.`)
    const left = { late: (stored: { id: string }) => (said(), onLate?.(stored.id)) }
    if (v.kind === 'external') {
      const record = { ...about, documentRevision: about.documentRevision || null, locator: v.locator.trim() }
      id = (await save.run(recordIntent('shipkeeperDocuments', referenceId, { revision: 0, ...record }), left))?.id
    } else {
      if (!picked) return setFileError('Choose a file')
      const controller = (transfer.current = new AbortController())
      setSent(0)
      const stored = await save.run<Document>(uploadIntent({ ...picked, ...about, readOnly: !text || v.readOnly !== false }, attempt.current, { signal: controller.signal, onProgress: setSent }), left)
      setSent(null)
      setStopping(false)
      if (controller.signal.aborted) attempt.current++
      id = stored?.id
      // The file can be there from an earlier try, with the description it had then.
      if (stored && (stored.title !== about.title || stored.type !== about.type || (stored.documentRevision ?? '') !== about.documentRevision || stored.partyId !== about.partyId)) {
        id = (await save.run(recordIntent('shipkeeperDocuments', stored.id, { revision: stored.revision, ...about, documentRevision: about.documentRevision || null }), left))?.id
      }
    }
    if (!id) return
    draft.done()
    said()
    onAdded(id, { ...about, originalFilename: external ? null : picked!.file.name, locator: external ? v.locator.trim() : null }, personChosen)
  }

  const total = picked?.file.size ?? 1
  const percent = sent === null ? 0 : Math.min(100, Math.round((sent / total) * 100))
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action={external ? 'Add reference' : 'Upload'}>
      {note && <Text c="dimmed">{note}</Text>}
      <SegmentedControl
        fullWidth aria-label="Where the document is" value={form.values.kind} disabled={save.busy}
        onChange={(kind) => form.setFieldValue('kind', kind as Values['kind'])}
        data={[{ value: 'upload', label: 'Upload a file' }, { value: 'external', label: 'Kept elsewhere' }]}
      />
      {!external && (
        <Stack gap="xs">
          {picked && (
            <div className={classes.picked}>
              <span>{picked.file.name}</span>
              <Text c="dimmed" style={{ whiteSpace: 'nowrap' }}>{formatBytes(picked.file.size)}</Text>
            </div>
          )}
          {picked && <NotShownHere file={{ mediaType: picked.file.type, originalFilename: picked.file.name }} />}
          <Group>
            <FileButton onChange={(file) => choose(file)} disabled={save.busy} inputProps={{ 'aria-label': 'File' }}>
              {(props) => <Button {...props} variant="default" leftSection={<IconFile size={18} aria-hidden />}>{picked ? 'Choose another file' : 'Choose a file'}</Button>}
            </FileButton>
            {touch && (
              <FileButton onChange={(file) => choose(file, true)} accept="image/*" capture="environment" disabled={save.busy} inputProps={{ 'aria-label': 'Photo' }}>
                {(props) => <Button {...props} variant="default" leftSection={<IconCamera size={18} aria-hidden />}>Take a photo</Button>}
              </FileButton>
            )}
          </Group>
          {fileError && <Alert color="red" role="alert">{fileError}</Alert>}
        </Stack>
      )}
      <DescriptionFields form={form as never} external={external} text={text} filledIn={!personChosen && form.values.partyId !== null} onParty={() => setPersonChosen(true)} />
      {sent !== null && (
        <Stack gap="xs">
          <Progress value={percent} aria-label="Upload progress" size="lg" />
          <Group justify="space-between">
            <Text role="status">{stopping ? 'Stopping. Nothing more will be sent.' : percent === 100 ? 'Waiting for the server to confirm…' : `${percent}% of ${formatBytes(total)} sent`}</Text>
            <Button variant="default" disabled={stopping} onClick={() => (setStopping(true), transfer.current?.abort())}>Stop upload</Button>
          </Group>
        </Stack>
      )}
    </SaveForm>
  )
}
