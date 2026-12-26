import { useAmounts } from './useAmounts'
import { Lookups } from '../../components/Lookups'
import { ChangedNotice, useAgreed, useOpened } from '../../components/useOpened'
import { FormDialog, useDialogClose, useFormDialog } from '../../components/FormDialog'
import { reflects } from '../../api/saving'
import { ruleMeter } from '../../lib/meters-used'
import { keyOf } from '../../api/saving'
import { Alert, Anchor, Button, Group, Stack, Text, Textarea } from '@mantine/core'
import { useState } from 'react'
import { useOperation, useRecord, useRecords } from '../../api/queries'
import type { Forecast, Schedule, Task } from '../../api/types'
import { type Search, link, navigate } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { DueText } from '../../components/DueText'
import { Explain } from '../../components/Explained'
import { Facts } from '../../components/Facts'
import { field } from '../../components/field'
import { StatusLabel, Tag } from '../../components/labels'
import { targetHref, targetValue, usePartyName, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { PartyPicker } from '../../components/pickers'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { SectionAction } from '../../components/SectionAction'
import { QueryProblem, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { type MeterInfo, useMeters } from '../../components/useMeters'
import type { Save } from '../../components/useSave'
import { useSave } from '../../components/useSave'
import { formatDate } from '../../lib/dates'
import { termsText, usageUnit } from '../../lib/procedure'
import { formatAmount } from '../../lib/units'
import { CATEGORY, PRIORITY, REASON, SEVERITY, UNASSESSED, UNASSIGNED, UNCLASSIFIED } from '../../lib/words'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { ServiceRow } from '../equipment/ServiceRow'
import classes from './Schedules.module.css'
import { SettingsFields, checkSettings, settingsOf, toSettings } from './SettingsFields'
import { StartingPoint } from './StartingPoint'

type Dialog = 'settings' | 'start' | 'next'

export function ScheduleDetail({ id, search }: { id: string; search: Search<'schedules'> }) {
  const schedule = useRecord('shipkeeperDefinitions', id)
  return (
    <QueryState query={schedule} what="this schedule" header={<PageHeader title="Schedule" back={{ label: 'Schedules', href: link('schedules', search) }} />}>
      {(s) => <Detail schedule={s} search={search} />}
    </QueryState>
  )
}

function Detail({ schedule, search }: { schedule: Schedule; search: Search<'schedules'> }) {
  const { id, procedure, status, schedule: state } = schedule
  const { canWrite } = useSession()
  const targets = useTargets()
  const meters = useMeters()
  const forecast = useOperation('getForecast', { definitionId: id })
  const { data: template } = useRecord('shipkeeperTemplates', status === 'retired' ? null : schedule.templateId)
  const services = useRecords('shipkeeperTasks', { definitionId: id, state: 'completed' })
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const save = useSave()
  const confirm = useConfirm()
  const offline = useOffline()
  const meter = schedule.meterId ? meters?.get(schedule.meterId) : undefined
  const unit = usageUnit(procedure, meter?.unit)
  const target = targets?.find((t) => t.value === targetValue(schedule.target))
  const href = targetHref(schedule.target)
  const editable = canWrite && status !== 'retired'
  const task = forecast.data?.taskId ?? null
  const { data: open } = useRecord('shipkeeperTasks', task)
  // Fixed while the dialog is open: putting the task back changes this very thing.
  const [returned, setReturned] = useState<Task | null>(null)

  async function remove() {
    const sure = await confirm({
      title: 'Delete this schedule?',
      body: schedule.completedByReading
        ? 'This works only while no reading has completed it. Its open and canceled tasks are deleted too. To stop one that has been used, suspend it.'
        : 'This works only for a schedule with no tasks or past services. To stop one that has been used, suspend it.',
      action: 'Delete schedule', danger: true
    })
    if (sure && (await save.operation('removeRecord', { type: 'schedules', id, expectedRevision: schedule.revision }))) {
      toast.success('Schedule deleted.')
      navigate(link('schedules', search), { replace: true })
    }
  }
  const past = [...(services.data ?? [])].sort((a, b) =>
    (b.completion?.serviceDate ?? '').localeCompare(a.completion?.serviceDate ?? '') || (b.completion?.recordedAt ?? '').localeCompare(a.completion?.recordedAt ?? '')
  )
  return (
    <>
      <PageHeader
        title={procedure.title}
        subtitle={
          <>
            {status !== 'active' && <Tag>{status === 'suspended' ? 'Suspended' : 'Retired'}</Tag>} For{' '}
            {href ? <Anchor inherit href={href}>{target?.name ?? '…'}</Anchor> : 'the vessel'}
          </>
        }
        back={{ label: 'Schedules', href: link('schedules', search) }}
      />
      <div className={classes.sections}>
        <SaveNotice save={save} />
        {status !== 'retired' && (
          <Panel title="Next due">
            <QueryState query={forecast} what="the forecast" rows={1}>
              {(f) => (
                <>
                  <div className={classes.due}>
                    {f.due.date || f.due.usage !== null || f.due.dueNowAt ? <DueText due={f.due} evaluation={f} /> : 'Not known yet'}
                  </div>
                  {status === 'active' && <StatusLabel status={f.status === 'undated' ? 'uncertain' : f.status} />}
                  <Missing schedule={schedule} forecast={f} onStart={editable ? () => setDialog('start') : undefined} onMeter={editable ? () => setDialog('settings') : undefined} />
                  <NextActions schedule={schedule} forecast={f} save={save} offline={offline} onNext={() => (setReturned(open?.state === 'returned' ? open : null), setDialog('next'))} />
                </>
              )}
            </QueryState>
          </Panel>
        )}
        <Panel
          title="What and how often"
          actions={
            editable && (schedule.templateId === null ? (
              <Button variant="subtle" component="a" href={link('editSchedule', { ...search, id })}>Change</Button>
            ) : (
              template && <Button variant="subtle" component="a" href={link('editRule', { ...search, id: template.id })}>Change</Button>
            ))
          }
        >
          <Text>{termsText(procedure, meter?.unit)}</Text>
          {procedure.description && <Text className={classes.prose} mt="xs">{procedure.description}</Text>}
          {schedule.completedByReading && <Text c="dimmed" mt="xs">A newer reading of the meter also completes it, wherever it is entered.</Text>}
          {schedule.templateId && <Text c="dimmed" mt="xs">Recommended for the model. A change applies to every unit of it.</Text>}
        </Panel>
        {status !== 'retired' && (
          <Panel title="Starting point" actions={editable && <Button variant="subtle" onClick={() => setDialog('start')}>{state.initial.choice === 'unresolved' ? 'Choose' : 'Change'}</Button>}>
            <StartText schedule={schedule} meters={meters} past={past.length} />
          </Panel>
        )}
        <Panel title="Settings" actions={editable && <Button variant="subtle" onClick={() => setDialog('settings')}>Edit</Button>}>
          <Facts
            items={[
              ['Meter', procedure.usage && (meter ? <a href={link('meter', { id: meter.meter.id })}>{meter.meter.displayName}</a> : 'None chosen')],
              ['Meter to read', schedule.readingMeterId && <a href={link('meter', { id: schedule.readingMeterId })}>{meters?.get(schedule.readingMeterId)?.meter.displayName ?? 'Meter'}</a>],
              ['Days of notice', procedure.calendar && String(schedule.calendarLeadDays)],
              ['Usage notice', procedure.usage && unit && formatAmount(schedule.usageLead, unit)],
              ['Category', schedule.category ? CATEGORY[schedule.category] : UNCLASSIFIED],
              ['Priority', PRIORITY[schedule.priority], <Explain key="p" topic="Priority" />],
              ['Severity', schedule.severity ? SEVERITY[schedule.severity] : UNASSESSED, <Explain key="s" topic="Severity" />]
            ]}
          />
        </Panel>
        <Panel
          title="Past services"
          count={services.data?.length}
          flush
          fold="schedule/services"
          problem={<QueryProblem query={services} what="past services" />}
          actions={canWrite && <SectionAction label="Record past service" href={link('newService', { schedule: id })}>Record</SectionAction>}
        >
          <QueryState query={services} what="past services">
            {() =>
              past.length ? <ul className={rows.list}>{past.map((t) => <li key={t.id}><ServiceRow task={t} /></li>)}</ul> : <p className={classes.none}>None recorded.</p>
            }
          </QueryState>
        </Panel>
        {editable && schedule.templateId === null && (
          <Button variant="subtle" color="red" w="fit-content" onClick={() => void remove()} disabled={offline}>
            Delete this schedule
          </Button>
        )}
      </div>
      <FormDialog
        opened={dialog !== null} onClose={() => setDialog(null)}
        title={{ settings: 'Schedule settings', start: 'Starting point', next: returned ? 'Back to the task list' : 'Create the next task' }[dialog ?? 'settings']}
      >
        {dialog === 'settings' && <Settings schedule={schedule} locked={task !== null && schedule.meterId !== null} onClose={() => setDialog(null)} />}
        {dialog === 'start' && <StartingPoint schedule={schedule} onClose={() => setDialog(null)} />}
        {dialog === 'next' && (returned ? <PutBack schedule={schedule} task={returned} /> : <Next schedule={schedule} />)}
      </FormDialog>
    </>
  )
}

/** Why the forecast is incomplete, each with what fixes it. */
function Missing({ schedule, forecast, onStart, onMeter }: { schedule: Schedule; forecast: Forecast; onStart?(): void; onMeter?(): void }) {
  const services = [schedule.schedule.usageServiceId, schedule.schedule.calendarServiceId]
  const fix = (reason: string) => {
    if (reason === 'missingCalendarBaseline' || reason === 'missingUsageBaseline') return onStart && <Button variant="subtle" px={0} onClick={onStart}>Choose a starting point</Button>
    if (reason === 'missingMeterBinding') return onMeter && <Button variant="subtle" px={0} onClick={onMeter}>Choose a meter</Button>
    if (['missingReading', 'staleReading', 'meterUnderReview', 'serviceReadingUnderReview'].includes(reason) && schedule.meterId) {
      return <Anchor inherit href={link('meter', { id: schedule.meterId })}>Open the meter</Anchor>
    }
    if (['latestServiceHasNoReading', 'serviceReadingDismissed'].includes(reason)) {
      const service = services.find(Boolean)
      return service ? <Anchor inherit href={link('service', { id: service })}>Correct that service</Anchor> : null
    }
    if (reason === 'conflictUnresolved') return <Anchor inherit href={link('reviewConflict', { id: schedule.id })}>Review it</Anchor>
    return null
  }
  const reasons = forecast.reasons.filter((r) => r !== 'suspended' && r !== 'retired' && r !== 'generationDisabled')
  if (!reasons.length) return null
  return (
    <ul className={classes.reasons} aria-label="What is missing">
      {reasons.map((r) => (
        <li key={r}>
          <span>{REASON[r]}</span>
          {fix(r)}
        </li>
      ))}
    </ul>
  )
}

function NextActions({ schedule, forecast, save, offline, onNext }: { schedule: Schedule; forecast: Forecast; save: Save; offline: boolean; onNext(): void }) {
  const { canWrite } = useSession()
  const { data: generation } = useOperation('getGenerationStatus', {})
  const { data: task } = useRecord('shipkeeperTasks', forecast.taskId)
  const { id, revision, status } = schedule
  const open = forecast.taskId !== null
  const due = forecast.status === 'due' || forecast.status === 'overdue'
  const known = forecast.due.date !== null || forecast.due.usage !== null || forecast.due.dueNowAt !== null
  const conflict = schedule.schedule.conflict !== null
  const text =
    status === 'suspended'
      ? 'This schedule is suspended, so it creates no tasks.'
      : open
        ? task?.state === 'returned' && 'Its task is back in the forecast, and returns to your task list when it is due.'
        : due && !conflict && (generation?.settings.enabled === false ? 'No task has been created because automatic tasks are off.' : generation && 'No task has been created yet. One is created at the next check.')
  return (
    <Stack gap="sm" mt="sm">
      {text && <Text>{text}</Text>}
      <Group>
        {open && task?.state === 'pending' && <Button component="a" href={link('task', { id: forecast.taskId! })}>Open the task</Button>}
        {canWrite && status === 'active' && !conflict && known && (!open || task?.state === 'returned') && (
          <Button variant={due ? 'filled' : 'default'} onClick={onNext} disabled={offline}>
            {open ? 'Put it on the task list' : 'Create the task now'}
          </Button>
        )}
        {canWrite && status === 'active' && !open && (
          <Button variant="default" loading={save.busy} disabled={offline} onClick={() => void save.operation('suspendSchedule', { definitionId: id, expectedRevision: revision })}>
            Suspend
          </Button>
        )}
        {canWrite && status === 'suspended' && (
          <Button loading={save.busy} disabled={offline} onClick={() => void save.operation('resumeSchedule', { definitionId: id, expectedRevision: revision })}>
            Resume
          </Button>
        )}
      </Group>
      {canWrite && status === 'active' && open && <Text c="dimmed">To suspend this schedule, cancel its open task and choose to suspend.</Text>}
      {status === 'suspended' && <Text c="dimmed">When you resume, a task that is still due comes back unless it has been done since.</Text>}
    </Stack>
  )
}

function StartText({ schedule, meters, past }: { schedule: Schedule; meters: ReturnType<typeof useMeters>; past: number }) {
  const { initial } = schedule.schedule
  const { calendar } = schedule.procedure
  const info = initial.meterId ? meters?.get(initial.meterId) : undefined
  const moved = initial.choice === 'baseline' && initial.cumulativeReading !== null && initial.meterId !== schedule.meterId
  const from = [
    initial.date && `${formatDate(initial.date)}${initial.dateQuality === 'estimated' ? ' (estimate)' : ''}`,
    initial.cumulativeReading !== null && !moved && info && `${formatAmount(initial.cumulativeReading, info.unit)}${initial.usageQuality === 'estimated' ? ' (estimate)' : ''}`
  ].filter(Boolean).join(' and ')
  const start =
    initial.choice === 'dueNow'
      ? `You marked it due${initial.decidedAt ? '' : ' now'} when setting this up.`
      : initial.choice === 'baseline'
        ? from && `Counts from ${from}, as you entered it.`
        : calendar && calendar.kind !== 'elapsed' && !schedule.procedure.usage
          ? `Starts on ${formatDate(calendar.firstDate!)}.`
          : past
            ? 'Counts from the last service.'
            : 'Not decided. No task is created until you choose one or record a past service.'
  return (
    <>
      {start && <Text>{start}</Text>}
      {moved && (
        <Text>
          You entered a starting reading{info ? ` of ${formatAmount(initial.cumulativeReading!, info.unit)} on ${info.meter.displayName}` : ''}, which this schedule no longer uses. Enter one for the meter it uses now.
        </Text>
      )}
      {initial.choice !== 'unresolved' && past > 0 && <Text c="dimmed">Newer past services take its place.</Text>}
    </>
  )
}

/** What else about a schedule matters to a form that edits part of it. */
export const scheduleChanges = (before: Schedule, now: Schedule): string[] => [
  ...(before.status === now.status ? [] : [`It is now ${now.status}.`]),
  ...(keyOf(before.procedure) === keyOf(now.procedure) ? [] : ['What it asks for, or how often, was changed.']),
  ...(before.meterId === now.meterId ? [] : ['Its meter was changed.']),
  ...(keyOf(before.schedule.initial) === keyOf(now.schedule.initial) ? [] : ['Its starting point was changed.']),
  ...(before.readingMeterId === now.readingMeterId ? [] : ['Its meter to read was changed.']),
  ...(keyOf([before.calendarLeadDays, before.usageLead, before.category, before.severity, before.priority]) ===
  keyOf([now.calendarLeadDays, now.usageLead, now.category, now.severity, now.priority])
    ? []
    : ['Its settings were changed.'])
]

/** The same, as what to compare. Anything else about a schedule does not show in those forms. */
export const scheduleFacts = ({ revision, status, procedure, meterId, readingMeterId, schedule, calendarLeadDays, usageLead, category, severity, priority }: Schedule) => ({
  revision, status, procedure, meterId, readingMeterId, initial: schedule.initial, calendarLeadDays, usageLead, category, severity, priority
})

/** Opens once the meters and their units are known, so amounts can be shown. */
const Settings = (props: { schedule: Schedule; locked: boolean; onClose(): void }) => <Lookups>{(meters) => <SettingsForm {...props} meters={meters} />}</Lookups>

function SettingsForm({ schedule: latest, meters, locked, onClose }: { schedule: Schedule; meters: Map<string, MeterInfo>; locked: boolean; onClose(): void }) {
  const save = useSave()
  const opened = useOpened(latest, scheduleChanges, scheduleFacts)
  const schedule = opened.value
  const { procedure } = schedule
  const unitOf = (meterId: string | null) => usageUnit(procedure, meterId ? meters.get(meterId)?.unit : null)
  const has = { calendar: procedure.calendar !== null && procedure.calendar !== undefined, usage: procedure.usage !== null && procedure.usage !== undefined }
  const draft = useDraft({ values: settingsOf(schedule, unitOf(schedule.meterId)), revision: schedule.revision, validate: checkSettings })
  const { form } = draft
  useAgreed(draft)
  const cancel = useDialogClose()
  const { data: units } = useRecords('shipkeeperComponents')
  // The meter its equipment has for this, which it keeps when none is chosen (D84).
  const rule = schedule.target.kind === 'component' && procedure.usage && units
    ? ruleMeter(schedule.target.id!, units, [...meters.values()].map((i) => i.meter), procedure.usage.quantity)
    : undefined
  const shown = unitOf(form.getValues().meterId ?? rule?.id ?? null)
  const amounts = useAmounts(form, ['usageLead'], shown, procedure.usage?.quantity.kind ?? 'none', schedule.usageLead ? { usageLead: schedule.usageLead } : {})
  return (
    <SaveForm
      draft={draft} save={save} action="Save settings" blocked={opened.changes.length > 0} onCancel={cancel}
      onSubmit={async (v) => {
        const settings = toSettings(v, has, amounts('usageLead'))
        const matches = settings.meterId === null && rule ? (stored: Schedule) => reflects(stored, { ...settings, meterId: stored.meterId }) : undefined
        if (!(await save.record('shipkeeperDefinitions', schedule.id, { revision: draft.revision, ...settings }, matches))) return
        draft.done()
        onClose()
      }}
    >
      <SettingsFields draft={draft} has={has} unit={shown} quantity={procedure.usage?.quantity} meterLocked={locked} ruleMeter={rule} target={schedule.target} reminder={schedule.completedByReading} />
      <ChangedNotice opened={opened} saving={save.busy} />
    </SaveForm>
  )
}

/** A task sent back to the forecast returns as it was, so there is nothing to fill in. */
function PutBack({ schedule, task }: { schedule: Schedule; task: Task }) {
  const save = useSave()
  const offline = useOffline()
  const dialog = useFormDialog()
  const assignee = usePartyName(task.assigneeId)
  return (
    <Stack>
      <Text>This task goes back on your task list as it was. It keeps its due date, and you can edit it there.</Text>
      <Facts items={[['Assigned to', task.assigneeId ? (assignee ?? '…') : UNASSIGNED], ['Notes', task.notes ?? 'None']]} />
      <SaveNotice save={save} />
      <Group justify="flex-end">
        <Button variant="default" onClick={dialog?.close} disabled={save.busy}>Cancel</Button>
        <Button
          loading={save.busy}
          disabled={offline}
          onClick={async () => {
            const done = await save.operation('createNextOccurrence', { definitionId: schedule.id })
            if (done) navigate(link('task', { id: done.task.id! }))
          }}
        >
          Put it back
        </Button>
      </Group>
    </Stack>
  )
}

function Next({ schedule }: { schedule: Schedule }) {
  const save = useSave()
  /** The task was already there, so what was typed here was not saved. */
  const [existing, setExisting] = useState<string | null>(null)
  const draft = useDraft({ values: { assigneeId: null as string | null, notes: '' }, revision: 0 })
  const { form } = draft
  const cancel = useDialogClose()
  return (
    <SaveForm
      draft={draft} save={save} action="Create task" blocked={existing !== null} onCancel={cancel}
      onSubmit={async (v) => {
        const done = await save.operation('createNextOccurrence', { definitionId: schedule.id, assigneeId: v.assigneeId, notes: v.notes.trim() || null })
        if (!done) return
        if (!done.created && draft.unsaved()) return setExisting(done.task.id!)
        draft.done()
        toast.success(done.created ? 'Task created.' : 'The task was already there.')
        navigate(link('task', { id: done.task.id! }))
      }}
    >
      <Text>It goes on your task list now and keeps its due date.</Text>
      {existing && (
        <Alert color="yellow" title="This task already exists" role="alert">
          Someone created it first, so what you typed was not saved. Copy what you need, then add it to <Anchor inherit href={link('task', { id: existing })}>the task</Anchor>.
        </Alert>
      )}
      <PartyPicker label="Assigned to" {...field(form, 'assigneeId')} />
      <Textarea label="Notes" autosize minRows={2} {...form.getInputProps('notes')} />
    </SaveForm>
  )
}
