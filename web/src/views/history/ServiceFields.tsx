import { Alert, Anchor, Checkbox, Stack, Text, Textarea } from '@mantine/core'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useOperation } from '../../api/queries'
import type { Completion, Meter, TaskTarget } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { DateWithQuality } from '../../components/DateField'
import { MoneyField } from '../../components/MoneyField'
import { MeterPicker, PartyPicker, RecordPicker } from '../../components/pickers'
import { ReadingField, ReadingQuality } from '../../components/ReadingField'
import type { Draft } from '../../components/useDraft'
import { type MeterInfo, useFormMeters } from '../../components/useMeters'
import { ErrorState, LoadingState, PendingState } from '../../components/states'
import { useLoadProblem } from '../records/LoadProblem'
import { EvidenceField } from '../documents/EvidenceField'
import type { Followers } from '../documents/useFollowers'
import { CounterChoice } from './CounterChoice'
import { type Period, type ServiceValues, possiblePeriods } from './service-values'

export interface ReadingContext {
  info: MeterInfo | null
  periods: Period[]
  /** The unit and the counters are not known yet, so no number can be entered. */
  loading: boolean
  failed: { error: Error; retry(): void } | null
}
/** The meter a reading belongs to, and the counters it could have come from. */
export function useReadingContext(values: ServiceValues, boundMeter: string | null): ReadingContext {
  const vessel = useVessel()
  const meterId = values.meterId ?? boundMeter
  const info = useFormMeters()?.get(meterId ?? '') ?? null
  const meters = useLoadProblem(METERS)
  const offsets = useOperation('listMeterOffsets', { meterId: meterId ?? '' }, { enabled: meterId !== null })
  const known = offsets.data && vessel
  return {
    info,
    periods: known ? possiblePeriods(offsets.data, values.service, vessel.timeZone) : [],
    loading: meterId !== null && (!info || !known),
    failed: meterId === null ? null : (meters ?? (offsets.error && !offsets.data ? { error: offsets.error, retry: () => void offsets.refetch() } : null))
  }
}

const METERS = ['shipkeeperMeters'] as const

const sameQuantity = (a: Meter, b?: Meter) => b !== undefined && a.quantity.kind === b.quantity.kind && a.quantity.unit === b.quantity.unit && (a.quantity.name ?? null) === (b.quantity.name ?? null)

