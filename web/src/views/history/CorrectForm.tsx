import { Alert, Text, TextInput } from '@mantine/core'
import { useRef, useState } from 'react'
import { useOperation, useRecord, useRecords } from '../../api/queries'
import { operationIntent } from '../../api/saving'
import type { Completion, Schedule, Task, TaskTarget } from '../../api/types'
import { type Vessel, useVessel } from '../../app/vessel-day'
import { lastCurrency, rememberCurrency } from '../../components/MoneyField'
import { type NamedTarget, targetValue, useTargets } from '../../components/names'
import { TargetPicker } from '../../components/pickers'
import { SaveForm } from '../../components/SaveForm'
import { ErrorState, LoadingState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { type MeterInfo, useFormMeters } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { formatDate } from '../../lib/dates'
import { mayHaveUsed } from '../../lib/meters-used'
import { reportMissed, useFollowers } from '../documents/useFollowers'
import { useLoadProblem } from '../records/LoadProblem'
import { useDiscard } from '../records/useDiscard'
import { reportLate } from './DecisionDialogs'
import { type CorrectionValues, SERVICE_FIELDS, type ServiceValues, checkService, possiblePeriods, storedService, toCorrection } from './service-values'
import { ServiceFields, useReadingContext } from './ServiceFields'

type Service = Task & { completion: Completion }
type Offsets = Parameters<typeof possiblePeriods>[0]

const METERS = ['shipkeeperMeters'] as const

/** Overwrites the details of a completed service in place (D26), and what one-off work was for (D122). */
export function CorrectForm({ task, targetName, gone, onDone }: {
  task: Service
  targetName: string
  /** It is no longer in the history, so there is nothing to save to. */
  gone: boolean
  onDone(): void
}) {
  const meters = useFormMeters()
  const problem = useLoadProblem(METERS)
  const vessel = useVessel()
  const schedule = useRecord('shipkeeperDefinitions', task.definitionId)
  // Without a schedule, no meter is expected, so any can be chosen, or none.
  const bound = task.definitionId === null ? null : (task.due?.meterId ?? (schedule.data?.procedure.usage ? schedule.data.meterId : null))
  const measured = task.completion.reading?.meterId ?? bound
  const offsets = useOperation('listMeterOffsets', { meterId: measured ?? '' }, { enabled: measured !== null })
  const status = useOperation('getGenerationStatus', {})
  const ready = meters && vessel && (!task.definitionId || schedule.data) && (!measured || (offsets.data && meters.has(measured)))
  // Someone else can give the service another meter while this is open. Until the counters of
  // that one are here, the form stays as it was, or what was typed in it would be gone.
  const shown = useRef<Parameters<typeof Form>[0]>(undefined)
  if (ready) shown.current = { task, targetName, gone, schedule: schedule.data, bound, measured, meters, vessel, offsets: offsets.data ?? [], onDone }
  if (shown.current) return <Form {...shown.current} gone={gone} onDone={onDone} />
  const failed = [schedule, offsets, status].find((q) => q.error && q.data === undefined)
  if (problem) return <ErrorState {...problem} what="the meters" />
  if (failed) return <ErrorState error={failed.error} retry={() => void failed.refetch()} what="what this form needs" />
  return <LoadingState />
}

/** The counter the stored reading came from, when its offset points to just one. */
function counterOf({ serviceDate, dateQuality, reading }: Completion, offsets: Offsets, timeZone: string): string | null {
  const fits = possiblePeriods(offsets, { date: serviceDate ?? '', quality: dateQuality }, timeZone).filter((p) => p.offset === reading?.offset)
  return fits.length === 1 ? fits[0]!.id : null
}

/**
 * The stored reading, while the server would leave it alone. One taken from the
 * meter keeps its total whatever the date. One typed in keeps it until the date
 * changes (D66).
 */
function keptReading(v: ServiceValues, stored: ServiceValues, { reading, serviceDate }: Completion): { offset: number | null } | undefined {
  if (!reading || (['meterId', 'reading', 'readingQuality', 'offsetId', 'recount'] as const).some((k) => v[k] !== stored[k])) return undefined
  const sameDate = (v.service.quality === 'unknown' ? null : v.service.date) === serviceDate
  return sameDate || reading.observationId !== null ? { offset: reading.offset } : undefined
}

function Form({ task, targetName, gone, schedule, bound, measured, meters, vessel, offsets, onDone }: {
  task: Service
  targetName: string
  gone: boolean
  schedule: Schedule | undefined
  bound: string | null
  measured: string | null
  meters: Map<string, MeterInfo>
  vessel: Vessel
  offsets: Offsets
  onDone(): void
}) {
  const done = task.completion
  const [currency] = useState(lastCurrency)
  const values: CorrectionValues = { ...storedService(done, task.documentIds, meters, currency), offsetId: counterOf(done, offsets, vessel.timeZone), target: task.target }
  const oneOff = task.definitionId === null
  const targets = useTargets()
  const save = useSave()
  const followers = useFollowers()
  const draft = useDraft<CorrectionValues>({
    values,
    revision: task.revision,
    validate: (v) => {
      const { offsetId, ...errors } = { ...checkService(v, context.info, context.periods), ...(v.target ? {} : { target: 'Choose what it was for' }) } as Record<string, string>
      return offsetId && !keptReading(v, values, done) ? { ...errors, offsetId } : errors
    }
  })
  const context = useReadingContext(draft.form.values, bound)
  const calendar = schedule?.procedure.calendar
  const next = schedule?.schedule.nextFixedDate
  // Work that completed a scheduled task keeps that task's date.
  const fixed = task.backfilled && calendar != null && calendar.kind !== 'elapsed'
  /** The entries that turned out to change nothing. */
  const [same, setSame] = useState<string | null>(null)
  const entered = JSON.stringify(draft.form.values)
  const { target } = draft.form.values
  const changedTarget = target !== null && targetValue(target) !== targetValue(task.target)
  async function submit(v: CorrectionValues) {
    const changes = toCorrection(v, values, done, context.info, context.periods, fixed)
    if (!Object.keys(changes).length) return setSame(JSON.stringify(v))
    const now = changes.target && targets?.find((t) => t.value === targetValue(changes.target!))
    // The list beside it may no longer have the service, so this says where it went.
    const message = now ? `Service corrected. It is now for ${now.name}${now.retired ? ' (retired)' : ''}.` : 'Service corrected.'
    const saved = await save.run(followers.along(operationIntent('correctService', { taskId: task.id, expectedRevision: draft.revision, ...changes }), v), {
      late({ missed }) {
        void reportLate(message, task)
        reportMissed(missed)
      }
    })
    if (!saved) return
    if (changes.currency) rememberCurrency(changes.currency)
    toast.success(message)
    reportMissed(saved.missed)
    draft.done()
    onDone()
  }
  const discard = useDiscard(draft, onDone)
  // Nothing typed here can be saved once the record is gone, so there is nothing to ask.
  const cancel = () => (gone ? (draft.done(), onDone()) : discard())
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => void cancel()} action="Save corrections" fieldNames={SERVICE_FIELDS} blocked={context.loading || gone} sticky>
      {oneOff ? (
        <TargetPicker label="For" required includeRetired {...draft.form.getInputProps('target')} description={tellApart(target, targets)} />
      ) : (
        <Text c="dimmed">This service belongs to the schedule {schedule?.procedure.title}, so it stays with {targetName}.</Text>
      )}
      <ServiceFields draft={draft} boundMeter={bound} measures={oneOff ? null : measured} equipment={target}
        meterNote={changedTarget && <OtherMeter values={draft.form.values} info={context.info} meters={meters} targets={targets} />} kept={keptReading(draft.form.values, values, done)} context={context} followers={followers}
        uncounted={done.reading !== null && done.reading.physicalReading !== null && done.reading.cumulativeReading === null ? done.reading : undefined}
        untouched={(['meterId', 'reading', 'readingQuality'] as const).every((k) => draft.form.values[k] === values[k])}
      />
      {fixed && (
        <TextInput
          type="date" label="Scheduled date it was for" {...draft.form.getInputProps('fixedDate')}
          description={`Leave blank if it was for none of them.${next ? ` The next one is ${formatDate(next)}.` : ''}`}
        />
      )}
      {same === entered && <Alert color="gray" title="Nothing to save" role="status">These details are the same as before.</Alert>}
    </SaveForm>
  )
}

