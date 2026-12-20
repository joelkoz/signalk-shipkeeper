import { Anchor, Button, SegmentedControl, Stack, Text, TextInput } from '@mantine/core'
import { IconEdit, IconPlus, IconTrash } from '@tabler/icons-react'
import { useState } from 'react'
import { useRecords } from '../../api/queries'
import type { Party } from '../../api/types'
import { link } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { EmptyState, ErrorState, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { uuid } from '../../lib/uuid'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { FormDialog, useDialogClose } from '../../components/FormDialog'
import { LoadProblem, useLoadProblem } from '../records/LoadProblem'
import { Stale } from '../records/Stale'
import classes from './People.module.css'

const USERS = ['shipkeeperTasks', 'shipkeeperDefinitions'] as const
const KIND = { person: 'Person', organization: 'Organization' } as const

/** The people and companies that work is assigned to or done by (D41). */
export default function PeopleView() {
  const parties = useRecords('shipkeeperParties')
  const { canWrite } = useSession()
  const [editing, setEditing] = useState<Party | 'new' | null>(null)
  const [search, setSearch] = useState('')
  const uses = useUses()
  const wanted = search.trim().toLocaleLowerCase()
  return (
    <div className={classes.page}>
      <PageHeader
        title="People"
        subtitle="Who does the work, and who is responsible for it"
        actions={canWrite && <Button onClick={() => setEditing('new')} leftSection={<IconPlus size={18} aria-hidden />}>Add</Button>}
      />
      <Panel flush>
        <LoadProblem types={USERS} what="the work of these people" />
        <QueryState query={parties} what="people">
          {(all) => {
            const shown = all.filter((p) => p.displayName.toLocaleLowerCase().includes(wanted)).sort((a, b) => a.displayName.localeCompare(b.displayName))
            if (!all.length) return <EmptyState title="Nobody here yet">Add your yard, mechanic or crew. You can also add a name while recording a service.</EmptyState>
            return (
              <>
                {all.length > 8 && (
                  <div className={classes.tools}>
                    <TextInput type="search" aria-label="Search people" placeholder="Search" value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
                  </div>
                )}
                {shown.length === 0 && <EmptyState title="No match" />}
                <ul className={rows.list}>
                  {shown.map((p) => (
                    <li key={p.id} className={classes.entry}>
                      <div className={classes.name}>
                        <span className={rows.title}>{p.displayName}</span>
                        <Text c="dimmed">{KIND[p.kind]}</Text>
                      </div>
                      <Uses id={p.id} uses={uses?.get(p.id)} loaded={uses !== undefined} />
                      {canWrite && (
                        <Button variant="default" onClick={() => setEditing(p)} aria-label={`Edit ${p.displayName}`} leftSection={<IconEdit size={18} aria-hidden />}>Edit</Button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )
          }}
        </QueryState>
      </Panel>
      {editing && <PartyDialog party={editing === 'new' ? null : editing} uses={editing === 'new' ? undefined : uses?.get(editing.id)} onClose={() => setEditing(null)} />}
    </div>
  )
}

interface Use {
  performed: number
  assignedOpen: number
  /** Back in the forecast, so not on the work list. */
  planned: number
  assignedDone: number
  assignedCanceled: number
  review: number
}
/** What refers to each person. Undefined until loaded, so nobody looks unused by mistake. */
function useUses(): Map<string, Use> | undefined {
  const { data: tasks } = useRecords('shipkeeperTasks')
  const { data: schedules } = useRecords('shipkeeperDefinitions')
  const { data: parties } = useRecords('shipkeeperParties')
  if (!tasks || !schedules || !parties) return undefined
  const count = <T,>(items: T[], test: (item: T) => boolean) => items.filter(test).length
  return new Map(parties.map(({ id }) => [id, {
    performed: count(tasks, (t) => t.completion?.performerId === id),
    assignedOpen: count(tasks, (t) => t.assigneeId === id && t.state === 'pending'),
    planned: count(tasks, (t) => t.assigneeId === id && t.state === 'returned'),
    assignedDone: count(tasks, (t) => t.assigneeId === id && t.state === 'completed'),
    assignedCanceled: count(tasks, (t) => t.assigneeId === id && t.state === 'canceled'),
    review: count(schedules, (s) => JSON.stringify(s.schedule.conflict ?? null).includes(id))
  }]))
}
const used = (u: Use | undefined) => (u ? u.performed + u.assignedOpen + u.planned + u.assignedDone + u.assignedCanceled + u.review : 0)
const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

function Uses({ id, uses, loaded }: { id: string; uses: Use | undefined; loaded: boolean }) {
  if (!loaded) return <div className={classes.uses} />
  if (!used(uses)) return <div className={classes.uses}><Text c="dimmed">No work recorded</Text></div>
  const u = uses!
  return (
    <div className={classes.uses}>
      {u.performed > 0 && <Anchor href={link('history', { performer: id })} inherit>Did {n(u.performed, 'service', 'services')}</Anchor>}
      {u.assignedOpen > 0 && <Anchor href={link('work', { assignee: id })} inherit>Assigned {n(u.assignedOpen, 'open task', 'open tasks')}</Anchor>}
      {u.planned > 0 && <Text c="dimmed">{n(u.planned, 'planned task', 'planned tasks')}</Text>}
      {u.assignedDone > 0 && <Anchor href={link('history', { assignee: id })} inherit>Was assigned {n(u.assignedDone, 'completed service', 'completed services')}</Anchor>}
      {u.assignedCanceled > 0 && <Anchor href={link('work', { state: 'canceled', assignee: id })} inherit>{n(u.assignedCanceled, 'canceled task', 'canceled tasks')}</Anchor>}
      {u.review > 0 && <Text c="dimmed">{n(u.review, 'service', 'services')} waiting for review</Text>}
    </div>
  )
}

interface Values extends Record<string, unknown> {
  displayName: string
  kind: Party['kind']
}
function PartyDialog({ party, uses, onClose }: { party: Party | null; uses: Use | undefined; onClose(): void }) {
  return (
    <FormDialog opened onClose={onClose} title={party ? `Edit ${party.displayName}` : 'Add a person or organization'}>
      <Stack gap="lg">
        <PartyForm party={party} onClose={onClose} />
        {party && <Remove party={party} uses={uses} onClose={onClose} />}
      </Stack>
    </FormDialog>
  )
}

function PartyForm({ party, onClose }: { party: Party | null; onClose(): void }) {
  const [id] = useState(() => party?.id ?? uuid())
  const { data: parties } = useRecords('shipkeeperParties')
  const current = parties?.find((p) => p.id === id) ?? party
  const save = useSave()
  const draft = useDraft<Values>({
    values: { displayName: current && party ? current.displayName : '', kind: current && party ? current.kind : 'organization' },
    revision: party ? (current?.revision ?? party.revision) : 0,
    validate: (v) => (v.displayName.trim() ? {} : { displayName: 'Enter a name' })
  })
  const { form } = draft
  const close = useDialogClose()
  const name = form.values.displayName.trim().toLocaleLowerCase()
  const twin = name ? parties?.find((p) => p.id !== id && p.displayName.trim().toLocaleLowerCase() === name) : undefined
  async function submit(v: Values) {
    if (!(await save.record('shipkeeperParties', id, { revision: draft.revision, displayName: v.displayName.trim(), kind: v.kind }))) return
    draft.done()
    toast.success(party ? 'Changes saved.' : `${v.displayName.trim()} added.`)
    onClose()
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action={party ? 'Save' : 'Add'}>
      <TextInput label="Name" data-autofocus {...form.getInputProps('displayName')} description={twin ? `${twin.displayName} is already listed.` : undefined} />
      <SegmentedControl
        fullWidth aria-label="Kind" value={form.values.kind} onChange={(kind) => form.setFieldValue('kind', kind as Party['kind'])}
        data={[{ value: 'organization', label: KIND.organization }, { value: 'person', label: KIND.person }]}
      />
    </SaveForm>
  )
}

function Remove({ party, uses, onClose }: { party: Party; uses: Use | undefined; onClose(): void }) {
  const offline = useOffline()
  const confirm = useConfirm()
  const save = useSave()
  const problem = useLoadProblem(USERS)
  if (problem) return <ErrorState {...problem} what="what refers to this name" />
  if (!uses) return null
  const reasons = [
    uses.performed && n(uses.performed, 'service they did', 'services they did'),
    uses.assignedOpen + uses.planned + uses.assignedDone + uses.assignedCanceled && n(uses.assignedOpen + uses.planned + uses.assignedDone + uses.assignedCanceled, 'task assigned to them', 'tasks assigned to them'),
    uses.review && n(uses.review, 'service waiting for review', 'services waiting for review')
  ].filter((r): r is string => typeof r === 'string')
  async function remove() {
    const agreed = await confirm({ title: `Remove ${party.displayName}?`, body: 'Nothing refers to this name. This cannot be undone.', action: 'Remove', danger: true })
    if (!agreed || !(await save.operation('removeRecord', { type: 'parties', id: party.id, expectedRevision: party.revision }))) return
    toast.success(`${party.displayName} removed.`)
    onClose()
  }
  return (
    <div className={classes.remove}>
      <SaveNotice save={save} />
      <Stale save={save}>Close this and open it again to see the change first.</Stale>
      {reasons.length ? (
        <Text c="dimmed">Cannot be removed, because your records name them: {new Intl.ListFormat(undefined).format(reasons)}.</Text>
      ) : (
        <Button variant="default" onClick={() => void remove()} loading={save.busy} disabled={offline} leftSection={<IconTrash size={18} aria-hidden />}>Remove</Button>
      )}
    </div>
  )
}
