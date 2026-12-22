import { useQueries } from '@tanstack/react-query'
import { useState } from 'react'
import { call } from '../api/client'
import type { Meter, Result } from '../api/types'

export type CurrentReading = Result<'getCurrentReading'>
let openings = 0

/**
 * What Signal K shows now for the meters a form asks about, by meter (D88). Read
 * anew each time a form opens. Undefined while an answer is awaited, which takes a
 * few seconds at most. A form that is open already stays as it is meanwhile. One that is missing did not answer, or is read by hand.
 * Pass undefined while it is not known yet which meters those are.
 */
export function useCurrentReadings(meters: Pick<Meter, 'id' | 'path' | 'currentOffset'>[] | undefined): Map<string, CurrentReading> | undefined {
  const [opening] = useState(() => ++openings)
  const connected = (meters ?? []).filter((m) => m.path !== null)
  const answers = useQueries({
    queries: connected.map(({ id, path, currentOffset }) => ({
      // Read again after a counter change, because the number of the old one says nothing about the new one.
      queryKey: ['current', id, path, currentOffset, opening],
      queryFn: ({ signal }: { signal: AbortSignal }) => call('getCurrentReading', { meterId: id }, { signal }),
      staleTime: Infinity,
      gcTime: 0,
      // The latest stored reading does as well, so nobody waits for another try.
      retry: false
    }))
  })
  return meters !== undefined && !answers.some((a) => a.isPending) ? new Map(answers.flatMap(({ data }) => (data ? [[data.meterId, data]] : []))) : undefined
}

/** The reading that Signal K shows, if there is one to suggest. */
export const shownBySignalK = (current: CurrentReading | undefined) =>
  current && (current.source === 'history' || current.source === 'live') && !current.needsReview && current.physicalReading !== null ? { ...current, physicalReading: current.physicalReading } : null
