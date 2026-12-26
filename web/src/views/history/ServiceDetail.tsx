import { Alert, Anchor, Button, Stack } from '@mantine/core'
import { IconArrowBackUp, IconEdit, IconPlus, IconTrash } from '@tabler/icons-react'
import { type ReactNode, useRef, useState } from 'react'
import { ApiError } from '../../api/errors'
import { useRecord, useRecords } from '../../api/queries'
import type { Completion, Schedule, Task } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { DateText } from '../../components/DateField'
import { Facts } from '../../components/Facts'
import { Tag } from '../../components/labels'
import { targetHref, targetValue, usePartyName, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { EmptyState, QueryState } from '../../components/states'
import { useMeters } from '../../components/useMeters'
import { formatDate, formatInstant } from '../../lib/dates'
import { CATEGORY, UNASSIGNED, UNCLASSIFIED, progressText } from '../../lib/words'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { LoadProblem, NAMES } from '../records/LoadProblem'
import { TaskDocuments } from '../documents/TaskDocuments'
import { CorrectForm } from './CorrectForm'
import { DeleteDialog, UndoDialog } from './DecisionDialogs'
import type { HistorySearch } from './criteria'
import classes from './History.module.css'
import { SecondReading, ServiceReading, costText } from './ServiceText'
import { IncidentsPanel } from '../incidents/IncidentsPanel'

const RELATED = [...NAMES, 'shipkeeperTasks', 'shipkeeperDefinitions'] as const
type Service = Task & { completion: Completion }

export function ServiceDetail({ id, search }: { id: string; search: HistorySearch }) {
  const query = useRecord('shipkeeperTasks', id)
  const back = { label: 'History', href: link('history', search) }
  const [leaving, setLeaving] = useState(false)
  const [correcting, setCorrecting] = useState(false)
  // Someone else can take the service away while it is being corrected. What was typed stays to be copied.
  const deleted = query.error instanceof ApiError && query.error.code === 'notFound'
  const gone = deleted ? 'deleted' : query.data && !query.data.completion ? 'undone' : null
  const held = useRef<Service>(undefined)
  if (!gone && query.data) held.current = query.data as Service
  // Undoing or deleting takes this record out of the history just before the page changes.
  if (leaving) return null
  if (held.current && (!gone || correcting)) {
    return <Found task={held.current} gone={gone} back={back} search={search} correcting={correcting} onCorrecting={setCorrecting} onLeave={setLeaving} />
  }
  return (
    <>
      <PageHeader title="Service" back={back} />
      <Panel flush>
        <QueryState query={query} what="this service">
          {(task) => (
            <EmptyState title="This task is not completed" action={<Button component="a" href={link('task', { id: task.id })}>Open the task</Button>}>
              {task.title} is not in the history.
            </EmptyState>
          )}
        </QueryState>
      </Panel>
    </>
  )
}

const GONE = {
  deleted: ['This service was deleted', 'Someone deleted it while you were correcting it, so nothing more can be saved here. Copy anything you need before you close this.'],
  undone: ['This completion was undone', 'Someone returned it to the outstanding tasks while you were correcting it, so nothing more can be saved here. Copy anything you need, then complete the task instead.']
} as const

function Found({ task, gone, back, search, correcting, onCorrecting, onLeave }: {
  task: Service
  gone: keyof typeof GONE | null
  back: { label: string; href: string }
  search: HistorySearch
  correcting: boolean
  onCorrecting(correcting: boolean): void
  onLeave(leaving: boolean): void
}) {
  const { canWrite } = useSession()
  const targets = useTargets()
  const schedule = useRecord('shipkeeperDefinitions', task.definitionId)
  const href = targetHref(task.target)
  const target = targets?.find((t) => t.value === targetValue(task.target))
  const name = target?.name ?? '…'
  return (
    <>
      <PageHeader title={task.title} subtitle={<>{target?.retired && <><Tag>Retired</Tag> </>}{href ? <Anchor href={href} inherit>{name}</Anchor> : name}</>} back={back} />
      <Stack>
        <LoadProblem types={RELATED} what="related records" />
        {gone && <Alert color="yellow" title={GONE[gone][0]} role="alert">{GONE[gone][1]}</Alert>}
        {schedule.data?.schedule.conflict && (
          <Alert color="yellow" title="The outstanding task needs your decision">
            <Stack gap="sm" align="flex-start">
              A past service changes when {schedule.data.procedure.title} is next due. Choose what happens to the task already on the task list.
              <Button variant="default" component="a" href={link('reviewConflict', { id: schedule.data.id })}>Review</Button>
            </Stack>
          </Alert>
        )}
        <Panel title={correcting ? 'Correct details' : 'Service'}>
          {correcting ? <CorrectForm task={task} targetName={name} gone={gone !== null} onDone={() => onCorrecting(false)} /> : <Done task={task} />}
        </Panel>
        {!correcting && (
          <>
            <IncidentsPanel query={{ taskId: task.id }} hideEmpty fold="service/incidents" />
            <TaskDocuments key={task.id} task={task} canEdit={canWrite && !gone} fold="service/documents" />
            <Panel title="About the task">
              <About task={task} schedule={schedule.data} />
            </Panel>
            {canWrite && <Actions task={task} targetName={name} schedule={schedule.data} search={search} onCorrect={() => onCorrecting(true)} onLeave={onLeave} />}
          </>
        )}
      </Stack>
    </>
  )
}

function Done({ task: { completion: done } }: { task: Service }) {
  const vessel = useVessel()
  const performer = usePartyName(done.performerId)
  const info = useMeters()?.get(done.reading?.meterId ?? '')
  return (
    <Stack gap="sm">
      <Facts
        items={[
          ['Service date', <DateText key="d" date={done.serviceDate} quality={done.dateQuality} />],
          ['Meter reading', done.reading && <ServiceReading reading={done.reading} />],
          ['Meter', done.reading && info?.meter.displayName],
          ['Also read', done.secondReading && <SecondReading reading={done.secondReading} />],
          ['Done by', done.performerId ? (performer ?? '…') : 'Not recorded'],
          ['Cost', costText(done) ?? 'Not recorded'],
          ['Scheduled date it was for', done.fixedDate && formatDate(done.fixedDate)],
          ['Missed dates', done.missedCount ? `${done.missedCount} scheduled ${done.missedCount === 1 ? 'date' : 'dates'} passed first` : null],
          ['Entered', vessel && `${formatInstant(done.recordedAt, vessel.timeZone)}${done.recorderId ? ` by ${done.recorderId}` : ''}`]
        ]}
      />
      <Long label="Service notes" text={done.notes} />
    </Stack>
  )
}

function Long({ label, text }: { label: string; text: string | null }) {
  if (!text) return null
  return (
    <dl className={classes.long}>
      <dt>{label}</dt>
      <dd>{text}</dd>
    </dl>
  )
}

function About({ task, schedule }: { task: Service; schedule?: Schedule }) {
  const assignee = usePartyName(task.assigneeId)
  const parent = useRecord('shipkeeperTasks', task.parentTaskId)
  const earlier = useRecord('shipkeeperTasks', task.followUpOfTaskId)
  const { canWrite } = useSession()
  const later = useFollowUps(task.id)
  const open = (t: Task) => <Anchor key={t.id} display="block" href={t.completion ? link('service', { id: t.id }) : link('task', { id: t.id })} inherit>{t.title}</Anchor>
  return (
    <Stack gap="sm">
      <Facts
        items={[
          ['Assigned to', task.assigneeId ? (assignee ?? '…') : UNASSIGNED],
          ['Category', task.category ? CATEGORY[task.category] : UNCLASSIFIED],
          ['Schedule', schedule ? <Anchor href={link('schedule', { id: schedule.id })} inherit>{schedule.procedure.title}</Anchor> : task.definitionId ? null : 'One-off task'],
          ['Steps', task.childCount > 0 && <Anchor href={link('task', { id: task.id })} inherit>{progressText(task)}</Anchor>],
          ['Part of', parent.data && open(parent.data)],
          ['Follow-up to', earlier.data && open(earlier.data)],
          ['Followed up by', later?.length ? later.map(open) : null]
        ]}
      />
      <Long label="Description" text={task.description} />
      <Long label="Notes" text={task.notes} />
      {canWrite && <Anchor href={link('editTask', { id: task.id })} py={10}>Edit the {task.definitionId ? 'category, assignee or notes' : 'title, category or assignee'}</Anchor>}
    </Stack>
  )
}
function useFollowUps(id: string): Task[] | undefined {
  const { data } = useRecords('shipkeeperTasks')
  return data?.filter((t) => t.followUpOfTaskId === id)
}

/**
 * Every way to change this record. What does not apply says why, and the server
 * decides again when one is used.
 */
function Actions({ task, targetName, schedule, search, onCorrect, onLeave }: {
  task: Service
  targetName: string
  schedule?: Schedule
  search: HistorySearch
  onCorrect(): void
  onLeave(leaving: boolean): void
}) {
  const offline = useOffline()
  const [asking, setAsking] = useState<'undo' | 'delete' | null>(null)
  const { data: tasks } = useRecords('shipkeeperTasks')
  const { data: documents } = useRecords('shipkeeperDocuments')
  const followUps = tasks?.filter((t) => t.followUpOfTaskId === task.id) ?? []
  const steps = tasks?.filter((t) => t.parentTaskId === task.id) ?? []
  const parent = tasks?.find((t) => t.id === task.parentTaskId)

  const noUndo = task.backfilled
    ? 'This was entered as a past service, so there is no task to go back to. Delete the entry instead.'
    : followUps.length
      ? 'A follow-up refers to this task, so it did take place.'
      : parent && (parent.state === 'completed' || parent.state === 'canceled')
        ? `The job it belongs to, ${parent.title}, is closed. Reopen that first.`
        : schedule?.status === 'retired'
          ? 'Its schedule is retired, so the task cannot come back.'
          : null
  const noDelete = !task.backfilled
    ? 'This began as a task, so it cannot be deleted. Undo the completion instead.'
    : followUps.length + steps.length
      ? 'Other tasks refer to this entry.'
      : null

  const successor = task.definitionId ? tasks?.find((t) => t.definitionId === task.definitionId && (t.state === 'pending' || t.state === 'returned')) : undefined
  const decision = {
    task, targetName, onLeave, onClose: () => setAsking(null),
    documentTitles: documents && task.documentIds.map((id) => documents.find((d) => d.id === id)?.title ?? id)
  }
  return (
    <Panel title="Change this record" flush>
      <Action title="Correct details" text={`Fix ${task.definitionId ? '' : 'what it was for, '}the date, reading, performer, cost, notes or documents. It stays one service.`}>
        <Button variant="default" onClick={onCorrect} leftSection={<IconEdit size={18} aria-hidden />}>Correct details</Button>
      </Action>
      <Action title="Create a follow-up" text="The task was done, but the problem remains or came back. This adds a new task and keeps this record.">
        <Button variant="default" component="a" href={link('newTask', { followUp: task.id })} leftSection={<IconPlus size={18} aria-hidden />}>Create follow-up</Button>
      </Action>
      <Action title="Undo completion" text={noUndo ?? 'The task was not done and was marked complete by mistake. The task becomes outstanding again.'}>
        {noUndo === null && (
          <Button variant="default" onClick={() => setAsking('undo')} disabled={offline || !tasks} leftSection={<IconArrowBackUp size={18} aria-hidden />}>
            Undo completion
          </Button>
        )}
      </Action>
      <Action title="Delete entry" text={noDelete ?? 'This past service was entered twice or by mistake.'}>
        {noDelete === null && (
          <Button variant="default" onClick={() => setAsking('delete')} disabled={offline || !tasks} leftSection={<IconTrash size={18} aria-hidden />}>
            Delete entry
          </Button>
        )}
      </Action>
      {asking === 'undo' && <UndoDialog {...decision} successor={successor} />}
      {asking === 'delete' && <DeleteDialog {...decision} back={link('history', search)} />}
    </Panel>
  )
}
function Action({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className={classes.action}>
      <div>
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
      {children}
    </div>
  )
}
