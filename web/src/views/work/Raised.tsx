import { Text } from '@mantine/core'
import type { TaskItem } from '../../api/types'
import { useVessel } from '../../app/vessel-day'
import { dateIn, daysText, formatDate } from '../../lib/dates'
import { PRIORITY } from '../../lib/words'

/** Says that this priority was nobody's choice, as long as nobody has changed it since (D125). */
export function Raised({ raised }: { raised: TaskItem['task']['priorityRaised'] }) {
  const vessel = useVessel()
  if (!raised || !vessel) return null
  return (
    <Text c="dimmed" size="sm">
      ShipKeeper raised it from {PRIORITY.normal} on {formatDate(dateIn(raised.at, vessel.timeZone))}, because it was overdue for more than {daysText(raised.afterDays)}.
    </Text>
  )
}
