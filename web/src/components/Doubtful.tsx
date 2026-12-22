import { Text } from '@mantine/core'
import { amountText, formatAmount } from '../lib/units'
import type { CurrentReading } from './useCurrentReadings'
import type { MeterInfo } from './useMeters'

/** Signal K shows a number that cannot follow the last reading, so it was not filled in (D88). */
export function Doubtful({ current, info: { meter, unit } }: { current: CurrentReading | undefined; info: MeterInfo }) {
  if (!current?.needsReview || current.source === 'stored' || current.physicalReading === null || meter.reviewPending) return null
  // A difference that the screen rounds away is nothing to check.
  if (meter.physicalReading !== null && amountText(current.physicalReading, unit) === amountText(meter.physicalReading, unit)) return null
  return <Text>Signal K shows {formatAmount(current.physicalReading, unit)} now, which does not follow from the last reading. Check the counter.</Text>
}
