import { ChangedNotice, useAgreed, useOpened } from '../../components/useOpened'
import { useDialogClose } from '../../components/FormDialog'
import { SegmentedControl, Text, TextInput } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { serverNow } from '../../api/client'
import { explain } from '../../api/errors'
import { refreshAll, useOperation } from '../../api/queries'
import type { Args } from '../../api/types'
import type { Vessel } from '../../app/vessel-day'
import { ReadingField } from '../../components/ReadingField'
import { SaveForm } from '../../components/SaveForm'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { LoadingState } from '../../components/states'
import { type CurrentReading, shownBySignalK, useCurrentReadings } from '../../components/useCurrentReadings'
import type { MeterInfo } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { Doubtful } from '../../components/Doubtful'
import { dateIn, formatMoment } from '../../lib/dates'
import { fromLocal, toLocal } from '../../lib/moment'
import { numberProblem } from '../../lib/numbers'
import { amountText, formatAmount, parseAmount } from '../../lib/units'
import { meterChanges, meterFacts } from './changes'
import { reportHeld } from './held'
import type { Reading } from './MeterDetail'
import { useReminders } from './Reminder'
import classes from './Meters.module.css'

const affects = (uses: number) => (uses === 0 ? null : <Text c="dimmed">{uses === 1 ? 'One schedule uses' : `${uses} schedules use`} this meter and will be checked again.</Text>)
const amountError = (text: string, info: MeterInfo): string | undefined => {
  const value = parseAmount(text, info.unit)
  return value === null ? 'Enter the reading' : !(value >= 0) ? (numberProblem(text) ?? 'Enter zero or more') : undefined
}
const errors = (all: Record<string, string | undefined>) => Object.fromEntries(Object.entries(all).filter(([, e]) => e))

