// The forms of the panel. They load on first use, because most of the time
// somebody only looks. Each fills the panel until it is saved or canceled (D126).
import { Alert, Collapse, Input, Stack, Text, TextInput, Textarea } from '@mantine/core'
import { type ReactNode, useRef, useState } from 'react'
import { serverNow } from '../api/client'
import { useOperation, useRecord, useRecords } from '../api/queries'
import type { Incident, TaskItem } from '../api/types'
import { link } from '../app/router'
import { type Vessel, useVessel } from '../app/vessel-day'
import { FormDialog, useDialogClose } from '../components/FormDialog'
import { MoreButton } from '../components/MoreButton'
import { TargetPicker } from '../components/pickers'
import { SaveForm } from '../components/SaveForm'
import { LoadingState, PendingState, isShown } from '../components/states'
import { toast } from '../components/toast'
import { useDraft } from '../components/useDraft'
import { useSave } from '../components/useSave'
import { noteTitle } from '../lib/activity'
import { typedText } from '../lib/typed-text'
import { uuid } from '../lib/uuid'
import { CERTAINTY, INCIDENT_STATUS, PRIORITY, SEVERITY } from '../lib/words'
import { LogIncident } from '../views/incidents/LogIncident'
import { causeText, useInvolved } from '../views/incidents/words'
import { CompleteDialog } from '../views/work/CompleteDialog'
import { TASK_FIELDS, type TaskValues, checkTask, toRecord, toValues } from '../views/work/task-values'
import { Choice } from './Choice'
import { FullPage } from './Page'

export type Form = { kind: 'newTask' } | { kind: 'newIncident' } | { kind: 'complete' | 'note' | 'close'; id: string }

export default function Forms({ form, onDone }: { form: Form; onDone(): void }) {
  switch (form.kind) {
    case 'newTask':
      return <FormDialog opened onClose={onDone} title="Add new task"><NewTask onDone={onDone} /></FormDialog>
    case 'newIncident':
      return <LogIncident short onClose={onDone} onLogged={onDone} />
    case 'complete':
      return <Complete id={form.id} onDone={onDone} />
    case 'note':
      return <FormDialog opened onClose={onDone} title="Add note"><AboutIncident id={form.id}>{(incident, vessel) => <AddNote incident={incident} vessel={vessel} onDone={onDone} />}</AboutIncident></FormDialog>
    case 'close':
      return <FormDialog opened onClose={onDone} title="Close incident"><AboutIncident id={form.id}>{(incident, vessel) => <CloseIncident incident={incident} vessel={vessel} onDone={onDone} />}</AboutIncident></FormDialog>
  }
}

const options = <K extends string>(words: Record<K, string>) => Object.entries(words) as [K, string][]
/** No meter is asked for here. A due point at a reading waits for the full app. */
const NO_METERS = new Map()

function NewTask({ onDone }: { onDone(): void }) {
  // One ID for the life of the form, so a repeated save finds the same task.
  const [id] = useState(uuid)
  const [initial] = useState(() => toValues({ target: { kind: 'vessel' } }, NO_METERS))
  const draft = useDraft<TaskValues>({ values: initial, revision: 0, validate: (v) => checkTask(v, NO_METERS) })
  const { form } = draft
  const save = useSave()
  const close = useDialogClose()
  const [more, setMore] = useState(false)
  async function submit(values: TaskValues) {
    if (!(await save.record('shipkeeperTasks', id, { ...toRecord(values, NO_METERS, null), revision: 0 }))) return
    draft.done()
    toast.success('Task added.')
    onDone()
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action="Add task" fieldNames={TASK_FIELDS}>
      <TextInput label="What needs doing" placeholder="Replace the bilge hose" data-autofocus {...form.getInputProps('title')} />
      <TargetPicker label="For" {...form.getInputProps('target')} />
      <Choice label="Priority" topic="Priority" options={options(PRIORITY)} value={form.values.priority as keyof typeof PRIORITY} onChange={(v) => v && form.setFieldValue('priority', v)} error={form.errors.priority} />
      <Choice label="Severity" topic="Severity" options={options(SEVERITY)} value={form.values.severity as keyof typeof SEVERITY | null} onChange={(v) => form.setFieldValue('severity', v)} clearable error={form.errors.severity} />
      <More open={more || !!form.errors.dueDate || !!form.errors.description} onToggle={() => setMore(!more)}>
        <TextInput type="date" label="Due date" {...form.getInputProps('dueDate')} />
        <Textarea label="Description" autosize minRows={2} {...form.getInputProps('description')} />
      </More>
    </SaveForm>
  )
}

