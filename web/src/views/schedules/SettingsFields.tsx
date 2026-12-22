import { Select, TextInput } from '@mantine/core'
import type { FormErrors } from '@mantine/form'
import type { Category, Priority, Schedule, Severity, TaskTarget } from '../../api/types'
import { ExplainedSelect } from '../../components/Explained'
import { field } from '../../components/field'
import { MeterPicker } from '../../components/pickers'
import type { Draft } from '../../components/useDraft'
import { numberProblem } from '../../lib/numbers'
import { type DisplayUnit, amountText, parseDecimal } from '../../lib/units'
import { CATEGORY, PRIORITY, SEVERITY, UNASSESSED, UNCLASSIFIED, options } from '../../lib/words'
import classes from './Schedules.module.css'

export interface SettingValues extends Record<string, unknown> {
  meterId: string | null
  readingMeterId: string | null
  calendarLeadDays: string
  usageLead: string
  category: string
  severity: string
  priority: string
}
export const settingsOf = (s: Schedule | null, unit: DisplayUnit | null): SettingValues => ({
  meterId: s?.meterId ?? null,
  readingMeterId: s?.readingMeterId ?? null,
  calendarLeadDays: s?.calendarLeadDays ? String(s.calendarLeadDays) : '',
  usageLead: s?.usageLead && unit ? amountText(s.usageLead, unit) : '',
  category: s?.category ?? (s ? 'none' : 'maintenance'),
  severity: s?.severity ?? 'none',
  priority: s?.priority ?? 'normal'
})
export function checkSettings(v: SettingValues): FormErrors {
  const errors: FormErrors = {}
  const days = parseDecimal(v.calendarLeadDays)
  if (days !== null && !(Number.isInteger(days) && days >= 0)) errors.calendarLeadDays = numberProblem(v.calendarLeadDays) ?? 'Enter whole days'
  const lead = parseDecimal(v.usageLead)
  if (lead !== null && !(lead >= 0)) errors.usageLead = numberProblem(v.usageLead) ?? 'Enter zero or more'
  return errors
}
/** Leads only count for the intervals a schedule has. */
export function toSettings(v: SettingValues, has: { calendar: boolean; usage: boolean }, usageLead: number | null) {
  return {
    meterId: has.usage ? v.meterId : null,
    readingMeterId: v.readingMeterId,
    calendarLeadDays: has.calendar ? (parseDecimal(v.calendarLeadDays) ?? 0) : 0,
    usageLead: has.usage ? (usageLead ?? 0) : 0,
    category: v.category === 'none' ? null : (v.category as Category),
    severity: v.severity === 'none' ? null : (v.severity as Severity),
    priority: v.priority as Priority
  }
}

/** What belongs to one schedule, wherever its terms come from: its meter, early notice and defaults. */
export function SettingsFields<V extends SettingValues>({ draft, has, unit, quantity, meterLocked = false, ruleMeter, target, reminder = false }: {
  draft: Draft<V>
  has: { calendar: boolean; usage: boolean }
  unit: DisplayUnit | null
  /** What the meter must measure. Blanks in an owner-defined quantity match any. */
  quantity?: { kind: string; unit?: string; name?: string | null }
  meterLocked?: boolean
  /** The meter its equipment has for this, which it takes when none is chosen (D84). */
  ruleMeter?: { id: string; displayName: string }
  /** What the work is for, whose meters are offered first. */
  target: TaskTarget | null
  /** All it asks for is a reading, so its meter stays (D87). */
  reminder?: boolean
}) {
  const { form } = draft as unknown as Draft<SettingValues>
  return (
    <>
      {has.usage && (
        <MeterPicker
          label="Meter"
          quantity={quantity}
          disabled={meterLocked}
          // With a meter of its equipment, "none" would only be taken back.
          clearable={!ruleMeter}
          {...(ruleMeter ? { placeholder: `${ruleMeter.displayName}, its equipment’s` } : {})}
          description={
            meterLocked
              ? 'Finish or cancel the open task to change the meter.'
              : ruleMeter
                ? 'Its equipment’s meter, unless you choose another.'
                : 'Where the usage is read.'
          }
          {...field(form, 'meterId')}
        />
      )}
      {(has.calendar || has.usage) && (
        <div className={classes.pair}>
          {has.calendar && (
            <TextInput
              label="Days of notice" inputMode="numeric" autoComplete="off" placeholder="0" description="Create the task this many days before it is due."
              {...form.getInputProps('calendarLeadDays')}
            />
          )}
          {has.usage && unit && (
            <TextInput
              label="Usage notice" inputMode={unit.decimals ? 'decimal' : 'numeric'} autoComplete="off" placeholder="0" description="Create the task this much usage before it is due."
              rightSection={<span>{unit.symbol}</span>} rightSectionWidth={72} rightSectionPointerEvents="none" {...form.getInputProps('usageLead')}
            />
          )}
        </div>
      )}
      <MeterPicker
        label="Meter to read" placeholder="None" first={target} disabled={reminder} clearable={!reminder}
        description={reminder ? 'This schedule is a reminder to read it.' : 'Completing the task then asks for its reading. It does not change when the task is due.'}
        {...field(form, 'readingMeterId')}
      />
      <div className={classes.pair}>
        <Select label="Category" allowDeselect={false} data={options(CATEGORY, [{ value: 'none', label: UNCLASSIFIED }])} {...form.getInputProps('category')} />
        <ExplainedSelect topic="Priority" allowDeselect={false} data={options(PRIORITY)} {...form.getInputProps('priority')} />
        <ExplainedSelect topic="Severity" allowDeselect={false} data={options(SEVERITY, [{ value: 'none', label: UNASSESSED }])} {...form.getInputProps('severity')} />
      </div>
    </>
  )
}
