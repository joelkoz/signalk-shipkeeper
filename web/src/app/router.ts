// A small hash router. Each address has a name, typed path parameters and typed
// filters, so a link to the wrong place is a compile error.
import { useSyncExternalStore } from 'react'
import { uuid } from '../lib/uuid'

// Filters in the address

interface Param<T> {
  parse(text: string): T | undefined
}
export const text: Param<string> = { parse: (t) => t || undefined }
export const flag: Param<boolean> = { parse: (t) => (t === 'true' ? true : t === 'false' ? false : undefined) }
export const count: Param<number> = {
  parse: (t) => (/^\d{1,6}$/.test(t) && Number(t) > 0 ? Number(t) : undefined)
}
export const oneOf = <const V extends readonly string[]>(values: V): Param<V[number]> => ({
  parse: (t) => (values.includes(t) ? t : undefined)
})

type Shape = Record<string, Param<unknown>>
type SearchOf<S extends Shape> = { [K in keyof S]?: S[K] extends Param<infer T> ? T : never }
type Names<P extends string> = P extends `${string}:${infer N}/${infer Rest}` ? N | Names<`/${Rest}`> : P extends `${string}:${infer N}` ? N : never
type ParamsOf<P extends string> = { [K in Names<P>]: string }

interface Route<P extends string, S extends Shape> {
  path: P
  search: S
}
const route = <const P extends string, S extends Shape = Record<never, never>>(path: P, search = {} as S): Route<P, S> => ({ path, search })

// Every address in the app. Fixed paths come before paths with parameters.

const STATUSES = ['overdue', 'due', 'uncertain', 'upcoming', 'undated'] as const
export const workSearch = {
  status: oneOf(STATUSES),
  category: oneOf(['maintenance', 'repair', 'inspection', 'upgrade', 'administrative', 'none']),
  severity: oneOf(['critical', 'major', 'minor', 'cosmetic', 'none']),
  priority: oneOf(['urgent', 'high', 'normal', 'low']),
  /** A party ID, or `none` for unassigned work. */
  assignee: text,
  /** `vessel`, or a kind and ID such as `component:…`. */
  target: text,
  /** Leaves out the parts of a component target. */
  exact: flag,
  /** Lists canceled work instead of outstanding work. */
  state: oneOf(['canceled']),
  /** Canceled work only. */
  search: text,
  /** Every task, even when a saved filter is the default. */
  all: flag,
  /** The saved filter these criteria came from. */
  saved: text,
  view: oneOf(['flat']),
  page: count,
  size: count
}

/** What the equipment tree shows. The pages beside it keep this. */
export const equipmentSearch = {
  /** The tree used last when left out. */
  view: oneOf(['system', 'location']),
  search: text,
  /** Installed units when left out. */
  status: oneOf(['retired', 'all'])
}
const modelSearch = { search: text }
const peopleSearch = { search: text }
const scheduleSearch = { status: oneOf(['suspended', 'retired']), search: text, component: text }
export const historySearch = {
  sort: oneOf(['recorded']), component: text, exact: flag, category: workSearch.category, assignee: text, performer: text,
  search: text, from: text, through: text, undated: flag, page: count, size: count
}

