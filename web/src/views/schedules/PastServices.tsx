import type { ReactNode } from 'react'
import { useRecords } from '../../api/queries'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { QueryProblem, QueryState } from '../../components/states'
import { ServiceRow } from '../equipment/ServiceRow'
import classes from './Schedules.module.css'

/** What was done for a schedule, on its own page and on those of its tasks. */
export function PastServices({ scheduleId, fold, actions }: { scheduleId: string; fold: string; actions?: ReactNode }) {
  const services = useRecords('shipkeeperTasks', { definitionId: scheduleId, state: 'completed' })
  const past = [...(services.data ?? [])].sort((a, b) =>
    (b.completion?.serviceDate ?? '').localeCompare(a.completion?.serviceDate ?? '') || (b.completion?.recordedAt ?? '').localeCompare(a.completion?.recordedAt ?? '')
  )
  return (
    <Panel title="Past services" count={services.data?.length} flush fold={fold} problem={<QueryProblem query={services} what="past services" />} actions={actions}>
      <QueryState query={services} what="past services">
        {() =>
          past.length ? <ul className={rows.list}>{past.map((t) => <li key={t.id}><ServiceRow task={t} /></li>)}</ul> : <p className={classes.none}>None recorded.</p>
        }
      </QueryState>
    </Panel>
  )
}
