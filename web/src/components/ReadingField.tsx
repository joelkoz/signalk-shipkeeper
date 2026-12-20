import { SegmentedControl, Text, TextInput } from '@mantine/core'
import type { ReactNode } from 'react'
import type { Quality } from '../api/types'
import { unclear } from '../lib/numbers'
import { formatAmount, parseAmount } from '../lib/units'
import classes from './ReadingField.module.css'
import type { MeterInfo } from './useMeters'

/**
 * The number on the counter, with cumulative usage worked out beside it (D66).
 * The text is in display units. The cumulative value is only a preview and is
 * never sent.
 */
export function ReadingField(props: {
  info: MeterInfo
  value: string
  onChange(text: string): void
  label?: string
  description?: ReactNode
  error?: ReactNode
  /** The offset in effect when the reading was taken. Null when that is unclear, so no total is shown. */
  offset?: number | null
}) {
  const { info, value, onChange, label = 'Meter reading', description, error } = props
  const offset = props.offset === undefined ? info.meter.currentOffset : props.offset
  const stored = parseAmount(value, info.unit)
  const cumulative = stored === null || Number.isNaN(stored) || offset === null ? null : stored + offset
  return (
    <div className={classes.field}>
      <TextInput
        className={classes.input}
        label={label}
        description={description}
        // Said at once, since a number that could mean two things is not used either way.
        error={unclear(value) ?? error}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        inputMode={info.unit.decimals ? 'decimal' : 'numeric'}
        autoComplete="off"
        rightSection={<Text c="dimmed">{info.unit.symbol}</Text>}
        rightSectionWidth={info.unit.symbol.length > 3 ? 72 : 48}
        rightSectionPointerEvents="none"
      />
      <output className={classes.total}>
        <Text size="sm" c="dimmed">
          Cumulative usage
        </Text>
        <Text className="numbers">{cumulative === null ? '—' : formatAmount(cumulative, info.unit)}</Text>
      </output>
    </div>
  )
}

/** Chooses between an actual reading, an owner's estimate and no reading (D15). */
export function ReadingQuality({ value, onChange }: { value: Quality; onChange(value: Quality): void }) {
  return (
    <SegmentedControl
      fullWidth
      aria-label="How well the reading is known"
      value={value}
      onChange={(v) => onChange(v as Quality)}
      data={[
        { value: 'actual', label: 'Actual' },
        { value: 'estimated', label: 'Estimate' },
        { value: 'unknown', label: 'Unknown' }
      ]}
    />
  )
}

/** A reading as text: the counter first, then the total when they differ. */
export function ReadingText({ info, physical, cumulative }: { info: MeterInfo; physical: number | null; cumulative: number | null }) {
  if (physical === null && cumulative === null) return <>No reading</>
  const shown = physical === null ? null : formatAmount(physical, info.unit)
  const total = cumulative === null || cumulative === physical ? null : `${formatAmount(cumulative, info.unit)} cumulative`
  return <span className="numbers">{shown && total ? `${shown} (${total})` : (shown ?? total)}</span>
}