/** Completes a task exactly as the full app does. */
function Complete({ id, onDone }: { id: string; onDone(): void }) {
  const query = useOperation('getTaskItem', { taskId: id })
  const schedule = useRecord('shipkeeperDefinitions', query.data?.task.definitionId)
  const ready = isShown(query) && (query.data!.task.definitionId === null || schedule.data !== undefined)
  // Once the form is there it stays, whatever becomes of the task, or what was typed would go with it. The server refuses what is no longer possible.
  const held = useRef<TaskItem | undefined>(undefined)
  if (isShown(query) && (held.current || (ready && !schedule.data?.schedule.conflict))) held.current = query.data
  if (held.current) return <CompleteDialog opened short onClose={onDone} item={held.current} />
  if (!ready) {
    return <FormDialog opened onClose={onDone} title="Complete task"><PendingState queries={[query, schedule]} what="this task" /></FormDialog>
  }
  return (
    <FormDialog opened onClose={onDone} title="Complete task">
      <Alert color="yellow" title="A past service needs review">
        It changes when this task is due. Decide what happens to it first, in ShipKeeper.
        <FullPage address={link('reviewConflict', { id: schedule.data!.id })}>Review</FullPage>
      </Alert>
    </FormDialog>
  )
}

function AboutIncident({ id, children }: { id: string; children(incident: Incident, vessel: Vessel): ReactNode }) {
  const query = useRecord('shipkeeperIncidents', id)
  const vessel = useVessel()
  // Kept if someone deletes it meanwhile, so that what was typed can still be copied. Saving then says why it fails.
  const held = useRef<Incident | undefined>(undefined)
  if (query.data) held.current = query.data
  if (!held.current) return <PendingState queries={[query]} what="this incident" />
  return vessel ? children(held.current, vessel) : <LoadingState rows={4} />
}
function Heading({ incident }: { incident: Incident }) {
  const involved = useInvolved(incident.targets)
  return (
    <div>
      <Text fw={600}>{incident.title}</Text>
      <Text c="dimmed">{involved?.map((t) => t.name).join(', ')}</Text>
    </div>
  )
}

function AddNote({ incident, vessel, onDone }: { incident: Incident; vessel: Vessel; onDone(): void }) {
  const [id] = useState(uuid)
  const [initial] = useState(() => ({ content: '', title: noteTitle(serverNow(), vessel) }))
  // The day it was written, as the title says, also if it is saved the next morning.
  const [day] = useState(vessel.today)
  const draft = useDraft<{ content: string; title: string }>({
    values: initial, revision: 0,
    validate: (v) => ({ ...(v.content.trim() ? {} : { content: 'Write something first' }), ...(v.title.trim() ? {} : { title: 'Give it a title' }) })
  })
  const { form } = draft
  const save = useSave()
  const close = useDialogClose()
  async function submit(v: { content: string; title: string }) {
    if (!(await save.operation('addIncidentNote', { incidentId: incident.id, id, title: v.title.trim(), notedOn: day, content: typedText(v.content) }, { late: () => toast.success('Your note was added.') }))) return
    draft.done()
    toast.success('Note added.')
    onDone()
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action="Add note">
      <Heading incident={incident} />
      <Textarea label="Note" placeholder="What you found, measured or tried" autosize minRows={4} data-autofocus {...form.getInputProps('content')} />
      <TextInput label="Title" {...form.getInputProps('title')} />
    </SaveForm>
  )
}

