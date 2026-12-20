// The three ways to browse equipment, as trees.
import { type Search } from '../../app/router'
import type { Component, Location, System } from '../../api/types'
import { Store } from '../../lib/store'

export type EquipmentSearch = Search<'equipment'>
export type Dimension = 'system' | 'location' | 'assembly'
export const DIMENSIONS: { value: Dimension; label: string; all: string; none: string }[] = [
  { value: 'system', label: 'System', all: 'All systems', none: 'No systems yet.' },
  { value: 'location', label: 'Location', all: 'All locations', none: 'No locations yet.' },
  { value: 'assembly', label: 'Assembly', all: 'All assemblies', none: 'No unit has parts yet.' }
]

export interface Branch {
  id: string
  name: string
  children: Branch[]
}

/** Nests items under their parents, sorted by name. An item whose parent is absent is at the top. */
export function toBranches<T extends { id: string }>(items: T[], name: (item: T) => string, parent: (item: T) => string | null): Branch[] {
  const nodes = new Map(items.map((i) => [i.id, { id: i.id, name: name(i), children: [] as Branch[] }]))
  const top: Branch[] = []
  for (const item of items) (nodes.get(parent(item) ?? '')?.children ?? top).push(nodes.get(item.id)!)
  const sort = (list: Branch[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
    list.forEach((b) => sort(b.children))
    return list
  }
  return sort(top)
}
export const systemBranches = (systems: System[]) => toBranches(systems, (s) => s.name, (s) => s.parentSystemId)
export const locationBranches = (locations: Location[]) => toBranches(locations, (l) => l.name, (l) => l.parentLocationId)
export const unitBranches = (units: Component[]) => toBranches(units, (u) => u.displayName, (u) => u.parentComponentId)
/** Only units with parts are worth browsing. The parts themselves are in the results. */
export const assemblyBranches = (units: Component[]): Branch[] => {
  const prune = (list: Branch[]): Branch[] => list.filter((b) => b.children.length).map((b) => ({ ...b, children: prune(b.children) }))
  return prune(unitBranches(units))
}

/** From the top down to a branch, including it. Empty when it is not there. */
export function trail(branches: Branch[], id: string | undefined): Branch[] {
  for (const branch of branches) {
    if (branch.id === id) return [branch]
    const below = trail(branch.children, id)
    if (below.length) return [branch, ...below]
  }
  return []
}

/** Open branches, kept while the app is open so that Back finds them as they were. */
const KEY = 'shipkeeper:branches'
const stored = () => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}
export const openBranches = new Store<ReadonlySet<string>>(new Set(stored()))
openBranches.subscribe((open) => sessionStorage.setItem(KEY, JSON.stringify([...open])))
export function setOpen(ids: string[], open: boolean) {
  const next = new Set(openBranches.get())
  if (ids.every((id) => next.has(id) === open)) return
  for (const id of ids) open ? next.add(id) : next.delete(id)
  openBranches.set(next)
}