/** What a retired unit is, or one that shares its name, as the unit that replaced it often does. The box shows only the name. */
function tellApart(target: TaskTarget | null, targets: NamedTarget[] | undefined): string | undefined {
  const chosen = target && targets?.find((t) => t.value === targetValue(target))
  if (!chosen || (!chosen.retired && !targets!.some((t) => t.name === chosen.name && t !== chosen))) return undefined
  return [chosen.retired && 'Retired', chosen.detail].filter(Boolean).join(' · ') || undefined
}

/** The reading stays with a service that moves, so its meter can be one that the new equipment doesn't use. */
function OtherMeter({ values: { target, meterId, readingQuality }, info, meters, targets }: {
  values: CorrectionValues
  info: MeterInfo | null
  meters: Map<string, MeterInfo>
  targets: NamedTarget[] | undefined
}) {
  const { data: units } = useRecords('shipkeeperComponents')
  if (meterId === null || !info || readingQuality === 'unknown' || !units || !targets) return null
  const { displayName, componentId } = info.meter
  if (target?.kind === 'component' && mayHaveUsed(target.id!, units, [...meters.values()].map((m) => m.meter), meterId)) return null
  const measures = targets.find((t) => t.value === `component:${componentId}`)?.name
  return (
    <Alert color="yellow" title="Check the meter reading" role="status">
      The reading is from {displayName}{measures && `, a meter of ${measures}`}. It stays with this service. If that is wrong, choose another meter, or clear the field.
    </Alert>
  )
}
