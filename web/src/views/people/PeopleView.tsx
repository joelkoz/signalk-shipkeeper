import { Anchor, Button, SegmentedControl, Stack, Text, TextInput } from '@mantine/core'
import { IconEdit, IconPlus, IconTrash } from '@tabler/icons-react'
import { useRef, useState } from 'react'
import { useOperation, useRecord, useRecords } from '../../api/queries'
import type { Party } from '../../api/types'
import { here, link, navigate, useRoute } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { FormDialog } from '../../components/FormDialog'
import { LateInput } from '../../components/LateInput'
import { ListBody } from '../../components/ListBody'
import { ListDetail, openAdded, useFirstOpen } from '../../components/ListDetail'
import { ListTotal, Tools } from '../../components/ListTools'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { EmptyState, ErrorState, QueryProblem, QueryState, isShown } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { useEditInPlace } from '../../components/useEditInPlace'
import { WorkRow } from '../../components/WorkRow'
import { capitalized } from '../../lib/files'
import { finds } from '../../lib/search'
import { uuid } from '../../lib/uuid'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { ServiceRow } from '../equipment/ServiceRow'
import { LoadProblem, useLoadProblem } from '../records/LoadProblem'
import { Stale } from '../records/Stale'
import { useDiscard } from '../records/useDiscard'
import classes from './People.module.css'

const USERS = ['shipkeeperTasks', 'shipkeeperDefinitions', 'shipkeeperDocuments'] as const
const KIND = { person: 'Person', organization: 'Organization' } as const
const SHOWN = 10

/** The people and companies that tasks are assigned to or done by (D41) and that documents are from (D98), beside one of them. */
export default function PeopleView() {
  const route = useRoute('people', 'person')
  const search = route.search.search ?? ''
  const selected = route.name === 'person' ? route.params.id : null
  const uses = useUses()
  // Held here, so that a change of width, which can take the list away, leaves it open.
  const [adding, setAdding] = useState(false)
  return (
    <>
      <ListDetail label="People list" tab="people" routes={['people', 'person']} selected={selected} list={<PeopleList search={search} selected={selected} uses={uses} onAdd={() => setAdding(true)} />}>
        {selected !== null && <PersonDetail id={selected} search={search || undefined} uses={uses} />}
      </ListDetail>
      <FormDialog opened={adding} onClose={() => setAdding(false)} title="Add a person or organization">
        {adding && (
          <PartyForm
            party={null} onCancel={() => setAdding(false)}
            onSaved={(id) => {
              setAdding(false)
              openAdded(link('person', { id, search: search || undefined }))
            }}
          />
        )}
      </FormDialog>
    </>
  )
}