export const ROUTES = {
  dashboard: route('/'),
  more: route('/more'),
  work: route('/tasks', workSearch),
  newTask: route('/tasks/new', {
    /** Makes the new task a step of this job. */
    parent: text,
    /** Follows up on this completed task. */
    followUp: text,
    /** What the new task is for. `target` is the list's filter. */
    for: text,
    ...workSearch
  }),
  editTask: route('/tasks/:id/edit', workSearch),
  task: route('/tasks/:id', workSearch),
  upcoming: route('/upcoming', {
    /** `ready` is due with no task yet. `unclear` needs more information. */
    show: oneOf(['all', 'future', 'ready', 'unclear']),
    component: text,
    /** Leaves out the parts of the component. */
    exact: flag
  }),
  equipment: route('/equipment', equipmentSearch),
  newComponent: route('/equipment/new', { system: text, location: text, parent: text, ...equipmentSearch }),
  system: route('/equipment/systems/:id', equipmentSearch),
  location: route('/equipment/locations/:id', equipmentSearch),
  models: route('/equipment/models', modelSearch),
  newModel: route('/equipment/models/new', {
    /** Starts a variant of this model. */
    like: text,
    ...modelSearch
  }),
  newRecommendation: route('/equipment/models/:model/recommendations/new', modelSearch),
  recommendation: route('/equipment/models/:model/recommendations/:id', modelSearch),
  model: route('/equipment/models/:id', modelSearch),
  /** A meter belongs to a piece of equipment (D17), so its page is in Equipment. */
  meter: route('/equipment/meters/:id', equipmentSearch),
  editComponent: route('/equipment/:id/edit', { exact: flag, ...equipmentSearch }),
  changeModel: route('/equipment/:id/model'),
  retire: route('/equipment/:id/retire'),
  replace: route('/equipment/:id/replace'),
  component: route('/equipment/:id', { exact: flag, ...equipmentSearch }),
  schedules: route('/schedules', scheduleSearch),
  newSchedule: route('/schedules/new', { target: text, ...scheduleSearch }),
  reviewConflict: route('/schedules/:id/review'),
  editSchedule: route('/schedules/:id/edit', scheduleSearch),
  schedule: route('/schedules/:id', scheduleSearch),
  history: route('/history', historySearch),
  newService: route('/history/new', { schedule: text, target: text, ...historySearch }),
  service: route('/history/:id', historySearch),
  documents: route('/documents', { search: text }),
  document: route('/documents/:id', { search: text }),
  people: route('/people', peopleSearch),
  person: route('/people/:id', peopleSearch),
  settings: route('/settings'),
  generation: route('/settings/generation'),
  generationRun: route('/settings/generation/:id')
} as const

export type RouteName = keyof typeof ROUTES

/** What an add form starts with. Two addresses that differ in these are two different forms. */
const PREFILL: Partial<Record<RouteName, string[]>> = {
  newTask: ['parent', 'followUp', 'for'],
  newComponent: ['system', 'location', 'parent'],
  newModel: ['like'],
  newSchedule: ['target'],
  newService: ['schedule', 'target']
}
/** The filters of a page that belong to it, not to the list beside it. */
const OWN: Partial<Record<RouteName, string[]>> = { ...PREFILL, component: ['exact'], editComponent: ['exact'] }
const pick = (search: object, keys: string[] | undefined) => Object.fromEntries((keys ?? []).map((k) => [k, (search as Record<string, unknown>)[k]]))
/** The values an add form starts with, which tell one add form from another. Empty for any other page. */
export const prefillOf = (m: Match) => (PREFILL[m.name] ? JSON.stringify(pick(m.search, PREFILL[m.name])) : '')
/** A page's own filters left out, so what remains is the list's. */
export function listPart<S extends object>(name: RouteName, search: S): S {
  const own = new Set(OWN[name] ?? [])
  return Object.fromEntries(Object.entries(search).filter(([k, v]) => !own.has(k) && v !== undefined)) as S
}
export type Params<N extends RouteName> = ParamsOf<(typeof ROUTES)[N]['path']>
export type Search<N extends RouteName> = SearchOf<(typeof ROUTES)[N]['search']>
/** What a link to a route takes: path parameters are required, filters are optional. */
export type Target<N extends RouteName> = Params<N> & Search<N>
type LinkArgs<N extends RouteName> = keyof Params<N> extends never ? [target?: Target<N>] : [target: Target<N>]

