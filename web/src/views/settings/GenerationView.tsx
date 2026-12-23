import { Alert, Anchor, Button, Group, NumberInput, Stack, Switch, Text } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { call, serverNow } from '../../api/client'
import { explain } from '../../api/errors'
import { useGrowing } from '../../api/growing'
import { useOperation } from '../../api/queries'
import type { GenerationRun, GenerationStatus, Result } from '../../api/types'
import { currentPath, link, listPlace } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { useConfirm } from '../../components/confirm'
import { GrowingList, entry } from '../../components/GrowingList'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { EmptyState, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { formatInstant, formatMoment } from '../../lib/dates'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { reportRun, retryText } from '../dashboard/GenerationNotice'
import { runIntent, settingsIntent } from './intents'
import { RunResult } from './RunResult'
import classes from './Settings.module.css'
import { PENDING, READING, countsText, outcomeText, triggerText } from './words'

const ON = 'Automatic tasks are on.'
type Preview = Result<'previewGeneration'>
type Shown = { kind: 'preview'; result: Preview } | { kind: 'run'; result: GenerationRun }

/** Automatic tasks: the switch, checking by hand, failures and past runs (D36, D69 to D73). */
export default function GenerationView() {
  const status = useOperation('getGenerationStatus', {})
  return (
    <div className={classes.page}>
      <PageHeader title="Automatic tasks" back={{ label: 'Settings', href: link('settings') }} />
      <QueryState query={status} what="the settings">
        {(data) => (
          <Stack>
            <Control status={data} />
            <Retention settings={data.settings} />
            <Runs />
          </Stack>
        )}
      </QueryState>
    </div>
  )
}

/** "12:05 AM", in the way this device writes times. */
const clock = (time: string) => new Intl.DateTimeFormat(undefined, { timeStyle: 'short', timeZone: 'UTC' }).format(new Date(`2000-01-01T${time}:00Z`))

function Control({ status }: { status: GenerationStatus }) {
  const { settings, lastSuccessAt } = status
  const { canWrite } = useSession()
  const offline = useOffline()
  const vessel = useVessel()
  const confirm = useConfirm()
  const save = useSave()
  const [shown, setShown] = useState<Shown | null>(null)
  const [looking, setLooking] = useState(false)
  /** What waits for the meters. */
  const [reading, setReading] = useState<'run' | 'switch' | null>(null)
  const [failed, setFailed] = useState<{ title: string; error: unknown } | null>(null)
  // It says that automatic tasks are off, which another device can change.
  useEffect(() => setFailed(null), [settings.enabled])
  /** Aborted when this page goes away, even if the person is back on a new one by then. */
  const gone = useRef(new AbortController())
  useEffect(() => {
    const mine = (gone.current = new AbortController())
    return () => mine.abort()
  }, [])
  const busy = save.busy || looking || reading !== null

  /** For what nobody has to know the end of, so trying again is harmless. */
  async function attempt<R>(title: string, work: () => Promise<R>): Promise<R | null> {
    setFailed(null)
    try {
      return await work()
    } catch (error) {
      setFailed({ title, error })
      return null
    }
  }
  async function preview(): Promise<Preview | null> {
    setLooking(true)
    const result = await attempt('Could not preview', () => call('previewGeneration', {}))
    setLooking(false)
    return result
  }
  async function showPreview() {
    const result = await preview()
    if (result) setShown({ kind: 'preview', result })
  }
  async function runNow() {
    setReading('run')
    const result = await save.run(runIntent(), { late: reportRun })
    setReading(null)
    if (result) setShown({ kind: 'run', result })
  }
  /** Reads the meters before it counts, so that the numbers are those of the run that follows (D36, D70). */
  async function confirmed(): Promise<boolean> {
    const started = currentPath()
    const { signal } = gone.current
    const left = () => signal.aborted || currentPath() !== started
    setReading('switch')
    const read = await attempt('Could not read the meters. Automatic tasks are still off.', () => call('readMeters', {}))
    const expected = read && (await preview())
    setReading(null)
    // A question on another page would be about something they are no longer looking at.
    if (left()) toast.attention('Automatic tasks are still off', 'You left before you confirmed that they should be turned on.')
    if (!read || !expected || left()) return false
    const now = expected.createdCount + expected.reactivatedCount
    return confirm({
      title: 'Turn on automatic tasks?',
      body: (
        <Stack gap="sm">
          <div>Do this once you have entered the past service you know about. Every schedule is checked right away, then each night.</div>
          <div>
            <strong>{now === 0 ? 'No tasks are due now' : `${now} ${now === 1 ? 'task is' : 'tasks are'} created now`}</strong>
            {expected.skippedCount > 0 && `, and ${expected.skippedCount} ${expected.skippedCount === 1 ? 'schedule is' : 'schedules are'} skipped`}.{expected.skippedCount > 0 && ' Preview says why.'}
          </div>
          {read.metersPending && <div>Some meters have not been read yet, so more work may be due. Its schedules are checked if a new reading arrives.</div>}
        </Stack>
      ),
      action: 'Turn on'
    }, signal)
  }
  async function change(enabled: boolean) {
    if (enabled && !(await confirmed())) return
    if (enabled) setReading('switch')
    const saved = await save.run(settingsIntent(settings.revision, { enabled }), enabled ? { late: ({ run }) => (run ? reportRun(run, ON) : toast.success(ON)) } : {})
    setReading(null)
    if (!saved) return
    toast.success(enabled ? ON : 'Automatic tasks are off. Existing tasks stay.')
    setShown(saved.run ? { kind: 'run', result: saved.run } : null)
  }

  return (
    <>
      <Failure status={status} />
      <Panel>
        <Stack>
          <div className={classes.switch}>
            <div>
              <Text fw={600}>Create tasks automatically</Text>
              <Text c="dimmed">
                {settings.enabled
                  ? `Schedules are checked every night at ${clock(settings.nightlyTime)} (${settings.serverTimeZone}), after reading the meters connected to Signal K. They are also checked when a reading or record is entered.`
                  : `Upcoming maintenance still shows, but nothing is added to the task list. Turning it on reads the meters connected to Signal K and checks every schedule. After that, they are checked every night at ${clock(settings.nightlyTime)} (${settings.serverTimeZone}).`}
              </Text>
            </div>
            <Switch size="lg" label={settings.enabled ? 'On' : 'Off'} aria-label="Create tasks automatically" checked={settings.enabled} disabled={!canWrite || offline || busy} onChange={(e) => void change(e.currentTarget.checked)} />
          </div>
          <Text>Last successful check: {vessel && (lastSuccessAt ? formatMoment(lastSuccessAt, vessel) : 'never')}</Text>
          <div>
            <Group>
              <Button variant="default" onClick={() => void showPreview()} loading={looking} disabled={offline || busy}>Preview</Button>
              {canWrite && <Button onClick={() => void runNow()} loading={reading === 'run'} disabled={offline || busy || !settings.enabled} aria-describedby="run-note">Run now</Button>}
            </Group>
            <Text c="dimmed" mt="xs" id="run-note" role="status">
              {reading
                ? READING
                : `Preview shows what would happen and changes nothing.${!canWrite ? '' : settings.enabled ? ' Run now reads the meters connected to Signal K first.' : ' Run now works once automatic tasks are on.'}`}
            </Text>
          </div>
          <SaveNotice save={save} />
          {failed && <Alert color="red" title={failed.title} role="alert">{explain(failed.error)}</Alert>}
        </Stack>
      </Panel>
      {shown && vessel && (
        <Stack gap="sm" role="region" aria-label={shown.kind === 'preview' ? 'Preview' : 'Result'}>
          <Alert color={shown.kind === 'preview' ? 'gray' : shown.result.outcome === 'succeeded' ? 'teal' : 'red'} title={shown.kind === 'preview' ? 'Preview only. Nothing was changed.' : outcomeText(shown.result)} role="status">
            Checked {formatMoment(shown.kind === 'preview' ? shown.result.evaluatedAt : shown.result.startedAt, vessel)}. {shown.kind === 'run' && countsText(shown.result)}
            {shown.kind === 'run' && shown.result.metersPending && <div>{PENDING}</div>}
          </Alert>
          <RunResult details={shown.result.details ?? []} preview={shown.kind === 'preview'} />
          <div><Button variant="default" onClick={() => setShown(null)}>Close {shown.kind === 'preview' ? 'preview' : 'result'}</Button></div>
        </Stack>
      )}
    </>
  )
}

/** Stays until a successful check covers what failed, even after the run itself has expired (D72, D73). */
function Failure({ status: { failure, retry } }: { status: GenerationStatus }) {
  const vessel = useVessel()
  const run = useOperation('getGenerationRun', { runId: failure?.runId ?? '' }, { enabled: failure !== null })
  if (!failure || !vessel) return null
  return (
    <Alert color="red" title="Task generation failed" role="alert">
      <Stack gap="xs">
        <div>{formatInstant(failure.failedAt, vessel.timeZone)}. {failure.message} Outstanding tasks may be incomplete.</div>
        <div>{retryText(retry, (at) => formatMoment(at, vessel)) ?? 'No automatic retry is planned before the next check.'}</div>
        {run.data && <Anchor href={link('generationRun', { id: failure.runId })} inherit>See the failed run</Anchor>}
      </Stack>
    </Alert>
  )
}

/** The most the server gives in one answer. */
const LARGEST = 200
const RUNS = 'runs'
const idOf = (run: Result<'listGenerationRuns'>['items'][number]) => run.id
/** Every run that is kept. It loads as the page is scrolled, so nothing comes after it. */
function Runs() {
  const list = useGrowing('listGenerationRuns', {}, idOf, () => listPlace(RUNS)?.count, { largest: LARGEST })
  const vessel = useVessel()
  return (
    <Panel title="Past runs" count={list.query.data?.total} flush>
      <QueryState query={list.query} what="past runs">
        {({ items }) =>
          items.length === 0 ? (
            <EmptyState title="No runs are kept">Each check is listed here. Previews are not.</EmptyState>
          ) : (
            <GrowingList list={list} listed={RUNS} what="runs">
              <ul className={rows.list}>
                {items.map((r) => (
                  <li key={r.id} {...entry(r.id)}>
                    <a href={link('generationRun', { id: r.id })} className={rows.row}>
                      <span className={rows.title}>{triggerText(r)}</span>
                      <span className={rows.target}>{vessel && formatInstant(r.startedAt, vessel.timeZone)}</span>
                      <span className={rows.marks}>
                        <span className={r.outcome === 'failed' || r.outcome === 'partial' ? classes.failed : undefined}>{outcomeText(r)}</span>
                        <span>{countsText(r)}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </GrowingList>
          )
        }
      </QueryState>
    </Panel>
  )
}

/** How long run summaries are kept, and which a shorter time would delete (D71). */
function Retention({ settings }: { settings: GenerationStatus['settings'] }) {
  const { canWrite } = useSession()
  const save = useSave()
  const draft = useDraft<{ retentionDays: number | string }>({
    values: { retentionDays: settings.retentionDays },
    revision: settings.revision,
    validate: (v) => (Number.isInteger(v.retentionDays) && (v.retentionDays as number) > 0 ? {} : { retentionDays: 'Enter a whole number of days, 1 or more' })
  })
  const days = draft.form.values.retentionDays
  const shorter = typeof days === 'number' && days >= 1 && days < settings.retentionDays
  const runs = useOperation('listGenerationRuns', { page: 1, pageSize: 200 }, { enabled: shorter })
  const cutoff = serverNow().getTime() - (typeof days === 'number' ? days : 0) * 86_400_000
  const old = runs.data?.items.filter((r) => r.finishedAt !== null && Date.parse(r.finishedAt) < cutoff).length
  const more = runs.data && runs.data.total > runs.data.items.length
  const changed = days !== settings.retentionDays
  async function submit(v: { retentionDays: number | string }) {
    if (await save.run(settingsIntent(draft.revision, { retentionDays: Number(v.retentionDays) }))) toast.success(`Runs are kept for ${v.retentionDays} days.`)
  }
  const note = 'Only these summaries expire. Tasks, service history and meter readings are kept.'
  if (!canWrite) return <Panel title="How long to keep runs"><Text>{settings.retentionDays} days. {note}</Text></Panel>
  return (
    <Panel title="How long to keep runs">
      <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => draft.form.reset()} action="Save" blocked={!changed || (shorter && old === undefined && !runs.error)}>
        <NumberInput label="Days" size="md" maw={200} min={1} allowDecimal={false} allowNegative={false} {...draft.form.getInputProps('retentionDays')} />
        <Text c="dimmed">{note}</Text>
        {shorter && runs.error && <Alert color="yellow" role="alert">Could not count the runs this deletes. {explain(runs.error)}</Alert>}
        {shorter && !runs.error && old !== undefined && (
          <Alert color="yellow" role="status">
            {old === 0
              ? more ? `The newest ${runs.data!.items.length} runs stay. Saving deletes any others older than ${days} ${days === 1 ? 'day' : 'days'}.` : 'No runs are older than that yet. Later ones expire sooner.'
              : `Saving deletes ${more ? 'at least ' : ''}${old} ${old === 1 ? 'run' : 'runs'} older than ${days} ${days === 1 ? 'day' : 'days'}.`}
          </Alert>
        )}
      </SaveForm>
    </Panel>
  )
}
