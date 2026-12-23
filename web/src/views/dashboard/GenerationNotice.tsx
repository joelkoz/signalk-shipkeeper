import { Alert, Anchor, Button, Group, Stack, Text } from '@mantine/core'
import { useOperation } from '../../api/queries'
import type { GenerationRun, GenerationStatus } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { SaveNotice } from '../../components/SaveNotice'
import { toast } from '../../components/toast'
import { useSave } from '../../components/useSave'
import { formatMoment } from '../../lib/dates'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { runIntent } from '../settings/intents'
import { PENDING, READING } from '../settings/words'

const RETRIES = 3

/** "Retry 2 of 3 at 12:35 AM", or null when no retry applies. */
export function retryText(retry: GenerationStatus['retry'], at: (instant: string) => string): string | null {
  if (!retry) return null
  if (retry.nextRetryAt === null || retry.nextAttempt === null) return 'Automatic retries are used up.'
  return `Retry ${retry.nextAttempt} of ${RETRIES} at ${at(retry.nextRetryAt)}.`
}

/** Briefly says how a run ended, where its result is not shown. `before` is what else the same change did. */
export function reportRun({ outcome, metersPending }: GenerationRun, before = '') {
  if (outcome === 'succeeded') toast.success([before, 'Every schedule was checked.', metersPending && PENDING].filter(Boolean).join(' '))
  else toast.attention('Some schedules could not be checked', [before, 'Open Settings, then Automatic tasks, for details.'].filter(Boolean).join(' '))
}

/** Warns when automatic tasks failed (D72, D73), and says when they are off. */
export function GenerationNotice({ ready }: { ready: number | undefined }) {
  const { data } = useOperation('getGenerationStatus', {})
  const vessel = useVessel()
  const { canWrite } = useSession()
  const offline = useOffline()
  const save = useSave()
  if (!data || !vessel) return null
  const { failure, retry, settings } = data

  async function runNow() {
    const run = await save.run(runIntent(), { late: reportRun })
    // A failure stays in this notice.
    if (run?.outcome === 'succeeded') reportRun(run)
  }
  if (failure) {
    return (
      <Alert color="red" title="Task generation failed" mb="md" role="alert">
        <Stack gap="sm">
          <Text>
            {formatMoment(failure.failedAt, vessel)}. {failure.message} Outstanding tasks may be incomplete.{' '}
            {retryText(retry, (instant) => formatMoment(instant, vessel))}
          </Text>
          {save.busy && <Text role="status">{READING}</Text>}
          <SaveNotice save={save} />
          <Group>
            {canWrite && settings.enabled && (
              <Button variant="default" onClick={() => void runNow()} loading={save.busy} disabled={offline}>
                Run now
              </Button>
            )}
            <Button variant="default" component="a" href={link('generation')}>
              See past runs
            </Button>
          </Group>
        </Stack>
      </Alert>
    )
  }
  if (settings.enabled) return null
  return (
    <Alert color="gray" title="Automatic tasks are off" mb="md" role="status">
      Upcoming maintenance still shows here, but no tasks are created{ready ? ', even for what is already due' : ''}.{' '}
      <Anchor href={link('generation')} inherit>
        Open the setting
      </Anchor>
    </Alert>
  )
}
