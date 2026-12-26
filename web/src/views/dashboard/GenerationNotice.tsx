import { Alert, Anchor, Button, Group, Stack, Text } from '@mantine/core'
import { explain } from '../../api/errors'
import { useOperation } from '../../api/queries'
import type { GenerationStatus } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { SaveNotice } from '../../components/SaveNotice'
import { useBackToButton } from '../../components/SectionAction'
import { formatMoment } from '../../lib/dates'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { reportRun, useCheck } from '../settings/useCheck'
import { READING, nextText } from '../settings/words'

/** Warns when automatic tasks failed (D72, D73), and says when they are off. */
export function GenerationNotice({ ready }: { ready: number | undefined }) {
  const { data } = useOperation('getGenerationStatus', {})
  const vessel = useVessel()
  if (!data || !vessel) return null
  if (data.failure) return <Failed status={data} failure={data.failure} />
  if (data.settings.enabled) return null
  return (
    <Alert color="gray" title="Automatic tasks are off" mb="md" role="status">
      Upcoming maintenance still shows here, but no tasks are created by themselves{ready ? ', even for what is already due' : ''}.{' '}
      <Anchor href={link('settings')} inherit>
        Open Settings
      </Anchor>
    </Alert>
  )
}

function Failed({ status, failure }: { status: GenerationStatus; failure: NonNullable<GenerationStatus['failure']> }) {
  const vessel = useVessel()!
  const { canWrite } = useSession()
  const offline = useOffline()
  const { save, failed, reading, busy, ...check } = useCheck(status, { previews: false })
  const { button, back } = useBackToButton()
  async function runNow() {
    const run = await check.runNow()
    // A failure stays in this notice.
    if (run?.outcome === 'succeeded') reportRun(run, status.settings.enabled)
    back()
  }
  return (
    <Alert color="red" title="Task generation failed" mb="md" role="alert">
      <Stack gap="sm">
        <Text>
          {formatMoment(failure.failedAt, vessel)}. {failure.message} Outstanding tasks may be incomplete.{' '}
          {nextText(status, (instant) => formatMoment(instant, vessel))}
        </Text>
        {reading && <Text role="status">{READING}</Text>}
        <SaveNotice save={save} />
        {failed && <Text role="status"><strong>{failed.title}</strong> {explain(failed.error)}</Text>}
        <Group>
          {canWrite && (
            <Button ref={button} variant="default" onClick={() => void runNow()} loading={busy} disabled={offline}>
              Run now
            </Button>
          )}
          <Button variant="default" component="a" href={link('settings', { show: 'runs' })}>
            See past runs
          </Button>
        </Group>
      </Stack>
    </Alert>
  )
}
