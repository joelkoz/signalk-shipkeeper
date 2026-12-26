import { Alert, Anchor, Button, Group, Menu, Stack, Text } from '@mantine/core'
import { IconCheck, IconDots, IconEdit, IconPlus } from '@tabler/icons-react'
import { Fragment, useState } from 'react'
import { useOperation, useRecord, useRecords } from '../../api/queries'
import type { Schedule, TaskItem } from '../../api/types'
import { back, link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { DateText } from '../../components/DateField'
import { DueText } from '../../components/DueText'
import { Facts } from '../../components/Facts'
import { Explain } from '../../components/Explained'
import { PriorityLabel, SeverityLabel, StatusLabel } from '../../components/labels'
import { targetHref, usePartyName } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { SectionAction } from '../../components/SectionAction'
import { PendingState, QueryProblem, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { type MeterInfo, useFormMeters, useMeters } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { ViewOnly } from '../../components/ViewOnly'
import { dateIn, daysText, formatDate, formatInstant } from '../../lib/dates'
import { formatMoney } from '../../lib/money'
import { CATEGORY, PRIORITY, STATE, UNASSIGNED, openSteps, progressText } from '../../lib/words'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { TaskDocuments } from '../documents/TaskDocuments'
import { SecondReading, ServiceReading } from '../history/ServiceText'
import { DueAlone } from '../schedules/due-words'
import { CancelDialog } from './CancelDialog'
import { CompleteDialog } from './CompleteDialog'
import type { WorkSearch } from './criteria'
import classes from './Task.module.css'
import { TASK_FIELDS, type TaskValues, checkTask, showsTask, toRecord, toValues } from './task-values'
import { TaskFields } from './TaskForm'
import { IncidentsPanel } from '../incidents/IncidentsPanel'

export function TaskDetail({ id, search, editing }: { id: string; search: WorkSearch; editing: boolean }) {
  const query = useOperation('getTaskItem', { taskId: id })
  return (
    <div className={classes.page}>
      <QueryState query={query} what="this task" header={<PageHeader title="Task" back={{ label: 'Tasks', href: link('work', search) }} />}>
        {(item) => (editing ? <Edit item={item} search={search} /> : <Task item={item} search={search} />)}
      </QueryState>
    </div>
  )
}

function Task({ item, search }: { item: TaskItem; search: WorkSearch }) {
  const { task, targetName, evaluation } = item
  const { canWrite } = useSession()
  const offline = useOffline()
  const schedule = useRecord('shipkeeperDefinitions', task.definitionId)
  const save = useSave()
  const [dialog, setDialog] = useState<'complete' | 'cancel' | null>(null)
  const open = task.state === 'pending' || task.state === 'returned'
  const steps = openSteps(task)
  const conflict = open && schedule.data?.schedule.conflict != null
  const due = evaluation.status === 'due' || evaluation.status === 'overdue'
  const blocked = conflict || steps > 0
  const href = targetHref(task.target)

  async function returnToForecast() {
    const saved = await save.operation('returnTaskToForecast', { taskId: task.id, expectedRevision: task.revision })
    if (saved) toast.success('Back in the forecast. The task returns when it is due.')
  }
  async function restore() {
    const saved = await save.operation('createNextOccurrence', { definitionId: task.definitionId! })
    if (saved) toast.success('Back on the task list.')
  }

  const actions = canWrite && (
    <>
      {open && (
        <Button onClick={() => setDialog('complete')} disabled={offline || blocked} leftSection={<IconCheck size={18} aria-hidden />}>
          Complete
        </Button>
      )}
      {task.state === 'returned' && (
        <Button variant="default" onClick={() => void restore()} loading={save.busy} disabled={offline}>
          Put back on the task list
        </Button>
      )}
      {open && (
        <Button variant="default" component="a" href={link('editTask', { ...search, id: task.id })} leftSection={<IconEdit size={18} aria-hidden />}>
          Edit
        </Button>
      )}
      {task.state === 'completed' && (
        <Button component="a" href={link('newTask', { followUp: task.id })} leftSection={<IconPlus size={18} aria-hidden />}>
          Create follow-up
        </Button>
      )}
      {task.state === 'pending' && (
        <Menu position="bottom-end" width={260}>
          <Menu.Target>
            <Button variant="default" leftSection={<IconDots size={18} aria-hidden />}>
              More
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item className={classes.menuItem} component="a" href={link('newTask', { parent: task.id })}>
              Add a step
            </Menu.Item>
            {task.definitionId && !due && (
              <Menu.Item className={classes.menuItem} disabled={offline || conflict || save.busy} onClick={() => void returnToForecast()}>
                Return to forecast
              </Menu.Item>
            )}
            <Menu.Item className={classes.menuItem} disabled={offline || blocked} onClick={() => setDialog('cancel')}>
              Cancel task…
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      )}
    </>
  )

  return (
    <>
      <PageHeader
        title={task.title}
        subtitle={href ? <Anchor href={href} inherit>{targetName}</Anchor> : targetName}
        back={{ label: 'Tasks', href: link('work', search) }}
        actions={actions}
      />
      <Stack>
        <SaveNotice save={save} />
        {conflict && (
          <Alert color="yellow" title="A past service needs review">
            <Stack gap="sm" align="flex-start">
              It changes when this task is due. Decide what happens to it first.
              <Button variant="default" component="a" href={link('reviewConflict', { id: task.definitionId! })}>
                Review
              </Button>
            </Stack>
          </Alert>
        )}
        {open && steps > 0 && (
          <Alert color="gray">
            {steps === 1 ? 'One step is' : `${steps} steps are`} still open. Finish or cancel {steps === 1 ? 'it' : 'them'} before closing this job.
          </Alert>
        )}
        {task.completion && <Completed item={item} />}
        {task.cancellation && (
          <Panel title="Canceled">
            <Facts items={[['When', <Time key="t" at={task.cancellation.canceledAt} />], ['Reason', task.cancellation.reason], ['Schedule', CANCELED[task.cancellation.action]]]} />
          </Panel>
        )}
        <Panel title="Details">
          <Details item={item} schedule={schedule.data} search={search} />
        </Panel>
        <IncidentsPanel key={`incidents-${task.id}`} query={{ taskId: task.id }} hideEmpty fold="task/incidents" />
        {(task.state !== 'canceled' || task.documentIds.length > 0) && <TaskDocuments key={task.id} task={task} canEdit={canWrite && task.state !== 'canceled'} fold="task/documents" />}
        {(task.childCount > 0 || task.state === 'pending') && <Steps item={item} search={search} />}
      </Stack>
      <CompleteDialog opened={dialog === 'complete'} onClose={() => setDialog(null)} item={item} />
      <CancelDialog opened={dialog === 'cancel'} onClose={() => setDialog(null)} item={item} schedule={schedule} />
    </>
  )
}

export const CANCELED = {
  skip: 'This one was skipped. The schedule continues.',
  suspend: 'The schedule was suspended.',
  retirement: 'The equipment was retired.',
  obsolete: 'Newer records made this unnecessary.',
  oneOff: null
}

function Time({ at }: { at: string }) {
  const vessel = useVessel()
  return <>{vessel ? formatInstant(at, vessel.timeZone) : ''}</>
}

function Details({ item: { task, evaluation }, schedule, search }: { item: TaskItem; schedule?: Schedule; search: WorkSearch }) {
  const assignee = usePartyName(task.assigneeId)
  const parent = useRecord('shipkeeperTasks', task.parentTaskId)
  const earlier = useRecord('shipkeeperTasks', task.followUpOfTaskId)
  const toRead = useMeters()?.get(task.readingMeterId ?? '')?.meter.displayName
  const pending = task.state === 'pending' || task.state === 'returned'
  return (
    <Facts
      items={[
        // Closed work is not late, however long ago it was due.
        ['When', pending ? <DueText due={task.due} evaluation={evaluation} /> : task.due && <DueAlone due={task.due} />],
        ['Status', pending && task.state === 'pending' ? <StatusLabel status={evaluation.status} /> : STATE[task.state]],
        ['Severity', <SeverityLabel key="s" severity={task.severity} always />, <Explain key="e" topic="Severity" />],
        ['Priority', <Fragment key="p"><PriorityLabel priority={task.priority} always /><Raised raised={task.priorityRaised} /></Fragment>, <Explain key="e" topic="Priority" />],
        ['Category', task.category ? CATEGORY[task.category] : 'Unclassified'],
        ['Assigned to', task.assigneeId ? (assignee ?? '…') : UNASSIGNED],
        ['Meter to read', task.readingMeterId && <Anchor href={link('meter', { id: task.readingMeterId })} inherit>{toRead ?? 'Meter'}</Anchor>],
        ['Schedule', schedule && <Anchor href={link('schedule', { id: schedule.id })} inherit>{schedule.procedure.title}</Anchor>],
        ['Part of', parent.data && <Anchor href={link('task', { ...search, id: parent.data.id })} inherit>{parent.data.title}</Anchor>],
        ['Follow-up to', earlier.data && <Anchor href={link('task', { id: earlier.data.id })} inherit>{earlier.data.title}</Anchor>],
        ['Description', task.description],
        ['Notes', task.notes]
      ]}
    />
  )
}

/** Says that this priority was nobody's choice, as long as nobody has changed it since (D125). */
function Raised({ raised }: { raised: TaskItem['task']['priorityRaised'] }) {
  const vessel = useVessel()
  if (!raised || !vessel) return null
  return (
    <Text c="dimmed" size="sm">
      ShipKeeper raised it from {PRIORITY.normal} on {formatDate(dateIn(raised.at, vessel.timeZone))}, because it was overdue for more than {daysText(raised.afterDays)}.
    </Text>
  )
}

/** What was recorded when the work was done, and when it comes round again. */
function Completed({ item: { task } }: { item: TaskItem }) {
  const done = task.completion!
  const vessel = useVessel()
  const performer = usePartyName(done.performerId)
  const forecast = useOperation('getForecast', { definitionId: task.definitionId ?? '' }, { enabled: task.definitionId !== null })
  const { reading } = done
  const next = forecast.data
  return (
    <Panel title="Completed" actions={<Anchor href={link('service', { id: task.id })} className={classes.headLink}>Open in history</Anchor>}>
      <Facts
        items={[
          ['Service date', <DateText key="d" date={done.serviceDate} quality={done.dateQuality} />],
          ['Meter reading', reading && <ServiceReading key="r" reading={reading} />],
          ['Also read', done.secondReading && <SecondReading key="s" reading={done.secondReading} />],
          ['Done by', done.performerId ? (performer ?? '…') : 'Not recorded'],
          ['Cost', done.cost !== null && done.currency ? formatMoney(done.cost, done.currency) : 'Not recorded'],
          ['Entered', vessel && `${formatInstant(done.recordedAt, vessel.timeZone)}${done.recorderId ? ` by ${done.recorderId}` : ''}`],
          ['Service notes', done.notes],
          ['Next time', next && <DueText due={next.due} evaluation={next} />]
        ]}
      />
    </Panel>
  )
}
/** Every direct step, whatever its state. */
function Steps({ item: { task }, search }: { item: TaskItem; search: WorkSearch }) {
  const steps = useRecords('shipkeeperTasks', { parentTaskId: task.id })
  const { canWrite } = useSession()
  return (
    <Panel
      title="Steps"
      flush
      // A job without steps has nothing to close.
      fold={task.childCount > 0 ? 'task/steps' : undefined}
      problem={<QueryProblem query={steps} what="the steps" />}
      actions={
        <Group gap="sm">
          <Text c="dimmed">{progressText(task)}</Text>
          {canWrite && task.state === 'pending' && (
            <SectionAction label="Add step" href={link('newTask', { parent: task.id })} />
          )}
        </Group>
      }
    >
      {task.childCount > 0 && (
        <QueryState query={steps} what="the steps">
          {(list) => (
            <ul className={rows.list}>
              {list.map((s) => (
                <li key={s.id}>
                  <a href={link('task', { ...search, id: s.id })} className={rows.row}>
                    <span className={rows.title}>{s.title}</span>
                    <span className={rows.target}>{STATE[s.state]}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      )}
    </Panel>
  )
}

function Edit({ item: { task, targetName }, search }: { item: TaskItem; search: WorkSearch }) {
  const meters = useFormMeters()
  const meterList = useRecords('shipkeeperMeters')
  const schedule = useRecord('shipkeeperDefinitions', task.definitionId)
  const known = task.definitionId === null || schedule.data
  const done = link('task', { ...search, id: task.id })
  return (
    <>
      <PageHeader title="Edit task" subtitle={`${task.title} · ${targetName}`} back={{ label: 'Task', href: done }} />
      <ViewOnly />
      <Panel>{meters && known ? <EditForm task={task} meters={meters} done={done} reminder={schedule.data?.completedByReading ?? false} /> : <PendingState queries={[meterList, schedule]} what="the form" />}</Panel>
    </>
  )
}
function EditForm({ task, meters, done, reminder }: { task: TaskItem['task']; meters: Map<string, MeterInfo>; done: string; reminder: boolean }) {
  // As it was when the form was opened. If someone closes the task meanwhile, what was
  // typed stays in sight, and the server says what can no longer change.
  const [closed] = useState(task.state === 'completed' || task.state === 'canceled' ? task.state : null)
  const draft = useDraft<TaskValues>({ values: toValues(task, meters), revision: task.revision, validate: (v) => checkTask(v, meters, closed !== null) })
  const save = useSave()
  async function submit(values: TaskValues) {
    const record = toRecord(values, meters, task, closed !== null)
    if (!(await save.record('shipkeeperTasks', task.id, { ...record, revision: draft.revision }, showsTask(record, meters)))) return
    draft.done()
    toast.success('Task saved.')
    back(done)
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => back(done)} action="Save" fieldNames={TASK_FIELDS} sticky>
      <TaskFields draft={draft} meters={meters} taskId={task.id} scheduled={task.definitionId !== null} reminder={reminder} closed={closed} />
    </SaveForm>
  )
}