interface EnterReadingProps { info: MeterInfo; vessel: Vessel; uses: number; onClose(): void }
/** Takes a reading by hand, for meters that allow it (D19, D66). Starts with what Signal K shows, if the meter has a path (D88). */
export function EnterReading(props: EnterReadingProps) {
  const currents = useCurrentReadings([props.info.meter])
  // It shows what was there when it opened, whatever changes later.
  const opened = useRef(currents)
  opened.current ??= currents
  return opened.current ? <EnterReadingForm {...props} current={opened.current.get(props.info.meter.id)} /> : <LoadingState label="Reading the meter" />
}
function EnterReadingForm({ info: latest, vessel, uses, onClose, current }: EnterReadingProps & { current: CurrentReading | undefined }) {
  const save = useSave()
  const opened = useOpened(latest, meterChanges, meterFacts)
  const info = opened.value
  // The field shows minutes. Left alone, the exact moment it was opened is sent.
  const [start] = useState(() => {
    const at = serverNow().toISOString()
    return { at, shown: toLocal(at, vessel.timeZone) }
  })
  // Fixed when the dialog opens, so a new sample cannot change a number being checked.
  const [suggested] = useState(() => {
    const shown = shownBySignalK(current)
    return shown && { text: amountText(shown.physicalReading, info.unit), physical: shown.physicalReading, observedAt: shown.observedAt! }
  })
  const draft = useDraft({
    values: { physicalReading: suggested?.text ?? '', observedAt: start.shown },
    revision: 0,
    validate: (v) =>
      errors({ physicalReading: amountError(v.physicalReading, info), observedAt: fromLocal(v.observedAt, vessel.timeZone) ? undefined : 'Enter the date and time' })
  })
  const { form } = draft
  useAgreed(draft)
  const cancel = useDialogClose()
  const v = form.getValues()
  const isToday = (local: string) => {
    const at = fromLocal(local, vessel.timeZone)
    return at !== null && dateIn(at, vessel.timeZone) === vessel.today
  }
  /** What Signal K shows now says nothing about an earlier day. */
  const changeTime = (observedAt: string) => {
    form.setFieldValue('observedAt', observedAt)
    if (!suggested || isToday(observedAt) === isToday(v.observedAt)) return
    if (v.physicalReading === '' || v.physicalReading === suggested.text) form.setFieldValue('physicalReading', isToday(observedAt) ? suggested.text : '')
  }
  const reminders = useReminders(info.meter.id)
  const saved = (current: boolean) => toast.success(current ? 'Reading saved.' : 'Reading saved. A newer one is already in use.')
  return (
    <SaveForm
      draft={draft}
      save={save}
      action="Save reading"
      blocked={opened.changes.length > 0}
      onCancel={cancel}
      onSubmit={async (values) => {
        const last = info.meter.physicalReading
        const typed = parseAmount(values.physicalReading, info.unit)!
        const isSame = (known: number) => typed === parseAmount(amountText(known, info.unit), info.unit)
        const done = await save.operation('recordReading', {
          meterId: info.meter.id,
          // The same number as last time means the same reading, whatever the screen rounds away.
          physicalReading: suggested && isSame(suggested.physical) ? suggested.physical : last !== null && isSame(last) ? last : typed,
          observedAt: values.observedAt === start.shown ? start.at : fromLocal(values.observedAt, vessel.timeZone)!
        }, { late: (late) => (late.status === 'held' ? reportHeld(info.meter) : saved(late.current)) })
        if (!done) return
        draft.done()
        if (done.status === 'accepted') saved(done.current)
        onClose()
      }}
    >
      <ReadingField
        info={info}
        value={v.physicalReading}
        onChange={(text) => form.setFieldValue('physicalReading', text)}
        description={[
          suggested && v.physicalReading === suggested.text && isToday(v.observedAt) ? `From Signal K, ${formatMoment(suggested.observedAt, vessel)}. Check it against the counter.` : 'The number on the counter.',
          info.meter.physicalReading !== null && `Last time it was ${formatAmount(info.meter.physicalReading, info.unit)}.`
        ].filter(Boolean).join(' ')}
        error={form.errors.physicalReading}
      />
      {isToday(v.observedAt) && <Doubtful current={current} info={info} />}
      <TextInput type="datetime-local" label="Read at" description={vessel.differs ? `Time aboard (${vessel.timeZone}).` : undefined} {...form.getInputProps('observedAt')} onChange={(event) => changeTime(event.currentTarget.value)} />
      {affects(uses)}
      {!!reminders?.length && <Text c="dimmed">A reading newer than the last one also completes your reminder to read this meter.</Text>}
      <ChangedNotice opened={opened} saving={save.busy} />
    </SaveForm>
  )
}

/** Corrects total usage without touching the reading (D20). */
export function AdjustOffset({ info: latest, uses, onClose }: { info: MeterInfo; uses: number; onClose(): void }) {
  const opened = useOpened(latest, meterChanges, meterFacts)
  const { meter, unit } = opened.value
  const save = useSave()
  const before = amountText(meter.currentOffset, unit)
  const draft = useDraft({
    values: { offset: before, reason: '' },
    revision: meter.revision,
    validate: (v) => {
      const value = parseAmount(v.offset, unit)
      return errors({
        offset: value === null || Number.isNaN(value) ? (numberProblem(v.offset) ?? 'Enter a number') : meter.physicalReading !== null && meter.physicalReading + value < 0 ? 'Cumulative usage cannot be below zero' : undefined,
        reason: v.reason.trim() ? undefined : 'Enter a reason'
      })
    }
  })
  const { form } = draft
  useAgreed(draft)
  const cancel = useDialogClose()
  const v = form.getValues()
  const offset = v.offset === before ? meter.currentOffset : parseAmount(v.offset, unit)
  const known = offset !== null && !Number.isNaN(offset)
  return (
    <SaveForm
      draft={draft}
      save={save}
      action="Adjust offset"
      blocked={opened.changes.length > 0}
      onCancel={cancel}
      onSubmit={async (values) => {
        if (!(await save.operation('adjustMeterOffset', { meterId: meter.id, expectedRevision: draft.revision, offset: offset!, reason: values.reason.trim() }))) return
        draft.done()
        toast.success('Offset adjusted.')
        onClose()
      }}
    >
      <Text>The offset is added to the number on the counter to give total usage. Use it when the counter did not start at zero.</Text>
      <TextInput
        label="Offset"
        description="The whole offset, not the change to it."
        inputMode="text"
        autoComplete="off"
        rightSection={<span>{unit.symbol}</span>}
        rightSectionWidth={72}
        rightSectionPointerEvents="none"
        {...form.getInputProps('offset')}
      />
      <output className={classes.preview} aria-label="Result">
        {meter.physicalReading === null ? (
          <Text>The first reading will have {known ? formatAmount(offset, unit) : '—'} added.</Text>
        ) : (
          <>
            <Text>On the counter: {formatAmount(meter.physicalReading, unit)}</Text>
            <Text fw={600}>
              Cumulative usage: {formatAmount(meter.cumulativeReading!, unit)} → {known ? formatAmount(meter.physicalReading + offset, unit) : '—'}
            </Text>
          </>
        )}
      </output>
      <TextInput label="Reason" required {...form.getInputProps('reason')} />
      <Text c="dimmed">The reading and past services stay as they are.</Text>
      {affects(uses)}
      <ChangedNotice opened={opened} saving={save.busy} />
    </SaveForm>
  )
}

