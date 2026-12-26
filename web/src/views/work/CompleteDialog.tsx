import { Checkbox, Collapse, Input, NativeSelect, Stack, Text, TextInput, Textarea } from '@mantine/core'
import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { serverNow } from '../../api/client'
import { ApiError } from '../../api/errors'
import { operationIntent } from '../../api/saving'
import { refreshAll, useOperation, useOperations, useRecord, useRecords } from '../../api/queries'
import type { Result, TaskItem } from '../../api/types'
import { type Vessel, useVessel } from '../../app/vessel-day'
import { DateQuality, DateWithQuality } from '../../components/DateField'
import { FormDialog } from '../../components/FormDialog'
import { MoreButton } from '../../components/MoreButton'
import { MoneyField, lastCurrency, rememberCurrency } from '../../components/MoneyField'
import { PartyPicker } from '../../components/pickers'
import { ReadingField, ReadingQuality, ReadingText } from '../../components/ReadingField'
import { SaveForm } from '../../components/SaveForm'
import { PendingState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { type CurrentReading, useCurrentReadings } from '../../components/useCurrentReadings'
import { type MeterInfo, useFormMeters } from '../../components/useMeters'
import { ChangedNotice, useOpened } from '../../components/useOpened'
import { useSave } from '../../components/useSave'
import { formatInstant, formatMoment } from '../../lib/dates'
import { metersUsed } from '../../lib/meters-used'
import { formatAmount } from '../../lib/units'
import { Doubtful } from '../../components/Doubtful'
import {
  type Asked, type CompletionValues, type Prefill, allowsManual, askedValues, changeReading, changeService, checkCompletion, counterOf, countersFor, isToday, mayUpdateMeter, prefillFrom, readingOf,
  needsTime, prefillAsked, startingValues, toCompletion, totalOf
} from './completion'
import { EvidenceField } from '../documents/EvidenceField'
import { reportMissed, useFollowers } from '../documents/useFollowers'
import { meterChanges, meterFacts } from '../meters/changes'
import { reportHeld } from '../meters/held'
import { CounterChoice } from '../history/CounterChoice'
import type { Period } from '../history/service-values'
import { useTaskSubject } from './useTaskSubject'

/** Records that outstanding work was done (D64 to D66). `short` is for beside a chart: no documents, and less at first sight (D126). */
export function CompleteDialog({ opened, onClose, item, short = false }: { opened: boolean; onClose(): void; item: TaskItem; short?: boolean }) {
  return (
    <FormDialog opened={opened} onClose={onClose} title="Complete task" size="lg">
      <Loaded item={item} onClose={onClose} short={short} />
    </FormDialog>
  )
}

function Loaded({ item, onClose, short }: { item: TaskItem; onClose(): void; short: boolean }) {
  const { task } = item
  const vessel = useVessel()
  const meters = useFormMeters()
  const schedule = useRecord('shipkeeperDefinitions', task.definitionId)
  const units = useRecords('shipkeeperComponents')
  const counted = task.due?.meterId ?? (schedule.data?.procedure.usage ? schedule.data.meterId : null)
  // The meter a task asks for takes the place of any other, unless its schedule counts by another (D86).
  const second = task.definitionId !== null && counted !== null && task.readingMeterId !== counted ? task.readingMeterId : null
  const bound = second !== null ? counted : (task.readingMeterId ?? counted)
  // Work on equipment records a reading of its meter even when no meter sets when it is due (D84).
  const onUnit = task.target.kind === 'component' ? task.target.id! : null
  const found = bound !== null ? [bound] : onUnit && units.data && meters ? metersUsed(onUnit, units.data, [...meters.values()].map((i) => i.meter)).map((m) => m.id) : null
  // Fixed once known, so a meter added elsewhere meanwhile neither changes the choice nor resets the form.
  // Only the schedule's own meter follows, because the server checks the reading against it.
  const kept = useRef<string[] | null>(null)
  if (found !== null && (kept.current === null || bound !== null)) kept.current = found
  const usable = (bound !== null ? found : kept.current) ?? []
  const [chosen, setChosen] = useState<string | null>(null)
  const meterId = chosen !== null && usable.includes(chosen) ? chosen : (usable[0] ?? null)
  const measured = second === null || usable.includes(second) ? usable : [...usable, second]
  const offsets = useOperations('listMeterOffsets', measured.map((id) => ({ meterId: id })))
  const secondInfo = second === null ? null : meters?.get(second)
  const offsetsOf = (id: string | null) => (id === null ? [] : offsets[measured.indexOf(id)]?.data)
  const known = vessel && meters && (!task.definitionId || schedule.data) && (!onUnit || units.data)
  const currents = useCurrentReadings(known ? measured.flatMap((id) => meters.get(id)?.meter ?? []) : undefined)
  const needed = [useRecords('shipkeeperMeters'), useOperation('getGenerationStatus', {}), schedule, units, ...offsets]
  // While what belongs to another meter is loading, an open form stays as it is, with what was entered.
  const form = useRef<ReactNode>(null)
  if (known && secondInfo !== undefined && offsetsOf(meterId) && offsetsOf(second) && currents) {
    form.current = (
      <Form
        item={item} vessel={vessel} currents={currents} info={(meterId && meters.get(meterId)) || null} offsets={offsetsOf(meterId)!} onClose={onClose} bound={bound !== null}
        asks={task.readingMeterId !== null && second === null} second={secondInfo} secondOffsets={offsetsOf(second)!}
        choices={bound === null && usable.length > 1 ? usable.filter((id) => offsetsOf(id)).map((id) => meters.get(id)!).filter(Boolean) : []}
        onChoose={setChosen} short={short}
      />
    )
  } else if (!form.current || needed.some((q) => q.isError && q.data === undefined)) return <PendingState queries={needed} what="the form" />
  return form.current
}

const FIELDS = {
  serviceDate: 'service', dateQuality: 'service', observationId: 'reading', observationTotal: 'reading', 'reading.physicalReading': 'reading', 'reading.observedAt': 'reading',
  'reading.offsetId': 'offsetId', updateCurrentMeter: 'reading', cost: 'amount',
  secondReading: 'second', 'secondReading.physicalReading': 'second', 'secondReading.observedAt': 'second', 'secondReading.observationId': 'second', 'secondReading.offsetId': 'second'
}
/** The fields under More details, which opens if one of them has a problem. */
const DETAILS = ['performerId', 'amount', 'currency', 'notes', 'documentIds']

interface Measured {
  info: MeterInfo | null
  offsets: Result<'listMeterOffsets'>
}
/** What a total rests on. Readings that only tick along do not count. */
const measuredBy = ({ info, offsets }: Measured) => ({ meter: info && { ...meterFacts(info), id: info.meter.id }, counters: offsets.map((o) => o.id) })
const meterDifferences = (before: Measured, now: Measured): string[] => {
  if (before.info?.meter.id !== now.info?.meter.id) return [now.info ? `This task is now measured by ${now.info.meter.displayName}.` : 'This task is no longer measured by a meter.']
  const known = new Set(before.offsets.map((o) => o.id))
  const changed = now.offsets.filter((o) => !known.has(o.id) && o.kind !== 'adjustment').at(-1)
  const found = [
    ...(changed ? [changed.kind === 'reset' ? 'The counter was reset.' : 'The counter was replaced.'] : []),
    ...(before.info && now.info ? meterChanges(before.info, now.info) : [])
  ]
  return found.length ? found : ['Its counter was adjusted or changed.']
}

function Form({ item, vessel, info: latest, offsets: latestOffsets, onClose, bound, choices, onChoose, asks, second: secondInfo, secondOffsets, currents, short }: Measured & {
  item: TaskItem
  /** What Signal K showed when the dialog opened, by meter. */
  currents: Map<string, CurrentReading>
  vessel: Vessel
  onClose(): void
  /** Whether the reading is of the meter that sets when this work is due. */
  bound: boolean
  /** The meters of its equipment, when there is more than one to choose from. */
  choices: MeterInfo[]
  /** Whether the task asks for this reading, so that it cannot be left out. */
  asks: boolean
  /** Another meter that the task asks to have read. */
  second: MeterInfo | null
  secondOffsets: Measured['offsets']
  onChoose(meterId: string): void
  short: boolean
}) {
  const { task, targetName } = item
  const save = useSave()
  const followers = useFollowers()
  // The offset and the source decide what gets stored, so a change to them asks first.
  const opened = useOpened({ info: latest, offsets: latestOffsets }, meterDifferences, measuredBy)
  const { info, offsets } = opened.value
  // Fixed when the dialog opens, so a new sample cannot change a value being reviewed.
  const suggest = (i: MeterInfo, o: Measured['offsets']) => (asks ? prefillAsked(i, o, serverNow(), vessel, currents.get(i.meter.id)) : prefillFrom(i, o, serverNow(), currents.get(i.meter.id)))
  const [prefill, setPrefill] = useState(() => info && suggest(info, offsets))
  const suggestSecond = () => secondInfo && prefillAsked(secondInfo, secondOffsets, serverNow(), vessel, currents.get(secondInfo.meter.id))
  const [secondPrefill, setSecondPrefill] = useState(suggestSecond)
  const asked: Asked = { first: asks, second: secondInfo && { info: secondInfo, prefill: secondPrefill } }
  const counters = (v: CompletionValues) => (info ? countersFor(v, offsets, vessel) : [])
  const [initial] = useState(() => ({ ...startingValues(vessel.today, prefill, lastCurrency()), second: secondPrefill?.text ?? '' }))
  const draft = useDraft<CompletionValues>({
    values: initial,
    revision: task.revision,
    // Its documents are shown too, but whatever is linked meanwhile stays, so there is nothing to decide again.
    subject: useTaskSubject(item),
    validate: (v) => checkCompletion(askedValues(v, asked), info, prefill, vessel.today, counters(v), asked)
  })
  const { form } = draft
  const values = askedValues(form.values, asked)
  const set = (next: CompletionValues) => form.setValues(next)

  // The server can hear of a new offset before this page does, and then refuses the old total.
  const client = useQueryClient()
  const [refusedTotal, setRefusedTotal] = useState<number | null>(null)
  // The suggested reading is forgotten when the server restarts, or the meter has a newer one that contradicts it.
  const [refusedReading, setRefusedReading] = useState(false)
  useEffect(() => {
    const { error } = save
    const readAgain = () => Promise.all([refreshAll(client), client.resetQueries({ queryKey: ['current'] })])
    if (error instanceof ApiError && ('observationId' in error.fields || 'secondReading.observationId' in error.fields)) {
      void readAgain().then(() => setRefusedReading(true))
      return
    }
    if (!(error instanceof ApiError) || !(error.code === 'totalChanged' || 'reading.offsetId' in error.fields)) return
    const { code, details } = error
    void readAgain().then(() => code === 'totalChanged' && setRefusedTotal(details.cumulativeReading as number))
  }, [save.error])

  /** How it goes on with the meter as it is now. A suggestion follows the meter, and a typed number stays. */
  const suggestion = latest && suggest(latest, latestOffsets)
  const secondSuggestion = refusedReading ? suggestSecond() : secondPrefill
  const secondUntouched = secondPrefill !== null && values.second === secondPrefill.text && isToday(values.service, vessel.today)
  const followed = values.typed ? values : { ...values, reading: isToday(values.service, vessel.today) ? (suggestion?.text ?? '') : '' }
  function accept() {
    setPrefill(suggestion)
    setSecondPrefill(secondSuggestion)
    set(secondUntouched ? { ...followed, second: secondSuggestion?.text ?? '' } : followed)
    opened.accept()
    setRefusedTotal(null)
    setRefusedReading(false)
    save.reset()
  }
  // Choosing another meter starts its reading afresh, at that meter's current value.
  const switching = useRef(false)
  useLayoutEffect(() => {
    if (!switching.current) return
    switching.current = false
    const fresh = latest && suggest(latest, latestOffsets)
    setPrefill(fresh)
    set({
      ...values, reading: isToday(values.service, vessel.today) ? (fresh?.text ?? '') : '', readingQuality: values.readingQuality === 'unknown' ? 'actual' : values.readingQuality,
      typed: false, typedAt: null, typedOn: null, keepMeter: false, offsetId: null
    })
    opened.accept()
  }, [latest?.meter.id])
  // What the task asks for changed elsewhere. A number for one meter is never sent as that of another.
  const asking = useRef({ asks, second: secondInfo?.meter.id })
  useLayoutEffect(() => {
    const before = asking.current
    asking.current = { asks, second: secondInfo?.meter.id }
    const next = { ...form.values }
    if (before.second !== secondInfo?.meter.id) {
      const fresh = suggestSecond()
      setSecondPrefill(fresh)
      next.second = isToday(values.service, vessel.today) ? (fresh?.text ?? '') : ''
    }
    if (before.asks !== asks && !values.typed) {
      const fresh = info && suggest(info, offsets)
      setPrefill(fresh)
      next.reading = isToday(values.service, vessel.today) ? (fresh?.text ?? '') : ''
    }
    if (before.second !== secondInfo?.meter.id || before.asks !== asks) set(next)
  }, [asks, secondInfo?.meter.id])
  const choose = (id: string | null) => {
    if (!id || id === info?.meter.id) return
    switching.current = true
    onChoose(id)
  }

  const counter = latest && countersFor(followed, latestOffsets, vessel)
  const before = info && totalOf(values, info, prefill, vessel.today, counters(values))
  const next = latest && totalOf(followed, latest, suggestion, vessel.today, counter!)
  // The server's own total counts while this page knows of no change.
  const total = { before, after: opened.changes.length || refusedReading || next !== before ? next : refusedTotal }
  const totals = info && total.before !== null && total.after !== null ? [formatAmount(total.before, info.unit), formatAmount(total.after, info.unit)] : []
  const secondTexts = [secondPrefill, secondSuggestion].map((p) => (p && secondInfo ? formatAmount(p.physical, secondInfo.unit) : 'no reading'))
  const changes = opened.changes.length || refusedTotal !== null || refusedReading
    ? [...opened.changes, ...(refusedReading ? ['The meter was read again.'] : []), ...(secondInfo && secondUntouched && secondTexts[0] !== secondTexts[1] ? [`${secondInfo.meter.displayName}: ${secondTexts[0]} → ${secondTexts[1]}.`] : []), ...(totals[0] !== totals[1] ? [`Total usage for this service goes from ${totals[0]} to ${totals[1]}.`] : [])]
    : []
  const stays = latest && readingOf(values, latest, suggestion, vessel.today).kind === 'entered' && isToday(values.service, vessel.today) && counter?.[0]?.ended

  const [details, setDetails] = useState(false)
  const problems = DETAILS.some((name) => form.errors[name])
  useEffect(() => {
    if (problems) setDetails(true)
  }, [problems])

  function setService(service: CompletionValues['service']) {
    const next = changeService(values, service, vessel.today, prefill)
    // Today's value on the second meter says nothing about an earlier day either.
    const untouched = secondPrefill !== null && (values.second === '' || values.second === secondPrefill.text)
    set(untouched ? { ...next, second: isToday(service, vessel.today) ? secondPrefill.text : '' } : next)
  }

  async function submit(entered: CompletionValues) {
    const v = askedValues(entered, asked)
    const completion = toCompletion(v, info, prefill, vessel.today, counters(v), asked, vessel.timeZone, serverNow())
    const saved = await save.run(followers.along(operationIntent('completeTask', { taskId: task.id, expectedRevision: draft.revision, completion }), v), {
      late({ result: done, missed }) {
        toast.success('Service recorded.')
        reportMissed(missed)
        if (done.observation?.status === 'held' && info) reportHeld(info.meter)
        if (done.secondObservation?.status === 'held' && secondInfo) reportHeld(secondInfo.meter)
      }
    })
    if (!saved) return
    const { result, missed } = saved
    if (completion.currency && completion.cost) rememberCurrency(completion.currency)
    const lower = (completion.reading?.physicalReading ?? 0) < (latest?.meter.physicalReading ?? 0)
    toast.success(
      result.observation?.status !== 'held'
        ? 'Service recorded.'
        : lower
          ? 'Service recorded. The reading is lower than the last one, so the meter keeps its value until you review it.'
          : 'Service recorded. The meter has readings waiting for review, so it keeps its value until you review them.'
    )
    if (result.secondObservation?.status === 'held' && secondInfo) reportHeld(secondInfo.meter)
    reportMissed(missed)
    draft.done()
    onClose()
  }

  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={onClose} action="Confirm completion" fieldNames={FIELDS} blocked={changes.length > 0}>
      <div>
        <Text fw={600}>{task.title}</Text>
        <Text c="dimmed">{targetName}</Text>
      </div>
      <DateWithQuality
        label="Service date"
        value={values.service}
        onChange={setService}
        error={form.errors.service}
        dateOnly={short}
      />
      {choices.length > 1 && info && (
        <NativeSelect
          label="Meter"
          value={info.meter.id}
          onChange={(event) => choose(event.currentTarget.value)}
          data={choices.map(({ meter, unit }) => ({ value: meter.id, label: `${meter.displayName} (${unit.symbol})` }))}
        />
      )}
      {info && <Reading current={currents.get(info.meter.id)} bound={bound} asks={asks} info={info} now={latest?.meter ?? info.meter} vessel={vessel} values={values} counters={counters(values)} set={set} prefill={prefill} offsets={latestOffsets} error={form.errors.reading} counterError={form.errors.offsetId} />}
      {secondInfo && <SecondReading current={currents.get(secondInfo.meter.id)} info={secondInfo} prefill={secondPrefill} vessel={vessel} values={values} onChange={(second) => form.setFieldValue('second', second)} error={form.errors.second} />}
      {needsTime(values, info, vessel.today, asked) && (
        <TextInput type="time" label="Read at" required description={vessel.differs ? `Time aboard (${vessel.timeZone}), on the service date.` : 'On the service date.'} {...form.getInputProps('readAt')} />
      )}
      <div>
        <MoreButton open={details} onClick={() => setDetails(!details)} />
        <Collapse expanded={details || problems} keepMounted keepMountedMode="display-none">
          <Stack pt="xs">
            {short && (
              <Input.Wrapper label="How well the date is known" labelElement="div">
                <DateQuality label="Service date" value={values.service} onChange={setService} />
              </Input.Wrapper>
            )}
            <PartyPicker label="Done by" value={values.performerId} onChange={(performerId) => form.setFieldValue('performerId', performerId)} error={form.errors.performerId} />
            <MoneyField
              amount={values.amount}
              currency={values.currency}
              onAmount={(amount) => form.setFieldValue('amount', amount)}
              onCurrency={(currency) => form.setFieldValue('currency', currency)}
              amountError={form.errors.amount}
              currencyError={form.errors.currency}
            />
            <Textarea label="Notes" autosize minRows={2} {...form.getInputProps('notes')} />
            {!short && <EvidenceField performerId={values.performerId} followers={followers} already={task.documentIds} value={values.documentIds} onChange={(update) => form.setValues((now) => ({ ...now, documentIds: update(now.documentIds!) }))} error={form.errors.documentIds} />}
          </Stack>
        </Collapse>
      </div>
      <ChangedNotice opened={{ ...opened, changes, accept }} saving={save.busy}>
        {stays ? 'The number you typed stays with the old counter and its total. To use the new counter, type the number it shows.' : undefined}
      </ChangedNotice>
    </SaveForm>
  )
}

