import { Input, SegmentedControl, Stack, Text, TextInput } from '@mantine/core'
import { type ReactNode, useId } from 'react'
import { useVessel } from '../app/vessel-day'
import type { Quality } from '../api/types'
import { formatDate } from '../lib/dates'
import { Tag } from './labels'

export interface DatedValue {
  date: string
  quality: Quality
}

/**
 * A service date with how well it is known (D42). Unknown leaves the date out
 * instead of guessing. The date is the vessel's calendar date.
 */
export function DateWithQuality(props: {
  label: string
  value: DatedValue
  onChange(value: DatedValue): void
  error?: ReactNode
  /** Leave out where an unknown date makes no sense. */
  allowUnknown?: boolean
  /** Shows how well it is known elsewhere, as a `DateQuality`. */
  dateOnly?: boolean
}) {
  const { label, value, onChange, error, allowUnknown = true, dateOnly = false } = props
  const vessel = useVessel()
  const id = useId()
  return (
    <Stack gap={4}>
      <Input.Label htmlFor={value.quality === 'unknown' ? undefined : id} size="md">
        {label}
      </Input.Label>
      {!dateOnly && <DateQuality label={label} value={value} onChange={onChange} allowUnknown={allowUnknown} />}
      {value.quality === 'unknown' ? (
        <Input.Wrapper error={error}>
          <Text c="dimmed">No date will be recorded.</Text>
        </Input.Wrapper>
      ) : (
        <TextInput
          id={id}
          type="date"
          aria-label={label}
          value={value.date}
          max={vessel?.today}
          onChange={(event) => onChange({ ...value, date: event.currentTarget.value })}
          error={error}
          description={vessel?.differs ? `Today aboard is ${formatDate(vessel.today)} (${vessel.timeZone}).` : undefined}
        />
      )}
    </Stack>
  )
}

/** Whether a date is exact, an estimate or unknown. */
export function DateQuality({ label, value, onChange, allowUnknown = true }: { label: string; value: DatedValue; onChange(value: DatedValue): void; allowUnknown?: boolean }) {
  return (
    <SegmentedControl
      aria-label={`How well the ${label.toLowerCase()} is known`}
      fullWidth
      value={value.quality}
      onChange={(quality) => onChange({ date: value.date, quality: quality as Quality })}
      data={[
        { value: 'actual', label: 'Exact date' },
        { value: 'estimated', label: 'Estimate' },
        ...(allowUnknown ? [{ value: 'unknown', label: 'Unknown' }] : [])
      ]}
    />
  )
}

/** A recorded date: "5 Dec 2026", with a mark when it is estimated, or "Date unknown". */
export function DateText({ date, quality }: { date: string | null; quality?: Quality }) {
  if (!date) return <>Date unknown</>
  return (
    <>
      {formatDate(date)}
      {quality === 'estimated' && (
        <>
          {' '}
          <Tag>Estimated</Tag>
        </>
      )}
    </>
  )
}
