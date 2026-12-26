// Every fixed value as text with a matching mark. Color never carries the
// meaning alone.
import {
  IconAlertOctagon, IconAlertTriangle, IconArrowUp, IconCalendar, IconCircleDashed, IconClock, IconHelpCircle
} from '@tabler/icons-react'
import type { ReactNode } from 'react'
import type { Priority, Severity, WorkStatus } from '../api/types'
import { PRIORITY, SEVERITY, STATUS } from '../lib/words'
import classes from './labels.module.css'

const STATUS_ICON = {
  overdue: IconAlertOctagon, due: IconClock, uncertain: IconHelpCircle, upcoming: IconCalendar, undated: IconCircleDashed
}
export function StatusLabel({ status, children }: { status: WorkStatus; children?: ReactNode }) {
  const Icon = STATUS_ICON[status]
  return (
    <span className={classes.label} style={{ color: `var(--status-${status})` }}>
      <Icon size={18} stroke={1.9} aria-hidden />
      {children ?? STATUS[status]}
    </span>
  )
}

/** Nothing for an unassessed task unless `always` is set. */
export function SeverityLabel({ severity, always = false }: { severity: Severity | null; always?: boolean }) {
  if (severity === null) return always ? <span className={classes.quiet}>Unassessed</span> : null
  const strong = severity === 'critical' || severity === 'major'
  return (
    <span className={classes.label} data-strong={strong || undefined} style={severity === 'critical' ? { color: 'var(--status-overdue)' } : undefined}>
      {strong && <IconAlertTriangle size={18} stroke={1.9} aria-hidden />}
      {SEVERITY[severity]}
    </span>
  )
}

/** Nothing for normal priority unless `always` is set. */
export function PriorityLabel({ priority, always = false }: { priority: Priority; always?: boolean }) {
  if (!always && (priority === 'normal' || priority === 'low')) return null
  const strong = priority === 'urgent' || priority === 'high'
  return (
    <span className={classes.label} data-strong={strong || undefined}>
      {strong && <IconArrowUp size={18} stroke={1.9} aria-hidden />}
      {PRIORITY[priority]}
    </span>
  )
}

/** A small neutral note beside a value, such as "Stale" or "Context only". */
export const Tag = ({ children }: { children: ReactNode }) => <span className={classes.tag}>{children}</span>
