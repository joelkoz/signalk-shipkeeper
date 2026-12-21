import { Alert, Radio, Stack, Text, TextInput, Title } from '@mantine/core'
import { useRef } from 'react'
import { ApiError } from '../../api/errors'
import { useOperation, useRecord } from '../../api/queries'
import type { Completion, Schedule, ScheduleConflict, TaskItem } from '../../api/types'
import { back, link, navigate, useRoute } from '../../app/router'
import { DateText } from '../../components/DateField'
import { Facts } from '../../components/Facts'
import { usePartyName } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { SaveForm } from '../../components/SaveForm'
import { EmptyState, PendingState, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { type Subject, useDraft } from '../../components/useDraft'
import { useMeters } from '../../components/useMeters'
import { type Save, useSave } from '../../components/useSave'
import { ViewOnly } from '../../components/ViewOnly'
import { formatMoney } from '../../lib/money'
import { UNASSIGNED } from '../../lib/words'
import { useSession } from '../../session/session'
import { ServiceReading, costText, dateWords, readingWords } from '../history/ServiceText'
import { DueAlone, useDueWords } from '../schedules/due-words'
import classes from './Task.module.css'
import { useTaskSubject } from './useTaskSubject'

type Resolution = 'reschedule' | 'cancelObsolete' | 'completeExisting'
interface Question {
  schedule: Schedule
  conflict: ScheduleConflict
  item: TaskItem
}

/** Settles outstanding work that newer service evidence contradicts (D25). */
export default function ConflictView() {
  const { params } = useRoute('reviewConflict')
  return <ConflictReview key={params.id} id={params.id} />
}

function ConflictReview({ id }: { id: string }) {
  const schedule = useRecord('shipkeeperDefinitions', id)
  const conflict = schedule.data?.schedule.conflict ?? null
  const task = useOperation('getTaskItem', { taskId: conflict?.taskId ?? '' }, { enabled: conflict !== null })
  // Held here, because our own save settles the question before its answer arrives.
  const save = useSave()
  const shown = useRef<Question | null>(null)
  const open = schedule.data && conflict && task.data ? { schedule: schedule.data, conflict, item: task.data } : null
  if (open) shown.current = open
  const question = open ?? (save.busy ? shown.current : null)
  return (
    <div className={classes.page}>
      <PageHeader title="Review a past service" subtitle={schedule.data?.procedure.title} back={{ label: 'Tasks', href: link('work') }} />
      {question ? (
        <Review question={question} save={save} />
      ) : (
        <QueryState query={schedule} what="this schedule">
          {() =>
            conflict ? (
              <PendingState queries={[task]} what="the task" />
            ) : (
              <Panel flush>
                <EmptyState title="Nothing to review">This schedule has no open question.</EmptyState>
              </Panel>
            )
          }
        </QueryState>
      )}
    </div>
  )
}

function Review({ question, save }: { question: Question; save: Save }) {
  const { conflict, item } = question
  const recorded = useRecord('shipkeeperTasks', conflict.proposedService ? null : conflict.serviceTaskId)
  // The service can be deleted, or its completion undone, after the review opened.
  const gone = !conflict.proposedService && conflict.serviceTaskId !== null
    && ((recorded.error instanceof ApiError && recorded.error.code === 'notFound') || recorded.data?.completion === null)
  const service: Evidence | null = gone ? null : (conflict.proposedService?.details ?? recorded.data?.completion ?? null)
  const waiting = service === null && conflict.serviceTaskId !== null && !gone
  const cause = gone ? GONE : CAUSE[conflict.cause]
  const { canWrite } = useSession()
  const { task, targetName } = item
  const assignee = usePartyName(task.assigneeId)
  // Losing write access must not take away a decision that was being made.
  const allowed = useRef(false)
  if (canWrite) allowed.current = true
  return (
    <Stack>
      <ViewOnly />
      {waiting ? <PendingState queries={[recorded]} what="the service" /> : <EvidencePanel cause={cause} service={service} />}
      <Panel title="Outstanding task">
        <Stack>
          <Facts items={[['Task', task.title], ['For', targetName], ['Assigned to', task.assigneeId ? (assignee ?? '…') : UNASSIGNED], ['Notes', task.notes]]} />
          <div className={classes.compare}>
            <div className={classes.side}>
              <Title order={3}>Due at present</Title>
              <DueAlone due={conflict.currentDue} />
            </div>
            <div className={classes.side}>
              <Title order={3}>{cause.due}</Title>
              <DueAlone due={conflict.proposedDue} />
            </div>
          </div>
        </Stack>
      </Panel>
      {/* Nothing is decided before the service behind it can be read. */}
      {allowed.current && !waiting && (
        <Panel title="What should happen to the task?">
          <Decision question={question} cause={cause} service={service} serviceRevision={gone ? 0 : (recorded.data?.revision ?? 0)} save={save} />
        </Panel>
      )}
    </Stack>
  )
}

/** Says where the question came from, so that nothing is decided on a wrong idea of what happened. */
interface Cause {
  title: string
  text?: string
  due: string
  from: string
}
const CAUSE: Record<ScheduleConflict['cause'], Cause> = {
  backfill: { title: 'Service waiting to be recorded', due: 'Due with this service', from: 'this service' },
  correction: { title: 'Corrected service', due: 'Due with this service', from: 'this service' },
  undo: {
    title: 'Later service in the history', text: 'The completion of this task was undone, so it is outstanding again. This service was recorded later and may already cover it.',
    due: 'Due with this service', from: 'this service'
  },
  deletion: { title: 'Deleted entry', text: 'A past entry was deleted, which changes when this is due.', due: 'Due without that entry', from: 'the history that is left' }
}
/** Nothing is left to show, but the question about the task stays. */
const GONE: Cause = {
  title: 'Service no longer there', text: 'The service behind this review is no longer in the history. The task can still be settled by what the history says now.',
  due: 'Due by the history now', from: 'the history that is left'
}

type Evidence = Pick<Completion, 'serviceDate' | 'dateQuality' | 'reading' | 'performerId' | 'cost' | 'currency' | 'notes'>
function EvidencePanel({ cause: { title, text }, service }: { cause: Cause; service: Evidence | null }) {
  const performer = usePartyName(service?.performerId)
  if (!service) return <Alert color="yellow">{text ?? 'The history changed, which changes when this is due.'}</Alert>
  return (
    <Panel title={title}>
      <Stack gap="sm">
        {text && <Text>{text}</Text>}
        <Facts
          items={[
            ['Service date', <DateText key="d" date={service.serviceDate} quality={service.dateQuality} />],
            ['Meter reading', service.reading && <ServiceReading key="r" reading={service.reading} />],
            ['Done by', service.performerId && (performer ?? '…')],
            ['Cost', service.cost && service.currency && formatMoney(service.cost, service.currency)],
            ['Notes', service.notes]
          ]}
        />
      </Stack>
    </Panel>
  )
}
/** The same in words, so that a change to any of it asks again. */
function useEvidenceSubject(service: Evidence | null): Subject {
  const performer = usePartyName(service?.performerId)
  const info = useMeters()?.get(service?.reading?.meterId ?? '')
  if (!service) return {}
  return {
    'Service date': `${dateWords(service.serviceDate)}${service.dateQuality === 'estimated' ? ' (estimated)' : ''}`,
    'Meter reading': service.reading && info ? readingWords(service.reading, info) : '',
    'Done by': performer ?? '',
    Cost: costText(service) ?? '',
    'Service notes': service.notes ?? ''
  }
}

interface Values extends Record<string, unknown> {
  resolution: Resolution | ''
  reason: string
}
const EMPTY: Values = { resolution: '', reason: '' }
function Decision({ question: { schedule, conflict, item }, cause, service, serviceRevision, save }: { question: Question; cause: Cause; service: Evidence | null; serviceRevision: number; save: Save }) {
  const currentDue = useDueWords()(conflict.currentDue)
  const proposedDue = useDueWords()(conflict.proposedDue)
  const draft = useDraft<Values, { expectedRevision: number; taskRevision: number; serviceRevision: number }>({
    values: EMPTY,
    // Every record counts. A change to what any of them shows asks again, and keeps what was chosen.
    revision: { expectedRevision: schedule.revision, taskRevision: item.task.revision, serviceRevision },
    subject: {
      ...useTaskSubject(item), ...useEvidenceSubject(service), 'Why it needs review': cause.title,
      'Due at present': currentDue?.join(', ') ?? '', [cause.due]: proposedDue?.join(', ') ?? ''
    },
    validate: (v) => ({
      ...(v.resolution ? {} : { resolution: 'Choose one' }),
      ...(v.resolution === 'cancelObsolete' && !v.reason.trim() ? { reason: 'Say why' } : {})
    })
  })
  const { resolution } = draft.form.values
  const waiting = conflict.proposedService !== null
  async function submit(v: Values) {
    const { expectedRevision, taskRevision } = draft.revision
    const saved = await save.operation('resolveScheduleConflict', {
      definitionId: schedule.id,
      expectedRevision, taskRevision,
      resolution: v.resolution as Resolution,
      ...(v.resolution === 'cancelObsolete' ? { reason: v.reason.trim() } : {})
    })
    if (!saved) return
    draft.done()
    toast.success('Decision saved.')
    navigate(link('task', { id: item.task.id }), { replace: true })
  }
  const record = waiting ? 'The service goes into the history, and the ' : 'The '
  const choices: [Resolution, string, string][] = [
    ['reschedule', 'Keep the task with the new due point', `${record}task keeps its notes and assignee.`],
    ['cancelObsolete', 'Cancel the task', `${record}task is canceled. The schedule continues from ${cause.from}.`]
  ]
  if (waiting) choices.push(['completeExisting', 'This service completed the task', 'The task is closed with the details above. Nothing is recorded twice.'])
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => back(link('work'))} action="Save decision" cancelLabel="Decide later">
      <Radio.Group aria-label="What should happen to the task?" {...draft.form.getInputProps('resolution')}>
        <Stack gap="sm">
          {choices.map(([value, label, description]) => (
            <div key={value} className={classes.choice} data-checked={resolution === value || undefined}>
              <Radio value={value} label={label} description={description} />
            </div>
          ))}
        </Stack>
      </Radio.Group>
      {resolution === 'cancelObsolete' && <TextInput label="Reason" required {...draft.form.getInputProps('reason')} />}
    </SaveForm>
  )
}
