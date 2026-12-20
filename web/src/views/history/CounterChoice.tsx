import { Radio, Stack } from '@mantine/core'
import type { ReactNode } from 'react'
import { formatDate } from '../../lib/dates'
import { type DisplayUnit, formatAmount } from '../../lib/units'
import type { Period } from './service-values'

const COUNTER = { original: 'Original counter', adjustment: 'After the adjustment', reset: 'After the reset', replacement: 'Replacement counter' }
const span = ({ from, through }: Period) =>
  from && through ? `, ${formatDate(from)} to ${formatDate(through)}` : from ? `, from ${formatDate(from)}` : through ? `, until ${formatDate(through)}` : ''

/** Asks which counter showed a reading, when its date fits more than one (D66). */
export function CounterChoice({ periods, dated, unit, value, onChange, error }: {
  periods: Period[]
  /** Whether the service has a date at all. */
  dated: boolean
  unit: DisplayUnit
  value: string | null
  onChange(id: string): void
  error?: ReactNode
}) {
  return (
    <Radio.Group
      label="Which counter showed this reading?"
      description={dated ? 'The meter was changed around this date.' : 'The meter was changed, and the date is unknown.'}
      value={value} onChange={onChange} error={error}
    >
      <Stack gap={0} mt="xs">
        {periods.map((p) => (
          <Radio key={p.id} value={p.id} label={`${COUNTER[p.kind]}${span(p)}${p.offset ? ` (adds ${formatAmount(p.offset, unit)})` : ''}`} />
        ))}
      </Stack>
    </Radio.Group>
  )
}
