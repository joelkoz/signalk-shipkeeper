// Due points in running text, worded as `lib/due` words them everywhere else.
import { Text } from '@mantine/core'
import type { DuePoints } from '../../api/types'
import { useVessel } from '../../app/vessel-day'
import { Tag } from '../../components/labels'
import { useMeters } from '../../components/useMeters'
import { type AnyDue, duePoints } from '../../lib/due'

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * Words each due point, such as "due at 250 h (2,700 h cumulative)", with the
 * counter's own number first (D67). Null until the meters are known.
 */
export function useDueWords(): (due: AnyDue) => string[] | null {
  const vessel = useVessel()
  const meters = useMeters()
  return (due) => {
    if (!due) return []
    if (!vessel || !meters) return null
    const meter = meters.get(due.meterId ?? '') ?? null
    const words = duePoints(due, vessel.today, meter).map((p) => lower(p.text) + (p.estimated ? ' (estimated)' : ''))
    return due.usage != null && !meter ? [...words, 'due at a reading on a meter that is no longer there'] : words
  }
}

/** After a label that already says it is about what is due: "At 250 h or Dec 5, 2026". `inline` goes on in the middle of a sentence. */
export function Points({ due, inline = false }: { due: DuePoints | null; inline?: boolean }) {
  const words = useDueWords()(due)
  if (!due) return <>No due date</>
  if (!words) return <>…</>
  const text = words.map((w) => w.replace(/^due /, '')).join(' or ') || 'not known yet'
  return <>{inline ? text : sentence(text)}</>
}

/** Due points on their own, where comparing them with today would mean nothing. */
export function DueAlone({ due }: { due: AnyDue }) {
  const vessel = useVessel()
  const meters = useMeters()
  const points = vessel ? duePoints(due, vessel.today, meters?.get(due?.meterId ?? '') ?? null) : []
  if (!points.length) return <Text>No due point</Text>
  return points.map(({ text, estimated }) => (
    <Text key={text} className="numbers">
      {text} {estimated && <Tag>Estimated</Tag>}
    </Text>
  ))
}