/** The reading of a meter that the task asks for beside the one that sets when it is due (D86). */
function SecondReading({ current, info, prefill, vessel, values, onChange, error }: {
  current: CurrentReading | undefined
  info: MeterInfo
  prefill: Prefill | null
  vessel: Vessel
  values: CompletionValues
  onChange(text: string): void
  error?: ReactNode
}) {
  const { meter, unit } = info
  if (!allowsManual(meter)) {
    const shown = isToday(values.service, vessel.today) ? prefill : null
    return (
      <div>
        <Text>{meter.displayName}</Text>
        <Text fw={600}>{shown ? <ReadingText info={info} physical={shown.physical} cumulative={shown.cumulative} /> : 'No reading'}</Text>
        <Text c="dimmed" size="sm">
          {shown ? fromSignalK(shown, vessel) : 'This meter is read only from Signal K, which has no reading for this day.'}
        </Text>
      </div>
    )
  }
  return (
    <Stack gap="xs">
      <Text>{meter.displayName}</Text>
      <ReadingField info={info} label={`Reading of ${meter.displayName}`} value={values.second} onChange={onChange} description={prefill?.live && values.second === prefill.text ? fromSignalK(prefill, vessel) : lastRead(meter, unit, vessel)} error={error} />
      {isToday(values.service, vessel.today) && <Doubtful current={current} info={info} />}
    </Stack>
  )
}

