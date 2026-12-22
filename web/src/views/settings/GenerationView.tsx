import { Alert, Anchor, Button, Group, NumberInput, Stack, Switch, Text } from '@mantine/core'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { call, serverNow } from '../../api/client'
import { explain } from '../../api/errors'
import { useOperation } from '../../api/queries'
import type { GenerationRun, GenerationStatus, Result } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { useConfirm } from '../../components/confirm'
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
import { retryText } from '../dashboard/GenerationNotice'
import { runIntent, settingsIntent } from './intents'
import { RunResult } from './RunResult'
import classes from './Settings.module.css'
import { countsText, outcomeText, triggerText } from './words'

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
            <Runs />
            <Retention settings={data.settings} />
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
  const [error, setError] = useState<unknown>(null)
  const busy = save.busy || looking

  async function preview(): Promise<Preview | null> {
    setLooking(true)
    setError(null)
    try {
      return await call('previewGeneration', {})
    } catch (problem) {
      setError(problem)
      return null
    } finally {
      setLooking(false)
    }
  }
  async function showPreview() {
    const result = await preview()
    if (result) setShown({ kind: 'preview', result })
  }
  async function runNow() {
    const result = await save.run(runIntent())
    if (result) setShown({ kind: 'run', result })
  }
  async function change(enabled: boolean) {
    if (enabled) {
      const expected = await preview()
      if (!expected) return
      const now = expected.createdCount + expected.reactivatedCount
      const agreed = await confirm({
        title: 'Turn on automatic tasks?',
        body: (
          <Stack gap="sm">
            <div>Do this once you have entered the past service you know about. Every schedule is checked right away, then each night.</div>
            <div>
              <strong>{now === 0 ? 'No tasks are due now' : `${now} ${now === 1 ? 'task is' : 'tasks are'} created now`}</strong>
              {expected.skippedCount > 0 && `, and ${expected.skippedCount} ${expected.skippedCount === 1 ? 'schedule is' : 'schedules are'} skipped`}.{expected.skippedCount > 0 && ' Preview says why.'}
            </div>
          </Stack>
        ),
        action: 'Turn on'
      })
      if (!agreed) return
    }
    const saved = await save.run(settingsIntent(settings.revision, { enabled }))
    if (!saved) return
    toast.success(enabled ? 'Automatic tasks are on.' : 'Automatic tasks are off. Existing tasks stay.')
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
                  : `Upcoming maintenance still shows, but nothing is added to the task list. When on, schedules are checked every night at ${clock(settings.nightlyTime)} (${settings.serverTimeZone}).`}
              </Text>
            </div>
            <Switch size="lg" label={settings.enabled ? 'On' : 'Off'} aria-label="Create tasks automatically" checked={settings.enabled} disabled={!canWrite || offline || busy} onChange={(e) => void change(e.currentTarget.checked)} />
          </div>
          <Text>Last successful check: {vessel && (lastSuccessAt ? formatMoment(lastSuccessAt, vessel) : 'never')}</Text>
          <div>
            <Group>
              <Button variant="default" onClick={() => void showPreview()} loading={looking} disabled={offline || busy}>Preview</Button>
              {canWrite && <Button onClick={() => void runNow()} loading={save.busy} disabled={offline || busy || !settings.enabled} aria-describedby="run-note">Run now</Button>}
            </Group>
            <Text c="dimmed" mt="xs" id="run-note">
              Preview shows what would happen and changes nothing.{canWrite && !settings.enabled && ' Run now works once automatic tasks are on.'}
            </Text>
          </div>
          <SaveNotice save={save} />
          {error !== null && <Alert color="red" title="Could not preview" role="alert">{explain(error)}</Alert>}
        </Stack>
      </Panel>
      {shown && vessel && (
        <Stack gap="sm" role="region" aria-label={shown.kind === 'preview' ? 'Preview' : 'Result'}>
          <Alert color={shown.kind === 'preview' ? 'gray' : shown.result.outcome === 'succeeded' ? 'teal' : 'red'} title={shown.kind === 'preview' ? 'Preview only. Nothing was changed.' : outcomeText(shown.result)} role="status">
            Checked {formatMoment(shown.kind === 'preview' ? shown.result.evaluatedAt : shown.result.startedAt, vessel)}. {shown.kind === 'run' && countsText(shown.result)}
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

const PAGE = 10
function Runs() {
  const [page, setPage] = useState(1)
  const runs = useOperation('listGenerationRuns', { page, pageSize: PAGE })
  const client = useQueryClient()
  const vessel = useVessel()
  // Shortening how long runs are kept can leave fewer pages than the one shown.
  const last = runs.data ? Math.max(1, Math.ceil(runs.data.total / PAGE)) : page
  useEffect(() => {
    if (page <= last) return
    // The pages read before still count the runs that have gone.
    void client.invalidateQueries({ queryKey: ['op', 'listGenerationRuns'], refetchType: 'none' })
    setPage(last)
  }, [client, page, last])
  return (
    <Panel title="Past runs" count={runs.data?.total} flush>
      <QueryState query={runs} what="past runs">
        {(data) => {
          const pages = Math.max(1, Math.ceil(data.total / PAGE))
          if (!data.total) return <EmptyState title="No runs are kept">Each check is listed here. Previews are not.</EmptyState>
          return (
            <>
              <ul className={rows.list}>
                {data.items.map((r) => (
                  <li key={r.id}>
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
              {pages > 1 && (
                <Group justify="space-between" p="md" style={{ borderTop: '1px solid var(--line)' }}>
                  <Button variant="default" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button>
                  <Text>Page {page} of {pages}</Text>
                  <Button variant="default" disabled={page >= pages} onClick={() => setPage(page + 1)}>Older</Button>
                </Group>
              )}
            </>
          )
        }}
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
