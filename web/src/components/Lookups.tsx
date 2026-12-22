import type { ReactNode } from 'react'
import { useRecords } from '../api/queries'
import { StandIn } from './standIn'
import { PendingState } from './states'
import { type MeterInfo, useFormMeters } from './useMeters'

/**
 * Waits for the meters, and the names of units and places, that its content
 * refers to. Nothing then looks unknown only because it has not loaded, and a
 * failure says so. Put it around a form, so units stay fixed while it is open.
 */
export function Lookups({ names = false, header, children }: { names?: boolean; /** The page's heading, for while its own cannot be shown. */ header?: ReactNode; children(meters: Map<string, MeterInfo>): ReactNode }) {
  const meters = useFormMeters()
  const queries = [useRecords('shipkeeperMeters'), useRecords('shipkeeperComponents'), useRecords('shipkeeperSystems'), useRecords('shipkeeperLocations')]
  const needed = names ? queries : queries.slice(0, 1)
  if (!meters || needed.some((q) => q.data === undefined)) return <><StandIn value={true}>{header}</StandIn><PendingState queries={needed} what={names ? 'names and meters' : 'meters'} /></>
  return <>{children(meters)}</>
}
