// What settling a meter's held readings would do. It runs the real operation and
// rolls it back, so the answer follows the same rules.
import type { Caller, Core } from './core.js'
import { invalid } from './errors.js'
import type { Meters } from './meters.js'

type Reset = Omit<Parameters<Meters['confirmReset']>[2], 'expectedRevision' | 'reason'>
export interface MeterReviewInput {
  expectedRevision: number
  reset?: Reset
  discard?: 'held' | 'lastAccepted'
  observationId?: string
  reviewedIds?: string[]
}
export interface MeterReviewPreview {
  physicalReading: number | null
  cumulativeReading: number | null
  currentOffset: number
  /** The readings waiting now, oldest first. */
  readings: Array<{
    observationId: string
    physicalReading: number
    observedAt: string
    outcome: 'accepted' | 'dismissed' | 'held'
    cumulativeReading: number | null
  }>
}

export function previewMeterReview(core: Core, meters: Meters, caller: Caller, meterId: string, input: MeterReviewInput): MeterReviewPreview {
  const { expectedRevision, reset, discard, observationId, reviewedIds } = input
  if (Boolean(reset) === Boolean(discard)) throw invalid('reset', 'Preview either a reset or a discard')
  const all = () => meters.observations(meterId, Number.MAX_SAFE_INTEGER)
  const held = all().filter((o) => o.status === 'held').reverse()
  return core.preview(() => {
    if (reset) meters.confirmReset(caller, meterId, { ...reset, expectedRevision, reviewedIds, reason: 'Preview' })
    else meters.dismissReadings(meterId, expectedRevision, discard, observationId, reviewedIds)
    const after = new Map(all().map((o) => [o.id, o]))
    const { physicalReading, cumulativeReading, currentOffset } = meters.get(meterId)
    return {
      physicalReading,
      cumulativeReading,
      currentOffset,
      readings: held.map((o) => ({
        observationId: o.id,
        physicalReading: o.physicalReading,
        observedAt: o.observedAt,
        outcome: after.get(o.id)!.status,
        cumulativeReading: after.get(o.id)!.cumulativeReading
      }))
    }
  })
}
