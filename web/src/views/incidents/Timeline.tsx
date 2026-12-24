// The notes of an incident and what was done about it, by date (D115).
import { Button, Group, Stack, Text, TextInput } from '@mantine/core'
import { IconPencil, IconPlus, IconSettings, IconVersions } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useOperation, useRecords } from '../../api/queries'
import type { Incident, IncidentNote, Task } from '../../api/types'
import { useVessel } from '../../app/vessel-day'
import { useConfirm } from '../../components/confirm'
import { FormDialog, useDialogClose } from '../../components/FormDialog'
import { Panel } from '../../components/Panel'
import { RecordPicker } from '../../components/pickers'
import { SaveForm } from '../../components/SaveForm'
import { LoadingState, PendingState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { formatDate, formatMoment } from '../../lib/dates'
import { useSession } from '../../session/session'
import { EditMemo } from '../documents/editor/EditMemo'
import { MarkdownEditor } from '../documents/editor/MarkdownEditor'
import { Versions } from '../documents/editor/Versions'
import equipment from '../equipment/Equipment.module.css'
import { ServiceRow } from '../equipment/ServiceRow'
import classes from './Incidents.module.css'

type Entry = { day: string | null; key: string } & ({ note: IncidentNote } | { service: Task })

export function Timeline({ incident: i, services }: { incident: Incident; services: Task[] | undefined }) {
  const { canWrite } = useSession()
  const [adding, setAdding] = useState(false)
  const entries: Entry[] = [
    ...i.notes.map((note) => ({ day: note.notedOn, key: note.id, note })),
    ...(services ?? []).map((service) => ({ day: service.completion!.serviceDate, key: service.id, service }))
  ]
  // The notes come in order. On one day they come before the work that followed from them.
  entries.sort((a, b) => (a.day === b.day ? 0 : a.day === null ? 1 : b.day === null ? -1 : a.day < b.day ? -1 : 1))
  return (
    <Panel
      title="Notes and repairs" count={entries.length} flush
      actions={canWrite && <Button variant="subtle" onClick={() => setAdding(true)} leftSection={<IconPlus size={18} aria-hidden />}>Add note</Button>}
    >
      {entries.length === 0 ? (
        <p className={equipment.none}>Nothing yet. Write down what you found and measured, and keep it up to date as you learn more.</p>
      ) : (
        <ol className={classes.timeline} aria-label="Notes and repairs">
          {entries.map((e) => <li key={e.key}>{'note' in e ? <Note note={e.note} incidentId={i.id} /> : <ServiceRow task={e.service} targetName="Service" />}</li>)}
        </ol>
      )}
      {adding && <AddNote incidentId={i.id} onClose={() => setAdding(false)} />}
    </Panel>
  )
}

function Note({ note: n, incidentId }: { note: IncidentNote; incidentId: string }) {
  const { canWrite } = useSession()
  const vessel = useVessel()
  const [shown, setShown] = useState(false)
  const [open, setOpen] = useState<'edit' | 'versions' | 'details' | null>(null)
  const id = useId()
  const close = () => setOpen(null)
  const document = { id: n.id, title: n.title }
  return (
    <>
      <button type="button" className={classes.toggle} aria-expanded={shown} aria-controls={id} onClick={() => setShown(!shown)}>
        <span className={classes.name}>{n.title}</span>
        <span className={classes.day}>
          {n.notedOn ? formatDate(n.notedOn) : 'Undated'}
          {n.savedAt && vessel && ` · ${n.revision > 1 ? `version ${n.revision}, ` : ''}saved ${formatMoment(n.savedAt, vessel)}`}
        </span>
      </button>
      <div id={id} className={classes.body} hidden={!shown}>
        {shown && (
          <Stack gap="sm">
            <Content memoId={n.memoId} document={document} />
            <Group gap="sm">
              {canWrite && <Button variant="default" onClick={() => setOpen('edit')} leftSection={<IconPencil size={18} aria-hidden />} aria-label={`Edit ${n.title}`}>Edit</Button>}
              <Button variant="default" onClick={() => setOpen('versions')} leftSection={<IconVersions size={18} aria-hidden />} aria-label={`Versions of ${n.title}`}>Versions ({n.revision})</Button>
              {canWrite && <Button variant="default" onClick={() => setOpen('details')} leftSection={<IconSettings size={18} aria-hidden />} aria-label={`Title and date of ${n.title}`}>Title and date</Button>}
            </Group>
          </Stack>
        )}
      </div>
      {open === 'edit' && <EditMemo memoId={n.memoId} title={n.title} onClose={close} />}
      {open === 'versions' && <Versions memoId={n.memoId} document={document} readOnly={false} onClose={close} />}
      {open === 'details' && <NoteDetails note={n} incidentId={incidentId} onClose={close} />}
    </>
  )
}

function Content({ memoId, document }: { memoId: string; document: { id: string; title: string } }) {
  const text = useOperation('readMemo', { memoId })
  const formatter = useQuery({ queryKey: ['code', 'markdown'], queryFn: async () => (await import('../documents/MarkdownText')).MarkdownText, staleTime: Infinity })
  if (!text.data || !formatter.data) return <PendingState queries={[text, formatter]} what="this note" />
  const Formatted = formatter.data
  return <Formatted text={text.data.content} document={document} />
}

interface NoteValues extends Record<string, unknown> {
  title: string
  notedOn: string
  content: string
  typing: boolean
}
function AddNote({ incidentId, onClose }: { incidentId: string; onClose(): void }) {
  const vessel = useVessel()
  return (
    <FormDialog opened onClose={onClose} title="Add a note" size="75rem" closeOnEscape={false}>
      {vessel ? <AddForm incidentId={incidentId} today={vessel.today} onClose={onClose} /> : <LoadingState rows={4} />}
    </FormDialog>
  )
}
function AddForm({ incidentId, today, onClose }: { incidentId: string; today: string; onClose(): void }) {
  const save = useSave()
  const [initial] = useState<NoteValues>({ title: '', notedOn: today, content: '', typing: false })
  const draft = useDraft<NoteValues>({
    values: initial, revision: 0,
    validate: (v) => ({ ...(v.title.trim() ? {} : { title: 'Give it a title, such as Testing and diagnosis' }), ...(v.content.trim() ? {} : { content: 'Write something first' }) })
  })
  const { form } = draft
  const close = useDialogClose()
  async function submit(v: NoteValues) {
    if (!(await save.operation('addIncidentNote', { incidentId, title: v.title.trim(), notedOn: v.notedOn || null, content: v.content }, { late: () => toast.success('Your note was added.') }))) return
    draft.done()
    toast.success('Note added.')
    onClose()
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action="Add note">
      <TextInput label="Title" placeholder="Testing and diagnosis" data-autofocus {...form.getInputProps('title')} />
      <TextInput type="date" label="Date" max={today} description="The day it is about. Leave it empty if you don’t know." {...form.getInputProps('notedOn')} />
      <MarkdownEditor
        label="Text" stored="" value={form.values.content} error={form.errors.content as string | undefined} disabled={save.busy}
        onChange={(text) => form.setFieldValue('content', text)} onTidied={() => {}} onTyping={(typing) => form.setFieldValue('typing', typing)}
      />
    </SaveForm>
  )
}

/** What a note is called, its date and the incident it belongs to, and the way to delete it. */
function NoteDetails({ note: n, incidentId, onClose }: { note: IncidentNote; incidentId: string; onClose(): void }) {
  return (
    <FormDialog opened onClose={onClose} title={`Title and date of ${n.title}`} size="lg">
      <DetailsForm note={n} incidentId={incidentId} onClose={onClose} />
    </FormDialog>
  )
}
function DetailsForm({ note: n, incidentId, onClose }: { note: IncidentNote; incidentId: string; onClose(): void }) {
  const save = useSave()
  const deleting = useSave()
  const confirm = useConfirm()
  const vessel = useVessel()
  const { data: incidents } = useRecords('shipkeeperIncidents')
  const draft = useDraft<{ title: string; notedOn: string; incidentId: string }>({
    values: { title: n.title, notedOn: n.notedOn ?? '', incidentId }, revision: 0,
    validate: (v) => (v.title.trim() ? {} : { title: 'Give it a title' })
  })
  const { form } = draft
  const close = useDialogClose()
  async function submit(v: { title: string; notedOn: string; incidentId: string }) {
    if (!(await save.operation('changeIncidentNote', { noteId: n.id, title: v.title.trim(), notedOn: v.notedOn || null, incidentId: v.incidentId }))) return
    draft.done()
    toast.success(v.incidentId === incidentId ? 'Note saved.' : `Note moved to ${incidents?.find((i) => i.id === v.incidentId)?.title ?? 'the other incident'}.`)
    onClose()
  }
  async function remove() {
    const agreed = await confirm({ title: 'Delete this note?', body: `${n.title} is deleted with ${n.revision === 1 ? 'its text' : `all ${n.revision} versions of its text`}. This cannot be undone.`, action: 'Delete note', danger: true })
    if (!agreed || !(await deleting.operation('removeIncidentNote', { noteId: n.id, expectedRevision: n.revision }))) return
    draft.done()
    toast.success(`${n.title} deleted.`)
    onClose()
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action="Save">
      <TextInput label="Title" {...form.getInputProps('title')} />
      <TextInput type="date" label="Date" max={vessel?.today} description="The day it is about. Leave it empty if you don’t know." {...form.getInputProps('notedOn')} />
      <RecordPicker
        label="Incident" description="Choose another one to move the note there, as when two turn out to be one." clearable={false} value={form.values.incidentId}
        options={incidents?.map((i) => ({ value: i.id, label: i.title, detail: i.startedOn ? formatDate(i.startedOn) : undefined })).sort((a, b) => a.label.localeCompare(b.label))}
        onChange={(id) => id && form.setFieldValue('incidentId', id)} error={form.errors.incidentId}
      />
      <div>
        <Button variant="subtle" color="red" onClick={() => void remove()} loading={deleting.busy}>Delete this note…</Button>
        {deleting.error && <Text c="red" role="alert">{deleting.error.message}</Text>}
      </div>
    </SaveForm>
  )
}
