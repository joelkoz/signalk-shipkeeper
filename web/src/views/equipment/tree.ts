// The equipment tree (D83): the systems or locations, the units in them and the
// parts of those units.
import type { Component } from '../../api/types'
import type { Search } from '../../app/router'
import { excerptOf, finds } from '../../lib/search'
import { Store } from '../../lib/store'

export type EquipmentSearch = Search<'equipment'>
export type View = 'system' | 'location'

export interface Place {
  id: string
  name: string
  parentId: string | null
}
export interface Node {
  /** Where this row is. A unit can have several rows, each with its own key. */
  key: string
  id: string
  kind: View | 'component' | 'none'
  name: string
  unit?: Component
  /** The words around a match in the notes, when nothing else in the row explains it. */
  notes?: string
  /** False for a row shown only because of what is beneath it. */
  match: boolean
  children: Node[]
}
export interface TreeFilter {
  search: string
  status: 'installed' | 'retired' | 'all'
}
/** Whether the filter hides places that have nothing to show. */
export const narrows = ({ search, status }: TreeFilter) => search.trim() !== '' || status === 'retired'

const byName = (a: { name: string; id: string }, b: { name: string; id: string }) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)

/**
 * A unit is listed under the unit it belongs to. It is also listed under each of
 * its own places, unless a unit it is part of is already there. `open` is the
 * unit open beside the tree.
 */
export function equipmentTree(view: View, places: Place[], units: Component[], filter: TreeFilter, open?: string): Node[] {
  const sought = filter.search.trim()
  const found = (...texts: (string | null | undefined)[]) => finds(sought, ...texts)
  const identity = (u: Component) => [u.displayName, u.manufacturer, u.modelNumber, u.variant, u.serialNumber]
  const wanted = (u: Component) => (filter.status === 'all' || u.status === filter.status) && found(...identity(u), u.notes)
  const narrowed = narrows(filter)

  const unitById = new Map(units.map((u) => [u.id, u]))
  const placeIds = new Set(places.map((p) => p.id))
  const own = (u: Component) => (view === 'system' ? u.systemIds : u.locationId ? [u.locationId] : []).filter((id) => placeIds.has(id))
  const group = <T>(items: T[], key: (item: T) => string) => {
    const groups = new Map<string, T[]>()
    for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
    return groups
  }
  const parent = (u: Component) => (u.parentComponentId ? unitById.get(u.parentComponentId) : undefined)
  const parts = group(units, (u) => parent(u)?.id ?? '')
  const below = group(places, (p) => (p.parentId && placeIds.has(p.parentId) ? p.parentId : ''))
  const partOfSomethingIn = (u: Component, place: string) => {
    // The server refuses loops. The limit is only insurance.
    for (let at = parent(u), steps = 0; at && steps < 100; at = parent(at), steps++) if (own(at).includes(place)) return true
    return false
  }
  const inPlace = new Map<string, Component[]>()
  for (const u of units) for (const place of own(u)) if (!partOfSomethingIn(u, place)) inPlace.set(place, [...(inPlace.get(place) ?? []), u])

  const keep = (nodes: (Node | null)[]) => nodes.filter((n): n is Node => n !== null).sort(byName)
  const unitNode = (u: Component, above: string): Node | null => {
    const key = `${above}/${u.id}`
    const children = keep((parts.get(u.id) ?? []).map((p) => unitNode(p, key)))
    const match = wanted(u)
    // The unit that is open stays, dimmed, unless a search leaves it out.
    return match || children.length || (u.id === open && sought === '') ? { key, id: u.id, kind: 'component', name: u.displayName, unit: u, match, children, ...(match && u.notes && sought && !found(...identity(u)) ? { notes: excerptOf(sought, u.notes, ...identity(u)) } : {}) } : null
  }
  const placeNode = (p: Place, above: string): Node | null => {
    const key = `${above}/${p.id}`
    // Smaller places first, then the equipment right here.
    const children = [...keep((below.get(p.id) ?? []).map((b) => placeNode(b, key))), ...keep((inPlace.get(p.id) ?? []).map((u) => unitNode(u, key)))]
    const match = !narrowed || (sought !== '' && found(p.name))
    return match || children.length ? { key, id: p.id, kind: view, name: p.name, match, children } : null
  }
  const top = keep((below.get('') ?? []).map((p) => placeNode(p, view)))
  const loose = keep((parts.get('') ?? []).filter((u) => own(u).length === 0).map((u) => unitNode(u, 'none')))
  return loose.length ? [...top, { key: 'none', id: 'none', kind: 'none', name: view === 'system' ? 'No system' : 'No location', match: false, children: loose }] : top
}

/** The rows from the top down to the first one that fits, including it. Empty when there is none. */
export function trail(nodes: Node[], fits: (node: Node) => boolean): Node[] {
  for (const node of nodes) {
    if (fits(node)) return [node]
    const beneath = trail(node.children, fits)
    if (beneath.length) return [node, ...beneath]
  }
  return []
}
/** Every row, from the top down. */
export const allNodes = (nodes: Node[]): Node[] => nodes.flatMap((n) => [n, ...allNodes(n.children)])
/** How many units are listed, each counted once. */
export const unitCount = (nodes: Node[]) => new Set(allNodes(nodes).flatMap((n) => (n.unit && n.match ? [n.id] : []))).size

/** How a row is named in `ListDetail`, which has units, systems and locations to choose from. */
export const rowId = (kind: Node['kind'], id: string) => (kind === 'component' ? id : `${kind}/${id}`)

// Kept until the browser tab is closed, so that coming back finds the tree as it was.
const stored = <T>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(sessionStorage.getItem(key) ?? 'null') as T | null) ?? fallback
  } catch {
    return fallback
  }
}
const OPEN = 'shipkeeper:branches'
const VIEW = 'shipkeeper:equipment-view'
export const openRows = new Store<ReadonlySet<string>>(new Set(stored<string[]>(OPEN, [])))
export function setOpen(keys: string[], open: boolean) {
  const next = new Set(openRows.get())
  if (keys.every((key) => next.has(key) === open)) return
  for (const key of keys) open ? next.add(key) : next.delete(key)
  openRows.set(next)
  sessionStorage.setItem(OPEN, JSON.stringify([...next]))
}
/** The row someone chose, for a unit that has more than one. */
export const chosenRow = new Store<string | null>(null)
let view = stored<View>(VIEW, 'system')
export const viewBefore = () => view
export function rememberView(next: View) {
  if (next === view) return
  view = next
  sessionStorage.setItem(VIEW, JSON.stringify(next))
}
