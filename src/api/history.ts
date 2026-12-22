// Finds the last recorded value of a path through the Signal K History API.
import { Temporal } from '@js-temporal/polyfill'
import type { Path } from '@signalk/server-api'
import type { HistoryApi } from '@signalk/server-api/history'

/** A value and when its source reported it. */
export interface Sample {
  value: number
  /** Milliseconds since 1970. */
  at: number
}

const DAY = 86_400
/** Most meters were read lately, so look at the last day first. Then go back in steps some providers cap at 30 days. */
const FIRST_LOOK = DAY
const STEP = 30 * DAY
const REACH = 2 * 365 * DAY
/** Enough to find the right moment in a few queries, without asking any provider for a long answer. */
const BUCKETS = 500

/**
 * The last value recorded after `since`, or null if there is none.
 *
 * A provider answers in buckets, dates each by its edge, and may average the
 * long ones. So long buckets only show where to look. The value and its time
 * come from a bucket of one second. Rejects once `signal` aborts.
 */
export async function lastRecorded(
  history: Pick<HistoryApi, 'getValues'>,
  path: string,
  { since, now, signal }: { since: number | null; now: number; signal: AbortSignal }
): Promise<Sample | null> {
  let to = Math.floor(now / 1000)
  const oldest = Math.max(to - REACH, since === null ? 0 : Math.floor(since / 1000))
  for (let span = FIRST_LOOK; to > oldest; span = STEP) {
    const from = Math.max(oldest, to - span)
    const found = await lastBetween(history, path, from, to, signal)
    if (found !== undefined) return found
    to = from
  }
  return null
}

/** Undefined if nothing was recorded then. Null if something was, but no exact value is left. */
async function lastBetween(
  history: Pick<HistoryApi, 'getValues'>,
  path: string,
  from: number,
  to: number,
  signal: AbortSignal
): Promise<Sample | null | undefined> {
  let [start, end] = [from, to]
  for (;;) {
    const resolution = Math.max(1, Math.ceil((end - start) / BUCKETS))
    const last = await lastBucket(history, path, start, end, resolution, signal)
    if (last === null) return start === from && end === to ? undefined : null
    if (resolution === 1) return last
    // The date may be either edge of the bucket, so look on both sides.
    start = Math.max(from, Math.floor(last.at / 1000) - resolution)
    end = Math.min(to, Math.ceil(last.at / 1000) + resolution)
  }
}

async function lastBucket(
  history: Pick<HistoryApi, 'getValues'>,
  path: string,
  from: number,
  to: number,
  resolution: number,
  signal: AbortSignal
): Promise<Sample | null> {
  // Both ends, because providers disagree on the unit of a duration.
  const { data } = await unlessAborted(signal, () =>
    history.getValues({
      from: Temporal.Instant.fromEpochMilliseconds(from * 1000),
      to: Temporal.Instant.fromEpochMilliseconds(to * 1000),
      resolution,
      pathSpecs: [{ path: path as Path, aggregate: 'last', parameter: [] }]
    })
  )
  let last: Sample | null = null
  for (const [time, value] of data) {
    const at = Date.parse(time)
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue
    // Also drops a date that can't be read.
    if (!(at >= (from - resolution) * 1000 && at <= (to + resolution) * 1000)) continue
    if (last === null || at >= last.at) last = { value, at }
  }
  return last
}

/** Stops waiting when the signal aborts. A provider can't be told to stop working. */
export function unlessAborted<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    // In a function of its own, so that a provider that throws is a rejection too.
    const run = async () => work()
    run()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort))
  })
}
