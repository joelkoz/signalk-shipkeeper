import { Lookups } from '../../components/Lookups'
import { scheduleChanges, scheduleFacts } from './ScheduleDetail'
import { ChangedNotice, useAgreed, useOpened } from '../../components/useOpened'
import { useDialogClose } from '../../components/FormDialog'
import { Radio, Stack, Text, TextInput } from '@mantine/core'
import { useRecords } from '../../api/queries'
import type { Schedule } from '../../api/types'
import { DateWithQuality, type DatedValue } from '../../components/DateField'
import { SaveForm } from '../../components/SaveForm'
import { useDraft } from '../../components/useDraft'
import type { MeterInfo } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { numberProblem } from '../../lib/numbers'
import { amountText, parseAmount } from '../../lib/units'
import { meterChanges, meterFacts } from '../meters/changes'

type Choice = 'unresolved' | 'dueNow' | 'baseline'

/** Where a schedule starts when its history is missing (D14). It never records a service. */
export function StartingPoint({ schedule, onClose }: { schedule: Schedule; onClose(): void }) {
  return <Lookups>{(meters) => <Form schedule={schedule} meters={meters} onClose={onClose} />}</Lookups>
}

function Form({ schedule: latest, meters, onClose }: { schedule: Schedule; meters: Map<string, MeterInfo>; onClose(): void }) {
  // The offset decides whether to ask for the counter's number or for total usage, so it must not change under an entry.
  const opened = useOpened(
    { schedule: latest, info: meters.get(latest.meterId ?? '') },
    (a, b) => [...scheduleChanges(a.schedule, b.schedule), ...(a.info && b.info && a.schedule.meterId === b.schedule.meterId ? meterChanges(a.info, b.info) : [])],
    (v) => ({ ...scheduleFacts(v.schedule), meter: v.info && meterFacts(v.info) })
  )
  const { schedule, info } = opened.value
  const { initial } = schedule.schedule
  const { calendar, usage } = schedule.procedure
  const elapsed = calendar?.kind === 'elapsed'
  const metered = Boolean(usage && info)
  const save = useSave()
  const { data: past } = useRecords('shipkeeperTasks', { definitionId: schedule.id, state: 'completed' })
  // A reading from the meter it used before means nothing on this one.
  const stored = initial.meterId === schedule.meterId ? initial.cumulativeReading : null
  const before = stored !== null && info ? amountText(stored, info.unit) : ''
  const draft = useDraft({
    values: {
      choice: initial.choice as Choice,
      date: { date: initial.date ?? '', quality: initial.date ? initial.dateQuality : 'actual' } as DatedValue,
      reading: before,
      estimated: stored !== null && initial.usageQuality === 'estimated' ? 'estimated' : 'actual'
    },
    revision: schedule.revision,
    validate: (v) => {
      if (v.choice !== 'baseline') return {}
      const value = info ? parseAmount(v.reading, info.unit) : null
      const dated = elapsed && v.date.quality !== 'unknown' && v.date.date !== ''
      return {
        ...(value !== null && !(value >= 0) ? { reading: numberProblem(v.reading) ?? 'Enter zero or more' } : {}),
        ...(!dated && value === null ? { [metered ? 'reading' : 'date']: elapsed && metered ? 'Enter a date, a reading or both' : elapsed ? 'Enter a date' : 'Enter a reading' } : {})
      }
    }
  })
  const { form } = draft
  useAgreed(draft)
  const cancel = useDialogClose()
  const v = form.getValues()
  // After a counter change the number on it no longer says how much was used before.
  const physical = info?.meter.currentOffset === 0
  return (
    <SaveForm
      draft={draft}
      save={save}
      action="Save starting point"
      fieldNames={{ cumulativeReading: 'reading' }}
      blocked={opened.changes.length > 0}
      onCancel={cancel}
      onSubmit={async (values) => {
        const dated = elapsed && values.date.quality !== 'unknown' && values.date.date !== ''
        const amount = !info ? null : values.reading === before ? stored : parseAmount(values.reading, info.unit)
        const saved = await save.operation('setScheduleBaseline', {
          definitionId: schedule.id,
          expectedRevision: draft.revision,
          choice: values.choice,
          ...(values.choice === 'baseline'
            ? {
                ...(dated ? { date: values.date.date, dateQuality: values.date.quality as 'actual' | 'estimated' } : {}),
                ...(metered && amount !== null ? { cumulativeReading: amount, usageQuality: values.estimated as 'actual' | 'estimated' } : {})
              }
            : {})
        })
        if (!saved) return
        draft.done()
        onClose()
      }}
    >
      <Text>Use this when you don’t have a record of the last service. It does not add anything to the history.</Text>
      {past && past.length > 0 && <Text c="dimmed">This schedule has past services. The newest one counts unless your starting point is later.</Text>}
      <Radio.Group label="Where should this schedule start?" {...form.getInputProps('choice')}>
        <Stack gap={0} mt="xs">
          <Radio value="dueNow" label="It is due now" description="Puts it at the top of the list, whatever the date or meter says." />
          {(elapsed || metered) && (
            <Radio value="baseline" label={elapsed && metered ? 'Count from a date or reading' : elapsed ? 'Count from a date' : 'Count from a reading'} description="Adds the interval to what you enter." />
          )}
          <Radio value="unresolved" label="Not decided yet" description="No task is created until you choose or record a past service." />
        </Stack>
      </Radio.Group>
      {v.choice === 'baseline' && elapsed && (
        <DateWithQuality label="Starting date" value={v.date} onChange={(date) => form.setFieldValue('date', date)} error={form.errors.date} allowUnknown={metered} />
      )}
      {v.choice === 'baseline' && metered && info && (
        <>
          <TextInput
            label={physical ? `Reading on ${info.meter.displayName} then` : `Cumulative usage on ${info.meter.displayName} then`}
            description={physical ? undefined : 'This counter was adjusted or changed, so enter total usage and not the number on the counter.'}
            inputMode={info.unit.decimals ? 'decimal' : 'numeric'}
            autoComplete="off"
            rightSection={<span>{info.unit.symbol}</span>}
            rightSectionWidth={72}
            rightSectionPointerEvents="none"
            {...form.getInputProps('reading')}
          />
          <Radio.Group label="How well is the reading known?" {...form.getInputProps('estimated')}>
            <Stack gap={0} mt="xs">
              <Radio value="actual" label="Actual" />
              <Radio value="estimated" label="Estimate" />
            </Stack>
          </Radio.Group>
        </>
      )}
      {v.choice === 'baseline' && usage && !info && <Text c="dimmed">To count usage too, choose a meter under Settings first.</Text>}
      <ChangedNotice opened={opened} saving={save.busy} />
    </SaveForm>
  )
}
