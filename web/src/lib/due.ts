// Says when work is due in words (D67). The physical reading comes first,
// because that is what the owner can compare with the counter.
import type { DueEvaluation, DuePoints, Meter, Quality, TaskDeadline } from '../api/types'
import { deadlineText, formatDate } from './dates'
import { type DisplayUnit, formatAmount } from './units'

export type AnyDue = DuePoints | TaskDeadline | null
export interface MeterView {
  meter: Pick<Meter, 'displayName' | 'currentOffset'>
  unit: DisplayUnit
}

export interface DueLine {
  /** "Due at 250 h (2,700 h cumulative)" or "Due 5 Dec 2026". */
  due: string
  /** "100 h remaining", "Due now", "5 h overdue", "remaining usage unknown" or "in 3 days". */
  remaining: string
  estimated: boolean
}

export const isEstimated = (quality: Quality | null | undefined) => quality === 'estimated'

export function usageLine(
  usage: number,
  evaluation: Pick<DueEvaluation, 'physicalDue' | 'remainingUsage'>,
  { meter, unit }: MeterView,
  quality?: Quality | null
): DueLine {
  const cumulative = formatAmount(usage, unit)
  const { physicalDue, remainingUsage } = evaluation
  const due =
    physicalDue === null
      ? `Due at ${cumulative} cumulative`
      : meter.currentOffset === 0
        ? `Due at ${formatAmount(physicalDue, unit)}`
        : `Due at ${formatAmount(physicalDue, unit)} (${cumulative} cumulative)`
  return { due, remaining: remainingText(remainingUsage, unit), estimated: isEstimated(quality) }
}

export function remainingText(remaining: number | null, unit: DisplayUnit): string {
  if (remaining === null) return 'remaining usage unknown'
  if (remaining === 0) return 'Due now'
  return remaining > 0 ? `${atLeastShown(remaining, unit)} remaining` : `${atLeastShown(-remaining, unit)} overdue`
}
/** A small amount must not round to "0 h overdue". */
function atLeastShown(amount: number, unit: DisplayUnit): string {
  const smallest = unit.toStored(10 ** -unit.decimals)
  return amount < smallest / 2 ? `under ${formatAmount(smallest, unit)}` : formatAmount(amount, unit)
}

export const dateLine = (date: string, today: string, quality?: Quality | null): DueLine => ({
  due: `Due ${formatDate(date)}`,
  remaining: deadlineText(date, today),
  estimated: isEstimated(quality)
})

/**
 * Due points on their own, without how they compare with now. For showing two
 * sets side by side, or saying what changed.
 */
export function duePoints(due: AnyDue, today: string, view: MeterView | null): { text: string; estimated: boolean }[] {
  if (!due) return []
  const points: { text: string; estimated: boolean }[] = []
  if (due.dueNowAt) points.push({ text: 'Due now', estimated: false })
  if (due.date) points.push({ text: dateLine(due.date, today).due, estimated: isEstimated(due.dateQuality) })
  if (due.usage != null && view) {
    const physical = due.usage - view.meter.currentOffset
    const { due: text } = usageLine(due.usage, { physicalDue: physical < 0 ? null : physical, remainingUsage: null }, view)
    points.push({ text, estimated: isEstimated(due.usageQuality) })
  }
  return points
}

/** What matters about it now, in a few words for a narrow row (D126): "14 h overdue", "Due now", "In 2 days". Null without a deadline. */
export function dueBriefly(due: AnyDue, evaluation: DueEvaluation, today: string, meter: MeterView | null): string | null {
  if (evaluation.status === 'uncertain') return 'Uncertain'
  if (due?.dueNowAt) return 'Due now'
  const words = dueLines(due, evaluation, today, meter).map((line) => line.remaining)
  // A date that is still to come does not matter once the hours have run out.
  const late = words.filter((w) => w.endsWith('overdue'))
  const now = words.filter((w) => /^due (now|today)$/i.test(w))
  const said = (late.length ? late : now.length ? now : words).join(' · ')
  return said ? said[0]!.toUpperCase() + said.slice(1) : null
}

/** Every line for a set of due points. Empty means there is no deadline. */
export function dueLines(due: AnyDue, evaluation: DueEvaluation | null, today: string, meter: MeterView | null): DueLine[] {
  if (!due) return []
  const lines: DueLine[] = []
  if (due.dueNowAt) lines.push({ due: 'Due now', remaining: 'as you chose when setting this up', estimated: false })
  if (due.date) lines.push(dateLine(due.date, today, due.dateQuality))
  if (due.usage != null && meter) {
    lines.push(usageLine(due.usage, evaluation ?? { physicalDue: null, remainingUsage: null }, meter, due.usageQuality))
  }
  return lines
}