function PeopleList({ search, selected, uses, onAdd }: { search: string; selected: string | null; uses: Map<string, Use> | undefined; onAdd(): void }) {
  const parties = useRecords('shipkeeperParties')
  const { canWrite } = useSession()
  const shown = (parties.data ?? [])
    .filter((p) => finds(search, p.displayName))
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || (a.id < b.id ? -1 : 1))
  const href = (id: string) => link('person', { id, search: search || undefined })
  useFirstOpen(parties.data && shown.map((p) => p.id), href)
  const setSearch = (text: string) => navigate(here({ search: text.trim() || undefined }), { replace: true })
  return (
    <>
      <PageHeader title="People" actions={canWrite && <Button onClick={onAdd} leftSection={<IconPlus size={18} aria-hidden />}>Add</Button>} />
      <Panel flush fill>
        <LoadProblem types={USERS} what="the tasks and documents of these people" />
        <QueryState query={parties} what="people">
          {(all) => {
            if (!all.length) return <EmptyState title="Nobody here yet">Add your yard, mechanic or crew. You can also add a name while recording a service.</EmptyState>
            return (
              <>
                <Tools>
                  <LateInput type="search" aria-label="Search people" value={search} onCommit={setSearch} />
                </Tools>
                <ListTotal>{shown.length} {shown.length === 1 ? 'name' : 'names'}</ListTotal>
                <ListBody listed={search}>
                  {shown.length === 0 && <EmptyState title="No match" />}
                  <ul className={rows.list} aria-label="People">
                    {shown.map((p) => (
                      <li key={p.id}>
                        <a className={rows.row} href={href(p.id)} data-selected={p.id === selected || undefined} aria-current={p.id === selected ? 'true' : undefined}>
                          <span className={rows.title}>{p.displayName}</span>
                          <span className={rows.target}>{[KIND[p.kind], uses && summary(uses.get(p.id))].filter(Boolean).join(' · ')}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </ListBody>
              </>
            )
          }}
        </QueryState>
      </Panel>
    </>
  )
}
/** The little that fits in a row. */
const summary = (u: Use | undefined) =>
  !used(u) ? 'No tasks or documents' : [u!.performed && n(u!.performed, 'service', 'services'), u!.assignedOpen && n(u!.assignedOpen, 'open task', 'open tasks'), u!.documents && n(u!.documents, 'document', 'documents')].filter(Boolean).join(' · ')

function PersonDetail({ id, search, uses }: { id: string; search?: string; uses: Map<string, Use> | undefined }) {
  const party = useRecord('shipkeeperParties', id)
  const back = { label: 'People', href: link('people', { search }) }
  const edit = useEditInPlace()
  // While it is being edited, a removal elsewhere leaves the entries to be copied. Saving then says why it fails.
  const held = useRef<Party | undefined>(undefined)
  if (party.data) held.current = party.data
  if (edit.editing && held.current && !isShown(party)) return <Found party={held.current} back={back} uses={undefined} loaded={false} edit={edit} />
  return (
    <>
      <QueryState query={party} what="this person" header={<PageHeader title="Person" back={back} />}>
        {(p) => <Found party={p} back={back} uses={uses?.get(id)} loaded={uses !== undefined} edit={edit} />}
      </QueryState>
    </>
  )
}

function Found({ party, back, uses, loaded, edit }: { party: Party; back: { label: string; href: string }; uses: Use | undefined; loaded: boolean; edit: ReturnType<typeof useEditInPlace> }) {
  const { canWrite } = useSession()
  const { id } = party
  const work = useOperation('listOutstandingTasks', { assigneeId: id, view: 'flat', sort: 'due', pageSize: SHOWN })
  const history = useOperation('listServiceHistory', { performerId: id, pageSize: SHOWN })
  if (edit.editing) {
    return (
      <div className={classes.form} ref={edit.form}>
        <PageHeader title={`Edit ${party.displayName}`} name={party.displayName} />
        <Panel>
          <PartyForm party={party} onCancel={edit.stop} onSaved={edit.stop} />
        </Panel>
      </div>
    )
  }
  return (
    <>
      <PageHeader
        title={party.displayName} subtitle={KIND[party.kind]} back={back}
        actions={canWrite && <Button variant="default" ref={edit.button} onClick={edit.start} leftSection={<IconEdit size={18} aria-hidden />}>Edit</Button>}
      />
      <Stack>
        <Panel title="Assigned tasks" count={work.data?.total} href={work.data?.total ? link('work', { assignee: id }) : undefined} flush fold="person/tasks" problem={<QueryProblem query={work} what="assigned tasks" />}>
          <QueryState query={work} what="assigned tasks">
            {(page) => (
              <>
                {page.total === 0 && <p className={classes.none}>No open tasks.</p>}
                <ul className={rows.list} aria-label="Assigned tasks">
                  {page.items.map((item) => <li key={item.task.id}><WorkRow item={item} href={link('task', { id: item.task.id })} /></li>)}
                </ul>
                {page.total > SHOWN && <a className={classes.more} href={link('work', { assignee: id })}>See all {page.total}</a>}
              </>
            )}
          </QueryState>
        </Panel>
        <Panel title="Services done" count={history.data?.total} href={history.data?.total ? link('history', { performer: id }) : undefined} flush fold="person/services" problem={<QueryProblem query={history} what="the services they did" />}>
          <QueryState query={history} what="the services they did">
            {(page) => (
              <>
                {page.total === 0 && <p className={classes.none}>No services recorded.</p>}
                <ul className={rows.list} aria-label="Services done">
                  {page.items.map(({ task, targetName }) => <li key={task.id}><ServiceRow task={task} targetName={targetName} /></li>)}
                </ul>
                {page.total > SHOWN && <a className={classes.more} href={link('history', { performer: id })}>See all {page.total}</a>}
              </>
            )}
          </QueryState>
        </Panel>
        <Documents id={id} />
        {loaded && <Other id={id} uses={uses} />}
        {canWrite && <Remove party={party} uses={loaded ? uses : undefined} />}
      </Stack>
    </>
  )
}

/** Only those that name this person. One linked to their work can be from someone else (D98). */
function Documents({ id }: { id: string }) {
  const documents = useRecords('shipkeeperDocuments')
  const all = documents.data?.filter((d) => d.partyId === id).sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1))
  const href = link('documents', { person: id })
  return (
    <Panel title="Documents" count={all?.length} href={all?.length ? href : undefined} flush fold="person/documents" problem={<QueryProblem query={documents} what="their documents" />}>
      <QueryState query={documents} what="their documents">
        {() => (
          <>
            {all!.length === 0 && <p className={classes.none}>No documents name them. Say who a document is from when you add or edit it.</p>}
            <ul className={rows.list} aria-label="Documents">
              {all!.slice(0, SHOWN).map((d) => (
                <li key={d.id}>
                  <a href={link('document', { id: d.id })} className={rows.row}>
                    <span className={rows.title}>{d.title}</span>
                    <span className={rows.target}>{capitalized(d.type)}</span>
                  </a>
                </li>
              ))}
            </ul>
            {all!.length > SHOWN && <a className={classes.more} href={href}>See all {all!.length}</a>}
          </>
        )}
      </QueryState>
    </Panel>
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
  documents: number
}
/** What refers to each person. Undefined until loaded, so nobody looks unused by mistake. */
function useUses(): Map<string, Use> | undefined {
  const { data: tasks } = useRecords('shipkeeperTasks')
  const { data: schedules } = useRecords('shipkeeperDefinitions')
  const { data: documents } = useRecords('shipkeeperDocuments')
  const { data: parties } = useRecords('shipkeeperParties')
  if (!tasks || !schedules || !documents || !parties) return undefined
  const count = <T,>(items: T[], test: (item: T) => boolean) => items.filter(test).length
  return new Map(parties.map(({ id }) => [id, {
    performed: count(tasks, (t) => t.completion?.performerId === id),
    assignedOpen: count(tasks, (t) => t.assigneeId === id && t.state === 'pending'),
    planned: count(tasks, (t) => t.assigneeId === id && t.state === 'returned'),
    assignedDone: count(tasks, (t) => t.assigneeId === id && t.state === 'completed'),
    assignedCanceled: count(tasks, (t) => t.assigneeId === id && t.state === 'canceled'),
    review: count(schedules, (s) => JSON.stringify(s.schedule.conflict ?? null).includes(id)),
    documents: count(documents, (d) => d.partyId === id)
  }]))
}
const used = (u: Use | undefined) => (u ? u.performed + u.assignedOpen + u.planned + u.assignedDone + u.assignedCanceled + u.review + u.documents : 0)
const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** What else names this person. */
function Other({ id, uses: u }: { id: string; uses: Use | undefined }) {
  if (!u || u.planned + u.assignedDone + u.assignedCanceled + u.review === 0) return null
  return (
    <Panel title="Also">
      <div className={classes.uses}>
        {u.planned > 0 && <Text c="dimmed">{n(u.planned, 'planned task', 'planned tasks')}</Text>}
        {u.assignedDone > 0 && <Anchor href={link('history', { assignee: id })} inherit>Was assigned {n(u.assignedDone, 'completed service', 'completed services')}</Anchor>}
        {u.assignedCanceled > 0 && <Anchor href={link('work', { state: 'canceled', assignee: id })} inherit>{n(u.assignedCanceled, 'canceled task', 'canceled tasks')}</Anchor>}
        {u.review > 0 && <Text c="dimmed">{n(u.review, 'service', 'services')} waiting for review</Text>}
      </div>
    </Panel>
  )
}

interface Values extends Record<string, unknown> {
  displayName: string
  kind: Party['kind']
}
function PartyForm({ party, onCancel, onSaved }: { party: Party | null; onCancel(): void; onSaved(id: string): void }) {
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
  const cancel = useDiscard(draft, onCancel)
  const name = form.values.displayName.trim().toLocaleLowerCase()
  const twin = name ? parties?.find((p) => p.id !== id && p.displayName.trim().toLocaleLowerCase() === name) : undefined
  async function submit(v: Values) {
    if (!(await save.record('shipkeeperParties', id, { revision: draft.revision, displayName: v.displayName.trim(), kind: v.kind }))) return
    draft.done()
    toast.success(party ? 'Changes saved.' : `${v.displayName.trim()} added.`)
    onSaved(id)
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => void cancel()} action={party ? 'Save' : 'Add'}>
      <TextInput label="Name" data-autofocus {...form.getInputProps('displayName')} description={twin ? `${twin.displayName} is already listed.` : undefined} />
      <SegmentedControl
        fullWidth aria-label="Kind" value={form.values.kind} onChange={(kind) => form.setFieldValue('kind', kind as Party['kind'])}
        data={[{ value: 'organization', label: KIND.organization }, { value: 'person', label: KIND.person }]}
      />
    </SaveForm>
  )
}

