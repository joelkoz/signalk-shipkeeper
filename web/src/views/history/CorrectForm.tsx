import { Alert, TextInput } from '@mantine/core'
import { useState } from 'react'
import { useOperation, useRecord } from '../../api/queries'
import { operationIntent } from '../../api/saving'
import type { Completion, Schedule, Task } from '../../api/types'
import { type Vessel, useVessel } from '../../app/vessel-day'
import { lastCurrency, rememberCurrency } from '../../components/MoneyField'
import { SaveForm } from '../../components/SaveForm'
import { ErrorState, LoadingState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { type MeterInfo, useFormMeters } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { formatDate } from '../../lib/dates'
import { reportMissed, useFollowers } from '../documents/useFollowers'
import { useLoadProblem } from '../records/LoadProblem'
import { useDiscard } from '../records/useDiscard'
import { reportLate } from './DecisionDialogs'
import { SERVICE_FIELDS, type ServiceValues, checkService, possiblePeriods, storedService, toCorrection } from './service-values'
import { ServiceFields, useReadingContext } from './ServiceFields'

type Service = Task & { completion: Completion }
type Offsets = Parameters<typeof possiblePeriods>[0]

const METERS = ['shipkeeperMeters'] as const

/** Overwrites the details of a completed service in place (D26). */
export function CorrectForm({ task, gone, onDone }: {
  task: Service
  /** It is no longer in the history, so there is nothing to save to. */
  gone: boolean
  onDone(): void
}) {
  const meters = useFormMeters()
  const problem = useLoadProblem(METERS)
  const vessel = useVessel()
  const schedule = useRecord('shipkeeperDefinitions', task.definitionId)
  const bound = task.due?.meterId ?? (schedule.data?.procedure.usage ? schedule.data.meterId : null)
  const measured = task.completion.reading?.meterId ?? bound
  const offsets = useOperation('listMeterOffsets', { meterId: measured ?? '' }, { enabled: measured !== null })
  const status = useOperation('getGenerationStatus', {})
  const failed = [schedule, offsets, status].find((q) => q.error && q.data === undefined)
  if (problem) return <ErrorState {...problem} what="the meters" />
  if (failed) return <ErrorState error={failed.error} retry={() => void failed.refetch()} what="what this form needs" />
  if (!meters || !vessel || (task.definitionId && !schedule.data) || (measured && (!offsets.data || !meters.has(measured)))) return <LoadingState />
  return <Form task={task} gone={gone} schedule={schedule.data} bound={bound} measured={measured} meters={meters} vessel={vessel} offsets={offsets.data ?? []} onDone={onDone} />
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

function Form({ task, gone, schedule, bound, measured, meters, vessel, offsets, onDone }: {
  task: Service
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
  const values: ServiceValues = { ...storedService(done, task.documentIds, meters, currency), offsetId: counterOf(done, offsets, vessel.timeZone) }
  const save = useSave()
  const followers = useFollowers()
  const draft = useDraft<ServiceValues>({
    values,
    revision: task.revision,
    validate: (v) => {
      const { offsetId, ...errors } = checkService(v, context.info, context.periods)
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
  async function submit(v: ServiceValues) {
    const changes = toCorrection(v, values, done, context.info, context.periods, fixed)
    if (!Object.keys(changes).length) return setSame(JSON.stringify(v))
    const saved = await save.run(followers.along(operationIntent('correctService', { taskId: task.id, expectedRevision: draft.revision, ...changes }), v), {
      late({ missed }) {
        void reportLate('Service corrected.', task)
        reportMissed(missed)
      }
    })
    if (!saved) return
    if (changes.currency) rememberCurrency(changes.currency)
    toast.success('Service corrected.')
    reportMissed(saved.missed)
    draft.done()
    onDone()
  }
  const discard = useDiscard(draft, onDone)
  // Nothing typed here can be saved once the record is gone, so there is nothing to ask.
  const cancel = () => (gone ? (draft.done(), onDone()) : discard())
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => void cancel()} action="Save corrections" fieldNames={SERVICE_FIELDS} blocked={context.loading || gone} sticky>
      <ServiceFields draft={draft} boundMeter={bound} measures={measured} kept={keptReading(draft.form.values, values, done)} context={context} followers={followers}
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
