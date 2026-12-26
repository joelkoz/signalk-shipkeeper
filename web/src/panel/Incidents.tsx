import { Button } from '@mantine/core'
import { useState } from 'react'
import { useRecords } from '../api/queries'
import { EmptyState, QueryState } from '../components/states'
import { byActivity } from '../lib/activity'
import classes from './panel.module.css'
import { IncidentRow } from './rows'

/** What went wrong, with what was worked on last at the top (D126). Closed ones only when asked for, or found. */
export function Incidents({ search, onOpen, onClose, onNote }: { search: string; onOpen(id: string): void; onClose(id: string): void; onNote(id: string): void }) {
  const incidents = useRecords('shipkeeperIncidents', search ? { search } : {}, { keepPrevious: true })
  const [closed, setClosed] = useState(false)
  return (
    <QueryState query={incidents} what="the incidents" rows={4}>
      {(all) => {
        const shown = all.filter((i) => closed || search || i.status !== 'closed').sort(byActivity)
        const hidden = !search && all.some((i) => i.status === 'closed')
        return (
          <>
            {shown.length === 0 ? (
              <EmptyState title={search ? 'No incidents match' : all.length ? 'No open incidents' : 'No incidents yet'} />
            ) : (
              <ul className={classes.list} aria-label="Incidents">
                {shown.map((i) => <IncidentRow key={i.id} incident={i} onOpen={onOpen} onClose={onClose} onNote={onNote} />)}
              </ul>
            )}
            {hidden && (
              <div className={classes.foot}>
                <Button variant="subtle" onClick={() => setClosed(!closed)}>{closed ? 'Hide closed incidents' : 'Show closed incidents'}</Button>
              </div>
            )}
          </>
        )
      }}
    </QueryState>
  )
}
