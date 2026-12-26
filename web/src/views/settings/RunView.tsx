import { Anchor, Stack } from '@mantine/core'
import { ApiError } from '../../api/errors'
import { useOperation } from '../../api/queries'
import { link, useRoute } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { Facts } from '../../components/Facts'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { EmptyState, QueryState } from '../../components/states'
import { formatInstant } from '../../lib/dates'
import { RunResult } from './RunResult'
import classes from './Settings.module.css'
import { countsText, outcomeText, triggerText } from './words'

export default function RunView() {
  const { params } = useRoute('generationRun')
  const run = useOperation('getGenerationRun', { runId: params.id })
  const vessel = useVessel()
  const at = (instant: string) => vessel && formatInstant(instant, vessel.timeZone)
  const back = { label: 'Past runs', href: link('settings', { show: 'runs' }) }
  if (run.error instanceof ApiError && run.error.code === 'notFound') {
    return (
      <div className={classes.page}>
        <PageHeader title="Past run" back={back} />
        <Panel flush>
          <EmptyState title="This run is no longer kept">Run summaries expire after the time set in Settings, under Past runs. Any tasks it created are still there.</EmptyState>
        </Panel>
      </div>
    )
  }
  return (
    <div className={classes.page}>
      <PageHeader title={run.data ? triggerText(run.data) : 'Past run'} subtitle={run.data && at(run.data.startedAt)} back={back} />
      <QueryState query={run} what="this run">
        {(data) => (
          <Stack>
            <Panel>
              <Facts
                items={[
                  ['Outcome', outcomeText(data)],
                  ['Finished', data.finishedAt && at(data.finishedAt)],
                  ['Schedules', countsText(data)],
                  ['What went wrong', data.error],
                  ['First failure', data.originRunId && <Anchor href={link('generationRun', { id: data.originRunId })} inherit>Open the run it retries</Anchor>]
                ]}
              />
            </Panel>
            <RunResult details={data.details ?? []} />
          </Stack>
        )}
      </QueryState>
    </div>
  )
}
