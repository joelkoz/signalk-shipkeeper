import type { DueEvaluation } from '../api/types'
import { useVessel } from '../app/vessel-day'
import { formatMoment } from '../lib/dates'
import { type AnyDue, dueLines } from '../lib/due'
import { Tag } from './labels'
import classes from './DueText.module.css'
import { useMeters } from './useMeters'

/**
 * When work is due, the same way everywhere: the reading on the counter, the
 * cumulative threshold if it differs, and what remains (D67). A date and a
 * reading get a line each.
 */
export function DueText({ due, evaluation }: { due: AnyDue; evaluation: DueEvaluation }) {
  const vessel = useVessel()
  const meters = useMeters()
  if (!vessel || (due?.meterId && !meters)) return null
  const meter = (due?.meterId && meters?.get(due.meterId)) || null
  const lines = dueLines(due, evaluation, vessel.today, meter)
  if (!lines.length) return <span className={classes.none}>No due date</span>
  const observed = evaluation.stale && evaluation.observedAt ? formatMoment(evaluation.observedAt, vessel) : null
  return (
    <span className={classes.lines}>
      {lines.map((line) => (
        <span key={line.due} className={classes.line}>
          {line.due}
          {line.remaining.toLowerCase() !== line.due.toLowerCase() && <> · {line.remaining}</>}
          {line.estimated && (
            <>
              {' '}
              <Tag>Estimated</Tag>
            </>
          )}
        </span>
      ))}
      {observed && due?.usage != null && (
        <span className={classes.line}>
          <Tag>Old reading</Tag> from {observed}
        </span>
      )}
      {evaluation.missedCount > 0 && (
        <span className={classes.line}>
          {evaluation.missedCount} more {evaluation.missedCount === 1 ? 'date' : 'dates'} missed since
        </span>
      )}
    </span>
  )
}
