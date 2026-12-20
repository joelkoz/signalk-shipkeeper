// The vessel's date decides what is due (D68), so everything derived from it is
// refreshed when that date changes, and every few minutes for readings that go
// stale with age.
import type { QueryClient } from '@tanstack/react-query'
import { serverNow } from '../api/client'
import { useOperation } from '../api/queries'
import type { GenerationStatus } from '../api/types'
import { dateIn, untilMidnight } from '../lib/dates'

const CHECK_MS = 5 * 60_000

export interface Vessel {
  /** The date aboard, YYYY-MM-DD. */
  today: string
  timeZone: string
  /** Whether this device's calendar shows a different date. */
  differs: boolean
}
/** Undefined until the server has supplied it. Never fall back to the browser's date. */
export function useVessel(): Vessel | undefined {
  const { data } = useOperation('getGenerationStatus', {})
  if (!data) return undefined
  const { vesselDate, serverTimeZone } = data.settings
  return {
    today: vesselDate,
    timeZone: serverTimeZone,
    differs: dateIn(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone) !== vesselDate
  }
}

export function watchVesselDay(client: QueryClient) {
  const plan = () => {
    const status = client.getQueryData<GenerationStatus>(['op', 'getGenerationStatus', {}])
    const midnight = status ? untilMidnight(serverNow(), status.settings.serverTimeZone) + 1500 : CHECK_MS
    setTimeout(() => {
      void client.invalidateQueries({ queryKey: ['op'] })
      plan()
    }, Math.min(midnight, CHECK_MS))
  }
  plan()
}