/** When, reading, who, cost, notes and documents: the same for new entries and corrections. */
export function ServiceFields({ draft, boundMeter, measures = boundMeter, equipment, meterNote, kept, uncounted, untouched = false, followers, context: { info, periods, loading, failed } }: {
  draft: Draft<ServiceValues & Record<string, unknown>>
  /** The schedule's own meter, used unless another is chosen. */
  boundMeter: string | null
  /** Only meters that measure the same as this one can be chosen. */
  measures?: string | null
  /** Lists the meters that this uses before all others. */
  equipment?: TaskTarget | null
  /** Something to know about the meter that is chosen. */
  meterNote?: ReactNode
  /** A stored reading that the server leaves as it is, with the offset it was stored with. */
  kept?: { offset: number | null }
  /** The stored reading, if it counts toward no total because of what became of it on the meter. */
  uncounted?: NonNullable<Completion['reading']>
  /** Whether the stored reading is still what the fields show. */
  untouched?: boolean
  followers: Followers
  context: ReadingContext
}) {
  const { form } = draft
  const v = form.values
  const set = (change: Partial<ServiceValues>) => form.setValues((now) => ({ ...now, ...change }))
  const choosing = !kept && periods.length > 1 && v.readingQuality !== 'unknown'
  const period = periods.length === 1 ? periods[0] : periods.find((p) => p.id === v.offsetId)
  const meters = useFormMeters()
  const meterId = v.meterId ?? boundMeter
  const alike = measures === null ? [] : [...(meters?.values() ?? [])].filter(({ meter }) => sameQuantity(meter, meters!.get(measures)?.meter))

  // A typed number belongs to one meter. If that changes elsewhere, the number must not follow.
  const belongs = useRef(meterId)
  const [moved, setMoved] = useState<string | null>(null)
  useEffect(() => {
    const before = belongs.current
    belongs.current = meterId
    if (before === meterId || before === null || !v.reading.trim() || !form.isDirty('reading')) return
    const was = meters?.get(before)
    setMoved(`${was ? `You had entered ${v.reading} ${was.unit.symbol} for ${was.meter.displayName}` : `You had entered ${v.reading} for another meter`}.`)
    set({ reading: '', offsetId: null })
  }, [meterId])
  const setService = (service: ServiceValues['service']) => {
    const wasUnknown = v.service.quality === 'unknown'
    // Work without a date counts for no scheduled date (D42).
    const fixedDate = service.quality === 'unknown' ? '' : wasUnknown ? form.getInitialValues().fixedDate : v.fixedDate
    set({ service, fixedDate })
  }
  const chooseMeter = (id: string | null) => {
    belongs.current = id ?? boundMeter
    const unit = (m: string | null) => meters?.get(m ?? '')?.unit.symbol
    const keep = id !== null && meterId !== null && unit(id) === unit(meterId)
    set({
      meterId: id === boundMeter && form.getInitialValues().meterId === null ? null : id, offsetId: null,
      readingQuality: id === null ? 'unknown' : meterId === null ? 'actual' : v.readingQuality, reading: keep ? v.reading : ''
    })
  }
  return (
    <>
      <DateWithQuality label="Service date" value={v.service} onChange={setService} error={form.errors.service} />
      {measures === null ? (
        <MeterPicker label="Meter" placeholder="None" first={equipment} description="Only if the record gives a reading." value={v.meterId} onChange={chooseMeter} error={form.errors.meterId} />
      ) : (
        alike.length > 1 && (
          <RecordPicker
            label="Meter" clearable={false} value={meterId} onChange={(id) => id && chooseMeter(id)} error={form.errors.meterId}
            description="Choose another if the reading came from an earlier meter."
            options={alike.map(({ meter, unit }) => ({ value: meter.id, label: meter.displayName, detail: [unit.symbol, meter.id === boundMeter && 'The schedule uses this now', meter.path].filter(Boolean).join(' · ') })).sort((a, b) => a.label.localeCompare(b.label))}
          />
        )
      )}
      {meterNote}
      {moved && (
        <Alert color="yellow" title="The meter changed" role="alert">
          {moved} {boundMeter !== null && meterId === boundMeter ? 'The schedule uses' : 'The meter of this service is'} {info?.meter.displayName ?? (meterId === null ? 'none' : 'another one')} now, so the reading was cleared. Enter it again, or choose the meter it came from.
        </Alert>
      )}
      {failed ? <ErrorState {...failed} what="the meter" /> : loading && <LoadingState label="Loading the meter" rows={1} />}
      {info && !loading && (
        <Stack gap="xs">
          <Text fw={500}>{measures === null || alike.length > 1 ? 'Reading at the time' : `${info.meter.displayName} at the time`}</Text>
          <ReadingQuality value={v.readingQuality} onChange={(readingQuality) => set({ readingQuality })} />
          {v.readingQuality === 'unknown' ? (
            <Text c="dimmed">No reading will be recorded.{boundMeter !== null && ' The next reading due stays unknown unless another service supplies one.'}</Text>
          ) : (
            <ReadingField
              info={info} value={v.reading} onChange={(reading) => (setMoved(null), set({ reading }))} error={form.errors.reading}
              description="The number on the counter then. The meter’s current reading does not change." offset={kept ? kept.offset : period ? period.offset : null}
            />
          )}
          {uncounted && untouched && <Uncounted reading={uncounted} info={info} checked={v.recount} onChange={(recount) => set({ recount })} />}
          {choosing && (
            <CounterChoice
              periods={periods} dated={v.service.quality !== 'unknown'} unit={info.unit}
              value={v.offsetId} onChange={(offsetId) => set({ offsetId })} error={form.errors.offsetId}
            />
          )}
        </Stack>
      )}
      <PartyPicker label="Done by" placeholder="Not known" value={v.performerId} onChange={(performerId) => set({ performerId })} error={form.errors.performerId} />
      <MoneyField
        amount={v.amount} currency={v.currency} onAmount={(amount) => set({ amount })} onCurrency={(currency) => set({ currency })}
        amountError={form.errors.amount} currencyError={form.errors.currency}
      />
      <Text c="dimmed" size="sm" mt={-8}>Leave blank if unknown. Enter 0 if it was free. For a shared invoice, enter only this service’s part.</Text>
      <Textarea label="Service notes" autosize minRows={2} {...form.getInputProps('notes')} />
      <EvidenceField performerId={v.performerId} followers={followers} value={v.documentIds} onChange={(update) => form.setValues((now) => ({ ...now, documentIds: update(now.documentIds!) }))} error={form.errors.documentIds} />
    </>
  )
}

/** Says why a stored reading has no total, and lets the owner count one that was right after all. */
function Uncounted({ reading, info: { meter }, checked, onChange }: { reading: NonNullable<Completion['reading']>; info: MeterInfo; checked: boolean; onChange(checked: boolean): void }) {
  // While nothing on the meter waits for review, this one can only have been discarded.
  const readings = useOperation('listReadings', { meterId: meter.id, limit: 1000 }, { enabled: meter.reviewPending })
  const { data } = readings
  if (meter.reviewPending && !data) return <PendingState queries={[readings]} what="what became of this reading" rows={1} />
  if (data?.find((r) => r.id === reading.observationId)?.status === 'held') {
    return (
      <Text>
        This reading is waiting for review, so its total is unknown. <Anchor href={link('meter', { id: meter.id })} target="_blank" rel="noopener" inherit>Review {meter.displayName}</Anchor>
      </Text>
    )
  }
  return (
    <Checkbox
      label="Count this reading" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)}
      description="It was discarded on the meter, so its total is unknown. If the number was right, count it for this service. The meter stays as it is."
    />
  )
}