/** The address of a page, for `href` or `navigate`. */
export function link<N extends RouteName>(name: N, ...[target]: LinkArgs<N>): string {
  const rest = { ...(target as Record<string, unknown> | undefined) }
  const path = ROUTES[name].path.replace(/:(\w+)/g, (_, key: string) => {
    const value = rest[key]
    delete rest[key]
    return encodeURIComponent(String(value))
  })
  const params = new URLSearchParams()
  for (const key of Object.keys(ROUTES[name].search)) if (rest[key] !== undefined && rest[key] !== null) params.set(key, String(rest[key]))
  const query = params.toString()
  return `#${path}${query ? `?${query}` : ''}`
}

export type Match = { [N in RouteName]: { name: N; params: Params<N>; search: Search<N> } }[RouteName]

export function match(hash: string): Match | null {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?', 2)
  const parts = (path || '/').replace(/(.)\/$/, '$1').split('/')
  for (const name of matchOrder) {
    const pattern = ROUTES[name].path.split('/')
    if (pattern.length !== parts.length) continue
    const params: Record<string, string> = {}
    const fits = pattern.every((p, i) => {
      if (!p.startsWith(':')) return p === parts[i]
      try {
        params[p.slice(1)] = decodeURIComponent(parts[i]!)
      } catch {
        return false
      }
      return parts[i] !== ''
    })
    if (!fits) continue
    const search: Record<string, unknown> = {}
    const given = new URLSearchParams(query)
    for (const [key, param] of Object.entries(ROUTES[name].search as Shape)) {
      const value = given.get(key)
      const parsed = value === null ? undefined : param.parse(value)
      if (parsed !== undefined) search[key] = parsed
    }
    return { name, params, search } as unknown as Match
  }
  return null
}
/** Fixed paths first, so /tasks/new is never read as a task called "new". */
const matchOrder = (Object.keys(ROUTES) as RouteName[]).sort(
  (a, b) => Number(ROUTES[a].path.includes(':')) - Number(ROUTES[b].path.includes(':'))
)

// Moving around

/** Scroll positions by history entry, so Back returns to the same place. */
const SCROLL_KEY = 'shipkeeper:scroll'
const positions: Record<string, number> = readPositions()
function readPositions() {
  try {
    return JSON.parse(sessionStorage.getItem(SCROLL_KEY) ?? '{}') as Record<string, number>
  } catch {
    return {}
  }
}
interface Entry {
  key: string
  /** Pages opened before this one. Above zero, Back stays in the app. */
  index: number
  /** The address this page was opened from. */
  from?: string
  /** Chosen in the list beside it, so the page before this one is not that list. */
  listed?: boolean
}
const entry = () => history.state as Entry | null
/** The key of this history entry. A new entry, as from a clicked link, gets one now. */
function enter(index: number): Entry {
  const known = entry()
  if (known) return known
  const made: Entry = { key: uuid().slice(0, 8), index, ...(index > 0 ? { from: hash } : {}) }
  history.replaceState(made, '')
  return made
}

let hash = window.location.hash
let at: Entry = { key: '', index: 0 }
const listeners = new Set<() => void>()
let cancelRestore = () => {}

function moved(previousPath: string, returning: boolean) {
  cancelRestore()
  const known = positions[at.key]
  if (returning && known !== undefined) cancelRestore = restoreScroll(known)
  else if (previousPath !== pathOf(hash)) window.scrollTo(0, 0)
  for (const listener of [...listeners]) listener()
}
const pathOf = (h: string) => h.split('?', 1)[0]

/** Scrolls once the page is tall enough, unless the user scrolls first. */
function restoreScroll(top: number): () => void {
  const attempt = () => {
    window.scrollTo(0, top)
    if (Math.abs(window.scrollY - top) < 2) stop()
  }
  const observer = new ResizeObserver(attempt)
  const stop = () => {
    observer.disconnect()
    for (const type of ['wheel', 'touchstart', 'keydown']) window.removeEventListener(type, stop)
  }
  for (const type of ['wheel', 'touchstart', 'keydown']) window.addEventListener(type, stop, { passive: true })
  observer.observe(document.body)
  return stop
}

