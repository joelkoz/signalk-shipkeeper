// Reminders to read a meter by hand. Each is an ordinary schedule, which any
// newer reading of the meter completes as well (D87).
import { Alert, Select, Text, TextInput } from '@mantine/core'
import type { FormErrors, UseFormReturnType } from '@mantine/form'
import { useState } from 'react'
import { useOperation, useRecords } from '../../api/queries'
import type { Meter, Schedule } from '../../api/types'
import { link } from '../../app/router'
import { DueText } from '../../components/DueText'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { SectionAction } from '../../components/SectionAction'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { type Save, useSave } from '../../components/useSave'
import { numberProblem } from '../../lib/numbers'
import { termsText } from '../../lib/procedure'
import { parseDecimal } from '../../lib/units'
import { uuid } from '../../lib/uuid'
import classes from './Meters.module.css'

type Period = 'day' | 'week' | 'month' | 'year'
export interface ReminderValues extends Record<string, unknown> {
  every: string
  period: Period
}
/** Most counters are worth a look once a month. */
export const MONTHLY: ReminderValues = { every: '1', period: 'month' }

/** The reminders to read a meter. Undefined until the schedules are known. */
export function useReminders(meterId: string | undefined): Schedule[] | undefined {
  const { data } = useRecords('shipkeeperDefinitions')
  return data?.filter((s) => s.completedByReading && s.readingMeterId === meterId && s.status !== 'retired')
}

export function checkReminder(v: ReminderValues): FormErrors {
  const every = parseDecimal(v.every) ?? 0
  return Number.isInteger(every) && every > 0 && every < 100_000 ? {} : { every: numberProblem(v.every) ?? 'Enter a whole number' }
}

/** The schedule for it, on the equipment that the meter measures. */
const scheduleFor = (meter: Pick<Meter, 'id' | 'displayName' | 'componentId'>, v: ReminderValues) => ({
  revision: 0,
  target: { kind: 'component' as const, id: meter.componentId },
  ownProcedure: {
    title: `Read ${meter.displayName}`, description: null, usage: null, calendar: { kind: 'elapsed' as const, interval: parseDecimal(v.every)!, unit: v.period }
  },
  readingMeterId: meter.id,
  completedByReading: true
})
export const saveReminder = (save: Save, id: string, meter: Parameters<typeof scheduleFor>[0], v: ReminderValues) =>
  save.record('shipkeeperDefinitions', id, scheduleFor(meter, v))

export function ReminderFields<V extends ReminderValues>({ form }: { form: UseFormReturnType<V> }) {
  const { getInputProps } = form as unknown as UseFormReturnType<ReminderValues>
  return (
    <div className={classes.pair}>
      <TextInput label="Every" inputMode="numeric" autoComplete="off" required {...getInputProps('every')} />
      <Select
        label="Period" allowDeselect={false}
        data={[{ value: 'day', label: 'Days' }, { value: 'week', label: 'Weeks' }, { value: 'month', label: 'Months' }, { value: 'year', label: 'Years' }]}
        {...getInputProps('period')}
      />
    </div>
  )
}

/** Adds a reminder to a meter that is there already. */
export function ReminderForm({ meter, started, onSaved, onCancel }: {
  meter: Pick<Meter, 'id' | 'displayName' | 'componentId'>
  /** A reminder that was to be added with its meter. The meter was saved, and this is what is left to do. */
  started?: { id: string; values: ReminderValues; save: Save }
  onSaved(): void
  onCancel(): void
}) {
  const [id] = useState(() => started?.id ?? uuid())
  const own = useSave()
  const save = started?.save ?? own
  const draft = useDraft<ReminderValues>({ values: started?.values ?? MONTHLY, revision: 0, validate: checkReminder })
  return (
    <SaveForm
      draft={draft} save={save} action="Add reminder" cancelLabel={started ? 'Close' : 'Cancel'} onCancel={onCancel}
      fieldNames={{ 'ownProcedure.calendar.interval': 'every' }}
      onSubmit={async (v) => {
        if (!(await saveReminder(save, id, meter, v))) return
        draft.done()
        toast.success('Reminder added.')
        onSaved()
      }}
    >
      {started && <Alert color="yellow" title="The meter was saved, but not its reminder">Try adding the reminder again, or close this and add it later from the meter’s page.</Alert>}
      <Text>A task to read {meter.displayName} comes back this long after each reading. Any newer reading of it completes the task, wherever it is entered.</Text>
      <ReminderFields form={draft.form} />
    </SaveForm>
  )
}

/** On the meter's page: when to read it next, or the offer to be reminded. */
export function ReminderPanel({ reminders, onAdd }: { reminders: Schedule[]; onAdd?(): void }) {
  if (!reminders.length && !onAdd) return null
  return (
    <Panel
      title="Reminder to read it" count={reminders.length || undefined} flush={reminders.length > 0} fold={reminders.length > 0 ? 'meter/reminders' : undefined}
      // One is enough. It is changed on its own page.
      actions={!reminders.length && <SectionAction label="Add reminder" onClick={onAdd} />}
    >
      {reminders.length ? (
        <ul className={rows.list}>
          {reminders.map((s) => (
            <li key={s.id}>
              <a className={rows.row} href={link('schedule', { id: s.id })}>
                <span className={rows.title}>{s.procedure.title}</span>
                <span className={rows.target}>{termsText(s.procedure)}{s.status === 'suspended' && ' · Suspended'}</span>
                {s.status === 'active' && <Due id={s.id} />}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <Text c="dimmed">Nothing reminds you to read this meter.</Text>
      )}
    </Panel>
  )
}
function Due({ id }: { id: string }) {
  const { data } = useOperation('getForecast', { definitionId: id })
  return data ? <DueText due={data.due} evaluation={data} /> : null
}
