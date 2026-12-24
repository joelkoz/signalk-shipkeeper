import { IconAlertCircle, IconCircleCheck, IconEye } from '@tabler/icons-react'
import type { Incident } from '../../api/types'
import { useVessel } from '../../app/vessel-day'
import { targetValue, useTargets } from '../../components/names'
import labels from '../../components/labels.module.css'
import { formatDate, formatInstant } from '../../lib/dates'
import { CERTAINTY, INCIDENT_STATUS } from '../../lib/words'

const ICON = { open: IconAlertCircle, watching: IconEye, closed: IconCircleCheck }
const COLOR = { open: 'var(--status-overdue)', watching: 'var(--status-due)', closed: undefined }
export function IncidentStatus({ status }: { status: Incident['status'] }) {
  const Icon = ICON[status]
  return (
    <span className={labels.label} style={{ color: COLOR[status] }}>
      <Icon size={18} stroke={1.9} aria-hidden />
      {INCIDENT_STATUS[status]}
    </span>
  )
}

/** When it began: the moment if that is known, or else the day. */
export function Started({ incident: { startedOn, startedAt } }: { incident: Pick<Incident, 'startedOn' | 'startedAt'> }) {
  const vessel = useVessel()
  if (startedAt) return <>{vessel ? formatInstant(startedAt, vessel.timeZone) : '…'}</>
  return <>{startedOn ? formatDate(startedOn) : 'Date unknown'}</>
}

/** "Suspected: worn shaft seal" */
export const causeText = ({ causeCertainty, cause }: Pick<Incident, 'causeCertainty' | 'cause'>) => (cause ? `${CERTAINTY[causeCertainty]}: ${cause}` : 'Cause unknown')

/** The names of everything involved, sorted. Undefined until loaded. */
export function useInvolved(targets: Incident['targets']) {
  const all = useTargets()
  return all && targets.map((t) => ({ target: t, name: all.find((x) => x.value === targetValue(t))?.name ?? 'Something since removed' })).sort((a, b) => a.name.localeCompare(b.name))
}
