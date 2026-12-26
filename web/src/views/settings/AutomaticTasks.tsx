import { Alert, Anchor, Button, Group, Modal, Stack, Switch, Text } from '@mantine/core'
import { useRef, useState } from 'react'
import { explain } from '../../api/errors'
import { useOperation } from '../../api/queries'
import type { GenerationRun, GenerationStatus, Result } from '../../api/types'
import { useLayout } from '../../app/layout'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { Panel } from '../../components/Panel'
import { SaveNotice } from '../../components/SaveNotice'
import { useBackToButton } from '../../components/SectionAction'
import { formatInstant, formatMoment } from '../../lib/dates'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { PastRuns } from './PastRuns'
import { RaisePriority } from './RaisePriority'
import { RunResult } from './RunResult'
import classes from './Settings.module.css'
import { useCheck } from './useCheck'
import { READING, countsText, nextText, outcomeText, pendingText } from './words'

type Shown = { kind: 'preview'; result: Result<'previewGeneration'> } | { kind: 'run'; result: GenerationRun }

/** "12:05 AM", in the way this device writes times. */
const clock = (time: string) => new Intl.DateTimeFormat(undefined, { timeStyle: 'short', timeZone: 'UTC' }).format(new Date(`2000-01-01T${time}:00Z`))

/** The switch, checking by hand, an unresolved failure, and what earlier checks did (D36, D69, D70, D71, D72, D73, D124). */
export function AutomaticTasks({ status }: { status: GenerationStatus }) {
  const { settings, lastSuccessAt } = status
  const { enabled } = settings
  const { canWrite } = useSession()
  const offline = useOffline()
  const vessel = useVessel()
  const { save, failed, doing, reading, busy, ...check } = useCheck(status, { previews: true })
  const [shown, setShown] = useState<Shown | null>(null)
  const { button, back } = useBackToButton<HTMLButtonElement | HTMLInputElement>()

  /** What was used is off meanwhile and loses the keyboard, which goes back there at the end or once the result is closed. */
  async function start(used: HTMLButtonElement | HTMLInputElement, work: () => Promise<Shown | null>) {
    button.current = used
    const result = await work()
    if (result) setShown(result)
    else back()
  }
  const asRun = (result: GenerationRun | null): Shown | null => result && { kind: 'run', result }

  return (
    <Panel title="Automatic tasks">
      <Stack>
        <Failure status={status} />
        <div className={classes.switch}>
          <div>
            <Text fw={600}>Create tasks automatically</Text>
            <Text c="dimmed">
              {enabled
                ? `Schedules are checked every night at ${clock(settings.nightlyTime)} (${settings.serverTimeZone}), after reading the meters connected to Signal K. They are also checked when a reading or record is entered.`
                : `The meters connected to Signal K are read every night either way. The schedules are checked, and tasks created from them, only when someone chooses Run now. Turn this on to have that done right away, and then every night at ${clock(settings.nightlyTime)} (${settings.serverTimeZone}).`}
            </Text>
          </div>
          <Switch
            size="lg" label={enabled ? 'On' : 'Off'} aria-label="Create tasks automatically" checked={enabled} disabled={!canWrite || offline || busy}
            onChange={(e) => {
              const on = e.currentTarget.checked
              void start(e.currentTarget, async () => asRun(await check.turn(on)))
            }}
          />
        </div>
        <Text>Last successful check: {vessel && (lastSuccessAt ? formatMoment(lastSuccessAt, vessel) : 'never')}</Text>
        <div>
          <Group>
            <Button
              variant="default" loading={doing === 'preview'} disabled={offline || busy}
              onClick={(e) => void start(e.currentTarget, async () => {
                const result = await check.preview()
                return result && { kind: 'preview', result }
              })}
            >
              Preview
            </Button>
            {canWrite && (
              <Button loading={doing === 'run'} disabled={offline || busy} aria-describedby="run-note" onClick={(e) => void start(e.currentTarget, async () => asRun(await check.runNow()))}>
                Run now
              </Button>
            )}
          </Group>
          <Text c="dimmed" mt="xs" id="run-note" role="status">
            {reading
              ? READING
              : `Preview shows what would happen and changes nothing.${!canWrite ? '' : enabled ? ' Run now reads the meters connected to Signal K first.' : ' Run now reads the meters connected to Signal K, then creates the tasks that are due now' + (settings.raisePriorityAfterDays === null ? '' : ' and raises serious ones that are long overdue') + '. Automatic tasks stay off.'}`}
          </Text>
        </div>
        <SaveNotice save={save} />
        {failed && <Alert color="red" title={failed.title} role="alert">{explain(failed.error)}</Alert>}
        <RaisePriority settings={settings} />
        <PastRuns settings={settings} />
      </Stack>
      <Checked
        shown={shown} automatic={enabled}
        onClose={() => {
          back()
          setShown(null)
        }}
      />
    </Panel>
  )
}

/** What a preview or a run found, over the page. */
function Checked({ shown, automatic, onClose }: { shown: Shown | null; automatic: boolean; onClose(): void }) {
  const compact = useLayout() === 'compact'
  const vessel = useVessel()
  // Still there while the dialog fades.
  const last = useRef(shown)
  if (shown) last.current = shown
  const { kind, result } = last.current ?? {}
  const preview = kind === 'preview'
  return (
    <Modal opened={shown !== null} onClose={onClose} title={preview ? 'Preview' : 'Result'} size="60rem" fullScreen={compact} closeButtonProps={{ 'aria-label': 'Close', size: 44 }}>
      {result && vessel && (
        <Stack>
          <Alert color={preview ? 'gray' : (result as GenerationRun).outcome === 'succeeded' ? 'teal' : 'red'} title={preview ? 'Preview only. Nothing was changed.' : outcomeText(result as GenerationRun)} role="status">
            Checked {formatMoment('evaluatedAt' in result ? result.evaluatedAt : result.startedAt, vessel)}. {!preview && countsText(result)}
            {'metersPending' in result && result.metersPending && <div>{pendingText(automatic)}</div>}
          </Alert>
          <RunResult details={result.details ?? []} preview={preview} />
        </Stack>
      )}
    </Modal>
  )
}

/** Stays until a successful check covers what failed, even after the run itself has expired (D72, D73). */
function Failure({ status }: { status: GenerationStatus }) {
  const { failure } = status
  const vessel = useVessel()
  const run = useOperation('getGenerationRun', { runId: failure?.runId ?? '' }, { enabled: failure !== null })
  if (!failure || !vessel) return null
  return (
    <Alert color="red" title="Task generation failed" role="alert">
      <Stack gap="xs">
        <div>{formatInstant(failure.failedAt, vessel.timeZone)}. {failure.message} Outstanding tasks may be incomplete.</div>
        <div>{nextText(status, (at) => formatMoment(at, vessel)) ?? 'No automatic retry is planned before the next check.'}</div>
        {run.data && <Anchor href={link('generationRun', { id: failure.runId })} inherit>See the failed run</Anchor>}
      </Stack>
    </Alert>
  )
}
