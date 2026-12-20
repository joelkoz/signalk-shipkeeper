import { useQueries } from '@tanstack/react-query'
import { useRef } from 'react'
import { request } from '../api/client'
import { useRecords } from '../api/queries'
import type { Meter } from '../api/types'
import { type DisplayUnit, type ServerUnits, displayUnit } from '../lib/units'

export interface MeterInfo {
  meter: Meter
  /** How to show and read its values. Stored values never change with this. */
  unit: DisplayUnit
}

/**
 * Every meter by ID with its display unit. Undefined until every unit is known,
 * because a number typed under the wrong unit would be stored wrongly. In a
 * form, use `useFormMeters`.
 */
export function useMeters(): Map<string, MeterInfo> | undefined {
  const settled = useRef<Map<string, MeterInfo>>(undefined)
  const { data: meters } = useRecords('shipkeeperMeters')
  const paths = [...new Set((meters ?? []).flatMap((m) => (m.path ? [m.path] : [])))]
  const units = useQueries({
    queries: paths.map((path) => ({
      queryKey: ['units', path],
      staleTime: 60_000,
      refetchOnWindowFocus: true,
      // A missing path or metadata just means the standard units apply.
      queryFn: async ({ signal }: { signal: AbortSignal }): Promise<ServerUnits | null> => {
        const { status, body } = await request(`/signalk/v1/api/vessels/self/${path.split('.').map(encodeURIComponent).join('/')}/meta`, { signal })
        return status === 200 && typeof body === 'object' ? (body as ServerUnits) : null
      }
    }))
  })
  // While the unit of a newly connected meter loads, the others stay as they were.
  if (meters && !units.some((u) => u.isPending)) {
    const byPath = new Map(paths.map((path, i) => [path, units[i]?.data]))
    settled.current = new Map(meters.map((meter) => [meter.id, { meter, unit: displayUnit(meter.quantity, meter.path ? byPath.get(meter.path) : null) }]))
  }
  return settled.current
}

/**
 * The same, but each meter keeps the unit it had when the form first showed it.
 * Otherwise a changed preference would give a typed number another meaning.
 * Call it in a component that lives as long as the form.
 */
export function useFormMeters(): Map<string, MeterInfo> | undefined {
  const meters = useMeters()
  const fixed = useRef(new Map<string, DisplayUnit>())
  if (!meters) return undefined
  return new Map(
    [...meters].map(([id, { meter, unit }]) => {
      if (!fixed.current.has(id)) fixed.current.set(id, unit)
      return [id, { meter, unit: fixed.current.get(id)! }]
    })
  )
}
