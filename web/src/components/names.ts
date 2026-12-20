// Looks up names for IDs. Lists are small enough to hold whole, and every view
// shares the same copy.
import { link } from '../app/router'
import { useRecords } from '../api/queries'
import type { Component, TaskTarget } from '../api/types'

export { parseTarget, targetValue } from '../lib/targets'

export interface NamedTarget {
  value: string
  kind: TaskTarget['kind']
  name: string
  /** Tells apart two units with the same name: model, serial number and place. */
  detail: string
  retired: boolean
}

/** The equipment page for a target, where there is one. */
export const targetHref = (t: TaskTarget) =>
  t.kind === 'component' && t.id ? link('component', { id: t.id }) : t.kind === 'system' ? link('equipment', { view: 'system', system: t.id }) : t.kind === 'location' ? link('equipment', { view: 'location', location: t.id }) : null

/** "Salon" within "Deck" reads "Deck › Salon". */
export function pathNames<T extends { id: string; name: string }>(items: T[], parentOf: (item: T) => string | null): Map<string, string> {
  const byId = new Map(items.map((i) => [i.id, i]))
  const path = (item: T, depth = 0): string => {
    const parent = depth < 20 ? byId.get(parentOf(item) ?? '') : undefined
    return parent ? `${path(parent, depth + 1)} › ${item.name}` : item.name
  }
  return new Map(items.map((i) => [i.id, path(i)]))
}
export const modelText = (c: Pick<Component, 'manufacturer' | 'modelNumber' | 'variant'>) =>
  [c.manufacturer, c.modelNumber, c.variant].filter(Boolean).join(' ')

/** Everything work can be for, sorted by name. Undefined until loaded. */
export function useTargets(): NamedTarget[] | undefined {
  const { data: components } = useRecords('shipkeeperComponents')
  const { data: systems } = useRecords('shipkeeperSystems')
  const { data: locations } = useRecords('shipkeeperLocations')
  if (!components || !systems || !locations) return undefined
  const systemPaths = pathNames(systems, (s) => s.parentSystemId)
  const places = pathNames(locations, (l) => l.parentLocationId)
  const parent = (path: string) => path.split(' › ').slice(0, -1).join(' › ')
  const sort = (list: NamedTarget[]) => list.sort((a, b) => a.name.localeCompare(b.name))
  return [
    { value: 'vessel', kind: 'vessel', name: 'Vessel', detail: 'The boat as a whole', retired: false },
    ...sort(
      components.map((c) => ({
        value: `component:${c.id}`, kind: 'component' as const, name: c.displayName, retired: c.status === 'retired',
        detail: [modelText(c), c.serialNumber && `S/N ${c.serialNumber}`, places.get(c.locationId ?? '')].filter(Boolean).join(' · ')
      }))
    ),
    ...sort(systems.map((s) => ({ value: `system:${s.id}`, kind: 'system' as const, name: s.name, detail: parent(systemPaths.get(s.id)!), retired: false }))),
    ...sort(locations.map((l) => ({ value: `location:${l.id}`, kind: 'location' as const, name: l.name, detail: parent(places.get(l.id)!), retired: false })))
  ]
}
/** A party's name, or undefined until loaded. */
export function usePartyName(id: string | null | undefined): string | undefined {
  const { data } = useRecords('shipkeeperParties')
  return id ? data?.find((p) => p.id === id)?.displayName : undefined
}