const fromSignalK = ({ observedAt }: Prefill, vessel: Vessel) => `From Signal K${observedAt ? `, ${formatMoment(observedAt, vessel)}` : ''}`

const lastRead = (meter: MeterInfo['meter'], unit: MeterInfo['unit'], vessel: Vessel) =>
  meter.physicalReading !== null && meter.observedAt
    ? `Last accepted: ${formatAmount(meter.physicalReading, unit)}, ${formatInstant(meter.observedAt, vessel.timeZone)}${meter.reviewPending ? '. A lower reading needs review.' : ''}`
    : 'This meter has no reading yet.'

function Reading({ current, bound, asks, info, now, vessel, values, counters, set, prefill, offsets, error, counterError }: {
  current: CurrentReading | undefined
  bound: boolean
  /** The task asks for it, so there is nothing to choose about it (D86). */
  asks: boolean
  info: MeterInfo
  /** The meter at this moment, for the last accepted reading. */
  now: MeterInfo['meter']
  vessel: Vessel
  values: CompletionValues
  counters: Period[]
  set(values: CompletionValues): void
  prefill: Prefill | null
  /** The newest ones, since a number typed now is from the counter in use now. */
  offsets: Measured['offsets']
  error?: ReactNode
  counterError?: ReactNode
}) {
  const { meter, unit } = info
  const reading = readingOf(values, info, prefill, vessel.today)
  if (reading.kind === 'feed') {
    const { physical, cumulative } = reading.prefill
    return (
      <div>
        <Text>{meter.displayName}</Text>
        <Text fw={600}>
          <ReadingText info={info} physical={physical} cumulative={cumulative} />
        </Text>
        <Text c="dimmed" size="sm">
          {fromSignalK(reading.prefill, vessel)}
        </Text>
      </div>
    )
  }
  const may = mayUpdateMeter(values, info, prefill, vessel.today, counters)
  // A value new from Signal K is stored with the service, so there is nothing to choose (D88).
  const goesToMeter = reading.kind === 'suggested' && reading.prefill.live && reading.prefill.observationId !== now.currentObservationId
  const last = reading.kind === 'suggested' && reading.prefill.live ? fromSignalK(reading.prefill, vessel) : lastRead(now, unit, vessel)
  return (
    <Stack gap="xs">
      <Text>{meter.displayName}</Text>
      {!asks && <ReadingQuality value={values.readingQuality} onChange={(readingQuality) => set({ ...values, readingQuality })} />}
      {values.readingQuality === 'unknown' ? (
        <Text c="dimmed">{bound ? 'The next service will have no due reading until you add one.' : 'No reading will be recorded.'}</Text>
      ) : (
        <>
          <ReadingField
            info={info}
            value={values.reading}
            onChange={(text) => set(changeReading(values, text, vessel.today, prefill, unit, serverNow(), offsets))}
            description={last}
            error={error}
            offset={counterOf(values, counters)?.offset ?? null}
          />
          {isToday(values.service, vessel.today) && <Doubtful current={current} info={info} />}
          {!asks && !values.reading.trim() && <Text c="dimmed">Left blank, the reading is recorded as unknown.</Text>}
          {reading.kind === 'entered' && counterOf(values, counters)?.ended && (
            <Text>This number is from the counter in use before it was {counterOf(values, counters)!.ended === 'reset' ? 'reset' : 'replaced'}, so it does not change the meter.</Text>
          )}
          {reading.kind === 'entered' && counters.length > 1 && (
            <CounterChoice
              periods={counters} dated={values.service.quality !== 'unknown'} unit={unit}
              value={values.offsetId} onChange={(offsetId) => set({ ...values, offsetId })} error={counterError}
            />
          )}
        </>
      )}
      {goesToMeter && <Text c="dimmed">This reading is added to the meter, and other schedules on it will use it too.</Text>}
      {!asks && !goesToMeter && allowsManual(meter) && (
        <Checkbox
          label="Update current meter reading"
          description={may ? 'Other schedules on this meter will use it too.' : undefined}
          checked={may && !values.keepMeter}
          disabled={!may}
          onChange={(event) => set({ ...values, keepMeter: !event.currentTarget.checked })}
        />
      )}
    </Stack>
  )
}
