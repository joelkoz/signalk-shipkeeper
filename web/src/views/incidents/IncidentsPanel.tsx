import { Button } from '@mantine/core'
import { useState } from 'react'
import { useRecords } from '../../api/queries'
import type { Incident, QueryFor } from '../../api/types'
import { link, navigate } from '../../app/router'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { QueryProblem, QueryState } from '../../components/states'
import { useSession } from '../../session/session'
import equipment from '../equipment/Equipment.module.css'
import { byUrgency } from './form'
import { IncidentRow } from './IncidentRow'
import { LogIncident } from './LogIncident'

const SHOWN = 5
/** The incidents of a unit or place, or those a task belongs to. */
export function IncidentsPanel({ query, none, all, target, hideEmpty = false, fold }: {
  query: QueryFor<'shipkeeperIncidents'>
  none?: string
  /** The whole list, filtered to these. */
  all?: string
  /** What a new one is about. Without it, none can be logged here. */
  target?: Incident['targets'][number]
  hideEmpty?: boolean
  /** Lets people close it, as in `Panel`. */
  fold?: string
}) {
  const incidents = useRecords('shipkeeperIncidents', query)
  const { canWrite } = useSession()
  const [logging, setLogging] = useState(false)
  const list = incidents.data && [...incidents.data].sort(byUrgency)
  if (hideEmpty && !incidents.error && !list?.length) return null
  return (
    <>
      <Panel
        title="Incidents" count={list?.length} href={list?.length ? all : undefined} flush
        fold={fold} problem={<QueryProblem query={incidents} what="the incidents" />}
        actions={canWrite && target && <Button variant="subtle" px="xs" onClick={() => setLogging(true)} aria-label="Log incident">Log</Button>}
      >
        <QueryState query={incidents} what="the incidents">
          {() =>
            list!.length === 0 ? (
              <p className={equipment.none}>{none}</p>
            ) : (
              <>
                <ul className={rows.list} aria-label="Incidents">
                  {list!.slice(0, SHOWN).map((i) => <li key={i.id}><IncidentRow incident={i} href={link('incident', { id: i.id })} /></li>)}
                </ul>
                {all && list!.length > SHOWN && <a className={equipment.more} href={all}>See all {list!.length}</a>}
              </>
            )
          }
        </QueryState>
      </Panel>
      {logging && target && <LogIncident targets={[target]} onClose={() => setLogging(false)} onLogged={(id) => (setLogging(false), navigate(link('incident', { id })))} />}
    </>
  )
}