function Remove({ party, uses }: { party: Party; uses: Use | undefined }) {
  const offline = useOffline()
  const confirm = useConfirm()
  const save = useSave()
  const problem = useLoadProblem(USERS)
  if (problem) return <ErrorState {...problem} what="what refers to this name" />
  if (!uses) return null
  const reasons = [
    uses.performed && n(uses.performed, 'service they did', 'services they did'),
    uses.assignedOpen + uses.planned + uses.assignedDone + uses.assignedCanceled && n(uses.assignedOpen + uses.planned + uses.assignedDone + uses.assignedCanceled, 'task assigned to them', 'tasks assigned to them'),
    uses.review && n(uses.review, 'service waiting for review', 'services waiting for review'),
    uses.documents && n(uses.documents, 'document', 'documents')
  ].filter((r): r is string => typeof r === 'string')
  async function remove() {
    const agreed = await confirm({ title: `Remove ${party.displayName}?`, body: 'Nothing refers to this name. This cannot be undone.', action: 'Remove', danger: true })
    if (!agreed || !(await save.operation('removeRecord', { type: 'parties', id: party.id, expectedRevision: party.revision }))) return
    toast.success(`${party.displayName} removed.`)
    navigate(link('people'), { replace: true })
  }
  return (
    <Panel title="Remove">
      <SaveNotice save={save} />
      <Stale save={save}>The details above are up to date now. Check them before you try again.</Stale>
      {reasons.length ? (
        <Text c="dimmed">Cannot be removed, because your records name them: {new Intl.ListFormat(undefined).format(reasons)}.</Text>
      ) : (
        <Button variant="default" onClick={() => void remove()} loading={save.busy} disabled={offline} leftSection={<IconTrash size={18} aria-hidden />}>Remove</Button>
      )}
    </Panel>
  )
}