/** Confirms that the counter started again, so total usage carries on (D20). */
export function ResetCounter({ info: latest, vessel, held: waiting, onClose }: { info: MeterInfo; vessel: Vessel; held: Reading[]; onClose(): void }) {
  const opened = useOpened(
    { info: latest, held: waiting },
    (a, b) => [
      ...meterChanges(a.info, b.info),
      ...(a.info.meter.currentObservationId === b.info.meter.currentObservationId ? [] : ['A newer reading was accepted.'])
    ],
    (v) => ({ ...meterFacts(v.info), currentObservationId: v.info.meter.currentObservationId })
  )
  const { info, held } = opened.value
  const { meter, unit } = info
  const save = useSave()
  const client = useQueryClient()
  const first = held[0]
  const final = meter.physicalReading === null ? '' : amountText(meter.physicalReading, unit)
  // The field shows minutes. Left alone, the exact moment is sent.
  const [start] = useState(() => {
    const at = first ? first.observedAt : serverNow().toISOString()
    return { at, shown: toLocal(at, vessel.timeZone) }
  })
  const draft = useDraft({
    values: { kind: 'replacement' as 'replacement' | 'reset', finalPhysical: final, initialPhysical: '', effectiveAt: start.shown, reason: '' },
    revision: meter.revision,
    validate: (v) =>
      errors({
        finalPhysical: amountError(v.finalPhysical, info),
        initialPhysical: amountError(v.initialPhysical, info),
        effectiveAt: fromLocal(v.effectiveAt, vessel.timeZone) ? undefined : 'Enter the date and time',
        reason: v.reason.trim() ? undefined : 'Enter a reason'
      })
  })
  const { form } = draft
  useAgreed(draft)
  const cancel = useDialogClose()
  const v = form.getValues()
  // An untouched prefill is the exact stored reading, not its rounded text.
  const finalCumulative = v.finalPhysical === final && meter.cumulativeReading !== null ? meter.cumulativeReading : add(parseAmount(v.finalPhysical, unit), meter.currentOffset)
  const initial = parseAmount(v.initialPhysical, unit)
  const at = v.effectiveAt === start.shown ? start.at : fromLocal(v.effectiveAt, vessel.timeZone)
  const valid = finalCumulative !== null && finalCumulative >= 0 && initial !== null && initial >= 0 && at !== null
  // The server says what this does, by the rules that will apply. It is shown only for the values on screen.
  const wanted = JSON.stringify(valid ? { kind: v.kind, effectiveAt: at, finalCumulative, initialPhysical: initial } : null)
  const [asked] = useDebouncedValue(wanted, 250)
  const reset = JSON.parse(asked) as Args<'previewMeterReview'>['reset'] | null
  const preview = useOperation('previewMeterReview', { meterId: meter.id, expectedRevision: meter.revision, reset: reset ?? undefined }, { enabled: reset !== null && !save.busy })
  const result = asked === wanted && valid ? preview : null
  return (
    <SaveForm
      draft={draft}
      save={save}
      action={v.kind === 'reset' ? 'Confirm reset' : 'Confirm replacement'}
      fieldNames={{ finalCumulative: 'finalPhysical' }}
      // An incomplete form can be pressed, to see what is missing.
      blocked={opened.changes.length > 0 || (valid && !result?.data && !result?.error)}
      onCancel={cancel}
      onSubmit={async (values) => {
        const readings = result?.data?.readings
        const waiting = readings?.some((r) => r.outcome === 'held')
        const message = 'Total usage carries on from the new counter.'
        const done = await save.operation('confirmMeterReset', {
          meterId: meter.id, expectedRevision: draft.revision, kind: values.kind, effectiveAt: at!, reason: values.reason.trim(),
          finalCumulative: finalCumulative!, initialPhysical: initial!,
          // The ones whose outcome is on screen. The server refuses if someone entered another since.
          reviewedIds: readings?.map((r) => r.observationId) ?? held.map((r) => r.id)
        }, {
          late() {
            toast.success(message)
            if (waiting) reportHeld(meter)
          }
        })
        if (!done) return void refreshAll(client)
        draft.done()
        toast.success(waiting ? `${message} A waiting reading still needs your review.` : message)
        onClose()
      }}
    >
      <SegmentedControl
        fullWidth aria-label="What happened"
        data={[{ value: 'replacement', label: 'New counter' }, { value: 'reset', label: 'Same counter, reset' }]}
        {...form.getInputProps('kind')}
      />
      <ReadingField
        info={info} label="Last number before the change" value={v.finalPhysical} onChange={(text) => form.setFieldValue('finalPhysical', text)} error={form.errors.finalPhysical}
      />
      <TextInput
        label="First number after the change"
        description="What the counter showed right after the change, often 0."
        inputMode={unit.decimals ? 'decimal' : 'numeric'}
        autoComplete="off"
        rightSection={<span>{unit.symbol}</span>}
        rightSectionWidth={72}
        rightSectionPointerEvents="none"
        {...form.getInputProps('initialPhysical')}
      />
      <TextInput type="datetime-local" label="Changed at" description={vessel.differs ? `Time aboard (${vessel.timeZone}).` : undefined} {...form.getInputProps('effectiveAt')} />
      <TextInput label="Reason" required {...form.getInputProps('reason')} />
      <output className={classes.preview} aria-label="Result">
        {!valid ? (
          <Text>Enter both numbers to see the result.</Text>
        ) : result?.error ? (
          <Text>This cannot be confirmed yet. {explain(result.error)}</Text>
        ) : !result?.data ? (
          <Text>Working out the result…</Text>
        ) : (
          <>
            <Text fw={600}>
              Afterwards: {formatAmount(result.data.physicalReading!, unit)} on the counter, {formatAmount(result.data.cumulativeReading!, unit)} in total
            </Text>
            <Text>New offset: {formatAmount(result.data.currentOffset, unit)}</Text>
            {result.data.readings.map((r) => (
              <Text key={r.observationId}>
                The waiting reading of {formatAmount(r.physicalReading, unit)}{' '}
                {r.outcome === 'accepted'
                  ? `is accepted, as ${formatAmount(r.cumulativeReading!, unit)} in total.`
                  : r.outcome === 'dismissed'
                    ? 'is discarded, because it was taken before the change.'
                    : 'still needs your review, because it does not follow on from the first number.'}
              </Text>
            ))}
          </>
        )}
      </output>
      <Text c="dimmed">Past services keep the totals they were recorded with.</Text>
      <ChangedNotice opened={opened} saving={save.busy} />
    </SaveForm>
  )
}
const add = (a: number | null, b: number) => (a === null ? null : a + b)