type Closing = { status: 'watching' | 'closed'; causeCertainty: Incident['causeCertainty']; cause: string; note: string }
/** Closes an incident or keeps an eye on it, with what is known of the cause by then and an optional last note. */
function CloseIncident({ incident: i, vessel, onDone }: { incident: Incident; vessel: Vessel; onDone(): void }) {
  const [noteId] = useState(uuid)
  const [sent, setSent] = useState(false)
  /** The note went first and is there now, whatever comes of the rest. It can also turn up after a try whose answer was lost. */
  const noted = sent || i.notes.some((n) => n.id === noteId)
  const [initial] = useState<Closing>(() => ({ status: 'closed', causeCertainty: i.causeCertainty, cause: i.cause ?? '', note: '' }))
  const involved = useInvolved(i.targets)
  const draft = useDraft<Closing>({
    values: initial, revision: i.revision,
    // Someone else's change to any of this has to be seen first, because closing would replace it.
    subject: { Status: INCIDENT_STATUS[i.status], Cause: causeText(i), Incident: i.title, Involved: involved?.map((t) => t.name).join(', ') ?? '' },
    validate: (v) => (v.causeCertainty !== 'unknown' && !v.cause.trim() ? { cause: 'Say what the cause is, or choose Unknown' } : {})
  })
  const { form } = draft
  const { status, causeCertainty, cause } = form.values
  const save = useSave()
  const close = useDialogClose()
  const { data: pending = [] } = useRecords('shipkeeperTasks', { state: 'pending' })
  const { data: returned = [] } = useRecords('shipkeeperTasks', { state: 'returned' })
  const open = [...pending, ...returned].filter((t) => i.taskIds.includes(t.id)).length
  async function submit(v: Closing) {
    let { revision } = draft
    if (v.note.trim() && !noted) {
      const title = v.status === 'closed' ? 'Closed' : 'Fixed, still watching'
      if (!(await save.operation('addIncidentNote', { incidentId: i.id, id: noteId, title, notedOn: vessel.today, content: typedText(v.note) }, { late: () => toast.attention('The incident is not closed', 'Your note was added to it, but you left before the rest was saved.') }))) return
      setSent(true)
      // The note made one new revision. Any other is somebody else's, and the server then refuses.
      revision++
    }
    const values = { status: v.status, causeCertainty: v.causeCertainty, cause: v.causeCertainty === 'unknown' ? null : v.cause.trim() }
    if (!(await save.record('shipkeeperIncidents', i.id, { revision, ...values } as never))) return
    draft.done()
    toast.success(v.status === 'closed' ? 'Incident closed.' : 'Incident is being watched.')
    onDone()
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action={status === 'closed' ? 'Close incident' : 'Keep watching'}>
      <Heading incident={i} />
      <Choice label="Is it over?" options={[['watching', 'Fixed, still watching'], ['closed', 'Yes, close it']]} value={status} onChange={(v) => v && form.setFieldValue('status', v)} />
      <div>
        <Choice label="Cause" options={options(CERTAINTY)} value={causeCertainty} onChange={(v) => v && form.setFieldValue('causeCertainty', v)} />
        {causeCertainty !== 'unknown' && <Textarea mt="xs" aria-label="Cause" autosize minRows={1} maxLength={4000} {...form.getInputProps('cause')} />}
      </div>
      {causeCertainty === 'unknown' && i.cause && cause.trim() && (
        <Alert color="yellow" role="status">Saving this takes away the cause: “{cause.trim()}”. It has no earlier versions, so put it in the note first if it matters.</Alert>
      )}
      {noted ? (
        <Input.Wrapper label="Note" labelElement="div"><Text>Your note was added.</Text></Input.Wrapper>
      ) : (
        <Textarea label={status === 'closed' ? 'What fixed it' : 'What was done'} placeholder="Optional. Saved as a note." autosize minRows={2} {...form.getInputProps('note')} />
      )}
      {status === 'closed' && open > 0 && (
        <Alert color="yellow" role="status">{open === 1 ? 'One task of it is' : `${open} tasks of it are`} still open. Closing the incident leaves {open === 1 ? 'it' : 'them'} on the task list.</Alert>
      )}
    </SaveForm>
  )
}

function More({ open, onToggle, children }: { open: boolean; onToggle(): void; children: ReactNode }) {
  return (
    <div>
      <MoreButton open={open} onClick={onToggle} />
      <Collapse expanded={open} keepMounted keepMountedMode="display-none"><Stack pt="xs">{children}</Stack></Collapse>
    </div>
  )
}
