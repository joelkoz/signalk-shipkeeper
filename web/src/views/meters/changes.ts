import type { MeterInfo } from '../../components/useMeters'
import { formatAmount } from '../../lib/units'

/** What else about a meter matters to a form. Readings that only tick along do not. */
export const meterChanges = ({ meter: a }: MeterInfo, { meter: b, unit }: MeterInfo): string[] => [
  ...(a.currentOffset === b.currentOffset ? [] : [`Its offset is now ${formatAmount(b.currentOffset, unit)}.`]),
  ...(a.sourceMode === b.sourceMode && a.path === b.path ? [] : ['Where its readings come from was changed.']),
  ...(a.displayName === b.displayName ? [] : [`It is now called ${b.displayName}.`])
]
/** The same, as what to compare. */
export const meterFacts = ({ meter: { revision, currentOffset, sourceMode, path, displayName } }: MeterInfo) => ({ revision, currentOffset, sourceMode, path, displayName })
