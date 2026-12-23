import { Alert, Anchor, Button, Group, SegmentedControl, Select, Stack, Text, TextInput } from '@mantine/core'
import { type MouseEvent, useRef, useState } from 'react'
import { ApiError } from '../../api/errors'
import { useRecords } from '../../api/queries'
import { operationIntent } from '../../api/saving'
import type { Category, Schedule, Task, TaskTarget } from '../../api/types'
import { type Search, back, finish, finished, isPlain, link, navigate } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { DateText } from '../../components/DateField'
import { lastCurrency, rememberCurrency } from '../../components/MoneyField'
import { parseTarget, targetValue, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { PartyPicker, RecordPicker, TargetPicker } from '../../components/pickers'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { EmptyState, ErrorState, LoadingState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { formatDate } from '../../lib/dates'
import { uuid } from '../../lib/uuid'
import { CATEGORY, STATE, UNCLASSIFIED, options } from '../../lib/words'
import { useSession } from '../../session/session'
import { reportMissed, useFollowers } from '../documents/useFollowers'
import { NAMES, useLoadProblem } from '../records/LoadProblem'
import classes from './History.module.css'
import { findMatches, twinOf } from './matches'
import { SERVICE_FIELDS, type ServiceValues, checkService, toCompletion, unknownService } from './service-values'
import { ServiceFields, useReadingContext } from './ServiceFields'
import { ServiceReading, dateWords } from './ServiceText'

interface Values extends ServiceValues {
  kind: 'schedule' | 'other'
  definitionId: string | null
  title: string
  target: TaskTarget | null
  category: string
  assigneeId: string | null
  /** The scheduled date it was for, blank for not sure. */
  forDate: string
  /** That date is typed in, rather than the schedule's next one. */
  otherDate: boolean
}
type Outcome = { recorded: string } | { review: string; title: string }
/** What carries over to the next service on the same invoice. */
type Carried = Pick<Values, 'documentIds' | 'performerId'>
interface Done {
  outcome: Outcome | null
  carried: Carried
}

/** Enters one past service at a time, after looking for it in the records (D43). */
export function NewService({ search }: { search: Search<'newService'> }) {
  const { canWrite } = useSession()
  // Asked when the page opens. Later, signing out must not take the entries away.
  const allowed = useRef(false)
  if (canWrite) allowed.current = true
  // Kept with the page, so that coming back to it does not offer the same service again.
  const [{ outcome, carried }, setDone] = useState(() => (finished() as Done | undefined) ?? { outcome: null, carried: { documentIds: [], performerId: null } })
  const saved = (done: Done) => {
    finish(done)
    setDone(done)
    window.scrollTo(0, 0)
  }
  const [entry, setEntry] = useState(0)
  const again = () => {
    finish(undefined)
    setDone({ outcome: null, carried })
    setEntry(entry + 1)
    window.scrollTo(0, 0)
  }
  return (
    <div className={classes.page}>
      <PageHeader title="Record past service" back={{ label: 'History', href: link('history') }} />
      {!allowed.current ? (
        <Panel flush>
          <EmptyState title="Your account can only view records">Sign in with an account that can make changes to enter service.</EmptyState>
        </Panel>
      ) : outcome ? (
        <After outcome={outcome} carried={carried} onAgain={again} />
      ) : (
        <Form key={entry} schedule={entry ? undefined : search.schedule} target={parseTarget(search.target)} carried={carried} onSaved={(outcome, carried) => saved({ outcome, carried })} />
      )}
    </div>
  )
}

/** Without the tasks, nothing could be checked against what is already recorded. */
const NEEDED = [...NAMES, 'shipkeeperDefinitions', 'shipkeeperTasks'] as const

/** Takes the place of the form, so that nothing leads back to it empty. */
const instead = (href: string) => ({
  component: 'a' as const,
  href,
  onClick: (event: MouseEvent) => {
    if (!isPlain(event)) return
    event.preventDefault()
    navigate(href, { replace: true })
  }
})

function After({ outcome, carried, onAgain }: { outcome: Outcome; carried: Carried; onAgain(): void }) {
  const more = (
    <Button variant="default" onClick={onAgain}>
      {carried.documentIds.length ? 'Enter another from the same documents' : 'Enter another'}
    </Button>
  )
  if ('review' in outcome) {
    return (
      <Alert color="yellow" title="Nothing has been recorded yet" role="alert">
        <Stack align="flex-start">
          <Text>
            {outcome.title} is already outstanding, and this service changes when it is due. Decide what happens to that task. The
            service is recorded together with your decision.
          </Text>
          <Group>
            <Button {...instead(link('reviewConflict', { id: outcome.review }))}>Review and decide</Button>
            {more}
          </Group>
        </Stack>
      </Alert>
    )
  }
  return (
    <Alert color="teal" title="Service recorded" role="status">
      <Group>
        <Button {...instead(link('service', { id: outcome.recorded }))}>Open the record</Button>
        {more}
      </Group>
    </Alert>
  )
}

function Form({ schedule, target, carried, onSaved }: { schedule?: string; target: TaskTarget | null; carried: Carried; onSaved(outcome: Outcome, carried: Carried): void }) {
  // One ID for the life of the form, so a repeated save finds the same service.
  const [id] = useState(uuid)
  const [initial] = useState<Values>(() => ({
    ...unknownService(lastCurrency()), ...carried,
    kind: schedule || !target ? 'schedule' : 'other', definitionId: schedule ?? null, title: '', target, category: 'none', assigneeId: null,
    forDate: '', otherDate: false
  }))
  const schedules = useRecords('shipkeeperDefinitions')
  const targets = useTargets()
  const tasks = useRecords('shipkeeperTasks')
  const confirm = useConfirm()
  const save = useSave()
  const followers = useFollowers()
  const draft = useDraft<Values>({
    values: initial,
    revision: 0,
    validate: (v) => ({
      ...checkService(v, context.info, context.periods),
      ...(v.kind === 'schedule' && !schedules.data?.some((s) => s.id === v.definitionId) ? { definitionId: 'Choose a schedule, or switch to another task' } : {}),
      ...(v.kind === 'other' && !v.title.trim() ? { title: 'Say what was done' } : {}),
      ...(v.kind === 'other' && !v.target ? { target: 'Choose what it was for' } : {}),
      ...(v.kind === 'schedule' && v.otherDate && !v.forDate ? { forDate: 'Enter the scheduled date' } : {})
    })
  })
  const { form } = draft
  const v = form.values
  const set = (change: Partial<Values>) => form.setValues((now) => ({ ...now, ...change }))
  const chosen = v.kind === 'schedule' ? schedules.data?.find((s) => s.id === v.definitionId) : undefined
  const bound = chosen?.procedure.usage ? chosen.meterId : null
  const context = useReadingContext(v, bound)
  const nameOf = (t: TaskTarget) => targets?.find((x) => x.value === targetValue(t))?.name ?? '…'

  const known = chosen !== undefined || (v.kind === 'other' && (v.target !== null || v.title.trim().length > 2))
  const matches = known && tasks.data ? findMatches(tasks.data, { definitionId: chosen?.id ?? null, title: v.title, target: v.target }) : []
  const review = chosen?.schedule.conflict ?? (save.error instanceof ApiError && save.error.code === 'conflictUnresolved')

  async function submit(values: Values) {
    const twin = twinOf(matches, values.service)
    if (twin) {
      const agreed = await confirm({
        title: 'Is this already recorded?',
        body: `${twin.title}, ${nameOf(twin.target)}, ${dateWords(twin.completion!.serviceDate)} is in the history${twin.completion!.serviceDate ? '' : ', and may be the same task'}. Record another service only if the task was done twice.`,
        action: 'Record another',
        cancel: 'Go back'
      })
      if (!agreed) return
    }
    const completion = toCompletion(values, context.info, context.periods)
    const title = chosen?.procedure.title ?? values.title.trim()
    const saved = await save.run(followers.along(operationIntent('recordService', {
      id,
      ...(chosen ? { definitionId: chosen.id, ...(values.forDate ? { fixedDate: values.forDate } : {}) } : {
        title: values.title.trim(), target: values.target!, category: values.category === 'none' ? null : (values.category as Category)
      }),
      ...(!chosen && values.assigneeId ? { assigneeId: values.assigneeId } : {}),
      completion
    }), values), {
      late({ result: r, missed }) {
        if (r.outcome === 'recorded') toast.success('Service recorded.')
        else toast.attention('Not recorded yet', <>{title} needs your decision first. <Anchor href={link('reviewConflict', { id: r.definitionId! })} inherit>Review and decide</Anchor></>)
        reportMissed(missed)
      }
    })
    if (!saved) return
    const { result, missed } = saved
    reportMissed(missed)
    if (completion.currency) rememberCurrency(completion.currency)
    draft.done()
    onSaved(
      result.outcome === 'recorded' ? { recorded: id } : { review: result.definitionId!, title },
      { documentIds: values.documentIds, performerId: values.documentIds.length ? values.performerId : null }
    )
  }

  const problem = useLoadProblem(NEEDED)
  if (problem) return <Panel flush><ErrorState {...problem} what="what this form needs" /></Panel>
  if (!schedules.data || !targets || !tasks.data) return <Panel><LoadingState rows={6} /></Panel>
  return (
    <SaveForm
      draft={draft} save={save} onSubmit={submit} onCancel={() => back(link('history'))} action="Record service" sticky
      fieldNames={{ ...SERVICE_FIELDS, 'target.id': 'target', fixedDate: 'forDate' }} blocked={context.loading || Boolean(chosen?.schedule.conflict)}
    >
      <Panel title="What was done">
        <Stack>
          <SegmentedControl
            fullWidth aria-label="Kind of service" value={v.kind}
            onChange={(kind) => set({ kind: kind as Values['kind'], meterId: null, reading: '', readingQuality: 'unknown', offsetId: null })}
            data={[{ value: 'schedule', label: 'Scheduled task' }, { value: 'other', label: 'Other task' }]}
          />
          {v.kind === 'schedule' ? (
            <>
              <SchedulePicker schedules={schedules.data} nameOf={nameOf} value={v.definitionId} error={form.errors.definitionId}
                onChange={(definitionId) => set({ definitionId, meterId: null, reading: '', readingQuality: 'unknown', offsetId: null, forDate: '', otherDate: false })} />
              {schedules.data.length === 0 && <Text c="dimmed">There are no schedules yet. Use Other task, or set up the equipment first.</Text>}
            </>
          ) : (
            <div className={classes.fields}>
              <TextInput label="Task done" placeholder="For example, replaced the raw water pump" {...form.getInputProps('title')} />
              <TargetPicker label="For" includeRetired value={v.target} onChange={(t) => set({ target: t })} error={form.errors.target} />
              <Select label="Category" allowDeselect={false} data={options(CATEGORY, [{ value: 'none', label: UNCLASSIFIED }])} value={v.category} onChange={(c) => set({ category: c ?? 'none' })} />
              <PartyPicker label="Assigned to" placeholder="Nobody" value={v.assigneeId} onChange={(assigneeId) => set({ assigneeId })} error={form.errors.assigneeId} />
            </div>
          )}
        </Stack>
      </Panel>
      {known && tasks.data && <Matches matches={matches} nameOf={nameOf} />}
      {review && chosen && (
        <Alert color="yellow" title="Review this schedule first" role="alert">
          <Stack gap="sm" align="flex-start">
            An earlier change affects its outstanding task. Decide what happens to that task before adding more service.
            <Button variant="default" component="a" href={link('reviewConflict', { id: chosen.id })}>Review</Button>
          </Stack>
        </Alert>
      )}
      <Panel title="Details">
        <Stack>
          {chosen && <Covered schedule={chosen} values={v} set={set} error={form.errors.forDate} />}
          <ServiceFields draft={draft as never} boundMeter={bound} context={context} followers={followers} />
        </Stack>
      </Panel>
    </SaveForm>
  )
}

function SchedulePicker({ schedules, nameOf, value, onChange, error }: {
  schedules: Schedule[]
  nameOf(target: TaskTarget): string
  value: string | null
  onChange(id: string | null): void
  error?: React.ReactNode
}) {
  const note = { active: null, suspended: 'Suspended', retired: 'Retired' }
  const listed = [...schedules]
    .sort((a, b) => Number(a.status === 'retired') - Number(b.status === 'retired') || a.procedure.title.localeCompare(b.procedure.title) || nameOf(a.target).localeCompare(nameOf(b.target)))
    .map((s) => ({ value: s.id, label: s.procedure.title, detail: [nameOf(s.target), note[s.status]].filter(Boolean).join(' · ') }))
  const target = schedules.find((s) => s.id === value)?.target
  return (
    <RecordPicker
      label="Schedule" options={listed} value={value} onChange={onChange} error={error}
      description={target ? `For ${nameOf(target)}. This service sets when it is next due.` : 'Search by task or equipment. The service then sets when it is next due.'}
    />
  )
}

/** Records that may already hold this service, before it is entered again. */
function Matches({ matches, nameOf }: { matches: Task[]; nameOf(target: TaskTarget): string }) {
  const [all, setAll] = useState(false)
  const shown = all ? matches : matches.slice(0, 5)
  return (
    <Panel title="Already in your records?" count={matches.length} flush>
      {matches.length === 0 ? (
        <EmptyState title="Nothing similar is recorded" />
      ) : (
        <>
          <Text c="dimmed" px="md" pb="xs">
            If one of these is the same task, add your documents there instead. Completing an outstanding task records the service
            there. Each opens in a new tab, so your entries stay here.
          </Text>
          <ul className={rows.list} style={{ borderTop: '1px solid var(--line)' }}>
            {shown.map((t) => (
              <li key={t.id}>
                <a href={t.completion ? link('service', { id: t.id }) : link('task', { id: t.id })} target="_blank" rel="noopener" className={rows.row}>
                  <span className={rows.title}>{t.title}</span>
                  <span className={rows.target}>{nameOf(t.target)}</span>
                  <span className={rows.marks}>
                    {t.completion ? (
                      <>
                        <span>Done <DateText date={t.completion.serviceDate} quality={t.completion.dateQuality} /></span>
                        {t.completion.reading && t.completion.reading.quality !== 'unknown' && <span><ServiceReading reading={t.completion.reading} /></span>}
                        {t.documentIds.length > 0 && <span>{t.documentIds.length} {t.documentIds.length === 1 ? 'document' : 'documents'}</span>}
                      </>
                    ) : (
                      <span>{STATE[t.state]}</span>
                    )}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {shown.length < matches.length && <Button variant="subtle" onClick={() => setAll(true)}>Show all {matches.length}</Button>}
        </>
      )}
    </Panel>
  )
}

/**
 * For fixed dates, early work could belong to either side, so the owner can say
 * (D37). The date itself is kept, because the schedule's next one can change
 * while this is open.
 */
function Covered({ schedule, values, set, error }: { schedule: Schedule; values: Values; set(change: Partial<Values>): void; error?: React.ReactNode }) {
  const { calendar } = schedule.procedure
  const next = schedule.schedule.nextFixedDate
  if (!calendar || calendar.kind === 'elapsed' || !next) return null
  const { forDate, otherDate } = values
  const passed = !otherDate && forDate !== '' && forDate !== next
  return (
    <div className={classes.fields}>
      <Select
        label="Scheduled date it was for" placeholder="Not sure" clearable value={otherDate ? 'other' : forDate || null}
        onChange={(c) => set(c === 'other' ? { otherDate: true, forDate: '' } : { otherDate: false, forDate: c ?? '' })}
        description={forDate || otherDate ? undefined : `If you leave this out, service on or after ${formatDate(next)} counts for that date.`}
        data={[...(passed ? [{ value: forDate, label: formatDate(forDate) }] : []), { value: next, label: formatDate(next) }, { value: 'other', label: 'Another date' }]}
        error={otherDate ? undefined : error}
      />
      {otherDate && (
        <TextInput type="date" label="Scheduled date" value={forDate} onChange={(e) => set({ forDate: e.currentTarget.value })} error={error} />
      )}
      {passed && (
        <Alert color="yellow" title="The next scheduled date changed" role="alert">
          It is now {formatDate(next)}. This service still counts for {formatDate(forDate)}, as you chose. Check the history first, in case someone else has just recorded it.
        </Alert>
      )}
    </div>
  )
}