export function startRouter() {
  history.scrollRestoration = 'manual'
  at = enter(0)
  if (positions[at.key] !== undefined) cancelRestore = restoreScroll(positions[at.key]!)
  window.addEventListener('popstate', () => {
    const previous = pathOf(hash)!
    const returning = entry() !== null
    const next = enter(at.index + 1)
    if (next.key === at.key) return
    if (pageOf(window.location.hash) !== pageOf(hash) && !mayLeave()) return history.go(at.index - next.index)
    at = next
    hash = window.location.hash
    moved(previous, returning)
  })
  window.addEventListener('scroll', () => void (positions[at.key] = window.scrollY), { passive: true })
  window.addEventListener('pagehide', () => sessionStorage.setItem(SCROLL_KEY, JSON.stringify(positions)))
}

/**
 * Goes to an address from `link`. `replace` leaves no entry to go back to.
 * `listed` says it was chosen in the list beside it.
 */
export function navigate(to: string, { replace = false, listed = false } = {}) {
  if (to === window.location.hash) return
  const previous = pathOf(hash)!
  if (pageOf(to) !== pageOf(hash) && !mayLeave()) return
  if (replace) history.replaceState(listed ? { ...entry(), listed } : history.state, '', to)
  else history.pushState(null, '', to)
  at = enter(at.index + 1)
  hash = window.location.hash
  moved(previous, false)
}
/**
 * Goes back if the previous page was in this app, otherwise to a sensible parent.
 * An entry chosen while the list was beside it goes to that list, as on a screen that has since narrowed.
 */
export function back(fallback: string) {
  if (at.index > 0 && !at.listed) history.back()
  else navigate(fallback, { replace: true })
}

/** Goes up to the page that `home` names: back to it if it came just before, and otherwise to it. */
export function goUp(home: string) {
  if (at.index > 0 && at.from !== undefined && pathOf(at.from) === pathOf(home)) history.back()
  else navigate(home, { replace: true })
}
/** This page was chosen in the list beside it. */
export const chosenInList = () => at.listed === true
/** The same page with other filters for the list beside it. */
export function here(list: object): string {
  const m = current()
  if (!m) return hash
  return link(m.name as 'work', { ...(m.params as object), ...list, ...pick(m.search, OWN[m.name]) } as never)
}
/** One add form is not another, though the path is the same. */
function pageOf(h: string) {
  const m = match(h)
  return `${pathOf(h)} ${m ? prefillOf(m) : ''}`
}

// Unsaved entries

const drafts = new Set<() => boolean>()
/** Whether leaving the page would lose something a person entered. */
export const hasDraft = () => [...drafts].some((unsaved) => unsaved())
const mayLeave = () => !hasDraft() || window.confirm('Leave without saving your entries?')
/** Asks before leaving the page while `unsaved` says there is something to lose. Returns the undo. */
export function guardDraft(unsaved: () => boolean): () => void {
  const closing = (event: BeforeUnloadEvent) => {
    if (unsaved()) event.preventDefault()
  }
  drafts.add(unsaved)
  window.addEventListener('beforeunload', closing)
  return () => {
    drafts.delete(unsaved)
    window.removeEventListener('beforeunload', closing)
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
let cached: { hash: string; match: Match | null } | null = null
const current = () => {
  if (cached?.hash !== hash) cached = { hash, match: match(hash) }
  return cached.match
}
/** Where the app is now. Null for an unknown address. */
export const useLocation = () => useSyncExternalStore(subscribe, current)
/** The current route's parameters and filters, inside a view of that route. */
export function useRoute<N extends RouteName>(...names: N[]): Extract<Match, { name: N }> {
  const here = useLocation()
  if (!here || !(names as string[]).includes(here.name)) throw new Error(`This view belongs to ${names.join(' or ')}`)
  return here as Extract<Match, { name: N }>
}
export const currentHash = () => hash
/** The address without its filters, which change while staying on a page. */
export const currentPath = () => pathOf(hash)!
