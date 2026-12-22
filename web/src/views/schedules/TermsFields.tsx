import type { MeterInfo } from '../../components/useMeters'
import { Select, TextInput, Textarea } from '@mantine/core'
import type { Draft } from '../../components/useDraft'
import classes from './Schedules.module.css'
import { type TermValues, unitFor } from './terms'

export const QUANTITY: Record<string, string> = {
  runtime: 'Running hours', distance: 'Distance', cycles: 'Cycles', volume: 'Volume', custom: 'Something else'
}

/** What is to be done and how often (D12, D37). */
export function TermsFields<V extends TermValues>({ draft, meter, reminder = false }: {
  draft: Draft<V>
  /** The meter that counts the usage, if one is chosen. Its unit applies to what it measures. */
  meter?: MeterInfo | null
  /** A reminder to read a meter comes back a set time after each reading, and in no other way (D87). */
  reminder?: boolean
}) {
  const { form } = draft as unknown as Draft<TermValues>
  const v = form.getValues()
  const shown = unitFor(v, meter)
  const named = meter?.meter.quantity.kind === 'custom'
  return (
    <>
      <TextInput label="Task to be done" description="Such as Change engine oil." required {...form.getInputProps('title')} />
      <Textarea label="Instructions" autosize minRows={2} {...form.getInputProps('description')} />
      <Select
        label="Repeats by date"
        allowDeselect={false}
        disabled={reminder}
        description={reminder ? 'A reminder to read a meter counts from the last reading.' : undefined}
        data={[
          { value: 'none', label: 'Not by date' },
          { value: 'elapsed', label: 'A set time after each service' },
          { value: 'fixedMonthly', label: 'The same day every month' },
          { value: 'fixedAnnual', label: 'The same date every year' }
        ]}
        {...form.getInputProps('calendarKind')}
      />
      {v.calendarKind === 'elapsed' && (
        <div className={classes.pair}>
          <TextInput label="Every" inputMode="numeric" autoComplete="off" required {...form.getInputProps('calendarInterval')} />
          <Select
            label="Period"
            allowDeselect={false}
            data={[
              { value: 'day', label: 'Days' },
              { value: 'week', label: 'Weeks' },
              { value: 'month', label: 'Months' },
              { value: 'year', label: 'Years' }
            ]}
            {...form.getInputProps('calendarUnit')}
          />
        </div>
      )}
      {(v.calendarKind === 'fixedMonthly' || v.calendarKind === 'fixedAnnual') && (
        <TextInput
          type="date"
          label="First date"
          required
          description={v.calendarKind === 'fixedMonthly' ? 'In shorter months, the last day is used.' : undefined}
          {...form.getInputProps('firstDate')}
        />
      )}
      {!reminder && <Select
        label="Repeats by usage"
        allowDeselect={false}
        data={[{ value: 'none', label: 'Not by usage' }, ...Object.entries(QUANTITY).map(([value, label]) => ({ value, label }))]}
        {...form.getInputProps('usageKind')}
      />}
      {v.usageKind === 'custom' && (
        <div className={classes.pair}>
          <TextInput label="What is measured" required disabled={named} description={named ? 'Set by the meter.' : undefined} {...form.getInputProps('usageName')} />
          <TextInput label="Unit" required disabled={named} description={named ? 'Set by the meter.' : undefined} {...form.getInputProps('usageUnit')} />
        </div>
      )}
      {shown && (
        <TextInput
          label={v.calendarKind === 'none' ? 'Every' : 'Or every'}
          inputMode={shown.decimals ? 'decimal' : 'numeric'}
          autoComplete="off"
          required
          rightSection={<span>{shown.symbol}</span>}
          rightSectionWidth={72}
          rightSectionPointerEvents="none"
          description={v.calendarKind === 'none' ? undefined : 'Whichever comes first.'}
          {...form.getInputProps('usageInterval')}
        />
      )}
    </>
  )
}
