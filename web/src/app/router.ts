// A small hash router. Each address has a name, typed path parameters and typed
// filters, so a link to the wrong place is a compile error.
import { type MouseEvent, useSyncExternalStore } from 'react'
import { allowed } from '../lib/embedded'
import { uuid } from '../lib/uuid'

// Filters in the address

interface Param<T> {
  /** `all` has every value, for a filter that the address can name more than once. */
  parse(text: string, all: string[]): T | undefined
}
export const text: Param<string> = { parse: (t) => t || undefined }
/** Any number of values, each of which can hold any character. */
export const texts: Param<string[]> = { parse: (_, all) => (all.some(Boolean) ? all.filter(Boolean) : undefined) }
export const flag: Param<boolean> = { parse: (t) => (t === 'true' ? true : t === 'false' ? false : undefined) }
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
  /** Words to look for, on top of the filters. */
  search: text,
  /** Every task, even when a saved filter is the default. */
  all: flag,
  /** The saved filter these criteria came from. */
  saved: text,
  view: oneOf(['flat'])
}

/** What the equipment tree shows. The pages beside it keep this. */
export const equipmentSearch = {
  /** The tree used last when left out. */
  view: oneOf(['system', 'location']),
  search: text,
  /** Installed units when left out. */
  status: oneOf(['retired', 'all'])
}
/** What the page of a unit shows. Another unit starts without them. */
const unitSearch = {
  /** Leaves out its parts. */
  exact: flag,
  /** Lists its retired parts too (D118). */
  retiredParts: flag
}
const modelSearch = { search: text }
const peopleSearch = { search: text }
const documentSearch = {
  search: text, type: texts,
  /** The ID of who a document is from or with, or `none`. */
  person: text
}
export const incidentSearch = {
  status: oneOf(['open', 'watching', 'closed']),
  search: text, component: text,
  /** Leaves out the parts of the component. */
  exact: flag, system: text, location: text
}
const scheduleSearch = { status: oneOf(['suspended', 'retired']), search: text, component: text }
export const historySearch = {
  sort: oneOf(['recorded']), component: text, exact: flag, category: workSearch.category, assignee: text, performer: text,
  search: text, from: text, through: text, undated: flag, view: oneOf(['flat'])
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
    /** The incident that it is to be linked to. */
    incident: text,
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
  editComponent: route('/equipment/:id/edit', { ...unitSearch, ...equipmentSearch }),
  changeModel: route('/equipment/:id/model'),
  retire: route('/equipment/:id/retire'),
  replace: route('/equipment/:id/replace'),
  component: route('/equipment/:id', { ...unitSearch, ...equipmentSearch }),
  schedules: route('/schedules', scheduleSearch),
  newSchedule: route('/schedules/new', { target: text, ...scheduleSearch }),
  reviewConflict: route('/schedules/:id/review'),
  editSchedule: route('/schedules/:id/edit', scheduleSearch),
  /** The headings of the schedule list (D85). The last one's ID is a target, such as `component:…`. */
  scheduleModel: route('/schedules/models/:id', scheduleSearch),
  scheduleRule: route('/schedules/recommendations/:id', scheduleSearch),
  editRule: route('/schedules/recommendations/:id/edit', scheduleSearch),
  scheduleTarget: route('/schedules/for/:id', scheduleSearch),
  schedule: route('/schedules/:id', scheduleSearch),
  history: route('/history', historySearch),
  newService: route('/history/new', { schedule: text, target: text, ...historySearch }),
  service: route('/history/:id', historySearch),
  documents: route('/documents', documentSearch),
  document: route('/documents/:id', documentSearch),
  incidents: route('/incidents', incidentSearch),
  incident: route('/incidents/:id', incidentSearch),
  people: route('/people', peopleSearch),
  person: route('/people/:id', peopleSearch),
  /** `show` opens a section that starts closed, and goes there. */
  settings: route('/settings', { show: oneOf(['runs']) }),
  /** Automatic tasks had a page of their own until December 26, 2026 (D124). It leads to the settings. */
  generation: route('/settings/generation'),
  generationRun: route('/settings/generation/:id')
} as const

export type RouteName = keyof typeof ROUTES

/** What an add form starts with. Two addresses that differ in these are two different forms. */
const PREFILL: Partial<Record<RouteName, string[]>> = {
  newTask: ['parent', 'followUp', 'for', 'incident'],
  newComponent: ['system', 'location', 'parent'],
  newModel: ['like'],
  newSchedule: ['target'],
  newService: ['schedule', 'target']
}
/** The filters of a page that belong to it, not to the list beside it. */
const OWN: Partial<Record<RouteName, string[]>> = { ...PREFILL, component: Object.keys(unitSearch), editComponent: Object.keys(unitSearch) }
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
  for (const key of Object.keys(ROUTES[name].search)) for (const value of [rest[key]].flat()) if (value !== undefined && value !== null) params.append(key, String(value))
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
      const parsed = value === null ? undefined : param.parse(value, given.getAll(key))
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

/** Pages that show something. A form is not among them, so that a document can lead nobody into one. */
const SHOWS: ReadonlySet<RouteName> = new Set<RouteName>([
  'dashboard', 'work', 'task', 'upcoming', 'equipment', 'system', 'location', 'models', 'model', 'meter', 'component',
  'schedules', 'scheduleModel', 'scheduleRule', 'scheduleTarget', 'schedule', 'history', 'service', 'documents', 'document',
  'incidents', 'incident', 'people', 'person', 'settings', 'generation', 'generationRun'
])
/** The ID of a record, or a target such as `component:…`. */
const ID = /^(vessel|([a-z]+:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
/**
 * The page that a link in an uploaded document leads to, given its address in this
 * app. Null unless it is one that shows something. The document is untrusted, so
 * the address is built anew from what was understood of it.
 */
export function shownPage(address: string): { to: string; page: Match } | null {
  const page = match(address)
  if (!page || !SHOWS.has(page.name) || !Object.values(page.params).every((id) => ID.test(id))) return null
  return { to: link(page.name as 'work', { ...page.params, ...page.search } as never), page }
}

// Moving around

/** Scroll positions by history entry, so Back returns to the same place. */
const SCROLL_KEY = 'shipkeeper:scroll'
const positions: Record<string, number> = readKept(SCROLL_KEY)
function readKept<T>(key: string) {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, T>
  } catch {
    return {}
  }
}
/** How far a list that loads as it is scrolled had come, by history entry. */
interface ListPlace {
  /** The filters and order it had. */
  listed: string
  count: number
  /** How far it was scrolled, if it scrolls beside a record. The page's own place is in `positions`. */
  top?: number
  /** Whether its entries had check boxes, which can make them higher. */
  boxes?: boolean
  /** The first entry in view, and where on the screen it was. None at the start of the list. */
  first?: { id: string; at: number }
}
const PLACES_KEY = 'shipkeeper:places'
const places: Record<string, ListPlace> = readKept(PLACES_KEY)
interface Entry {
  key: string
  /** Pages opened before this one. Above zero, Back stays in the app. */
  index: number
  /** The address this page was opened from. */
  from?: string
  /** Chosen in the list beside it, so the page before this one is not that list. */
  listed?: boolean
  /** The pages that led here, the first one first. */
  trail?: Crumb[]
  /** A link led to the list this page belongs to, not the menu. */
  led?: boolean
  /** How often the trail had been cleared by then. */
  cleared?: number
  /** What came of the form on this page, once it is saved. */
  done?: unknown
  /** The document open over this page. */
  reading?: Reading
}
/**
 * A document that is open in the viewer. The browser's history keeps it with the
 * page beneath, so that Back returns to a text at the place where a link was followed.
 */
export interface Reading {
  id: string
  /** Where it was left: how far it was scrolled, and which of its links or pictures was chosen. */
  left?: { top: number; place: number }
  /** The title of the document whose link led here. */
  from?: string
}
/** A page to go back to. */
export interface Crumb {
  hash: string
  /** Its place in the browser's history. */
  index: number
  title: string
  /** The list the next page belongs to, on a page of its own. */
  list?: boolean
  /** The next page was chosen in it. */
  chosen?: boolean
}
/**
 * How a page was reached: by a link, in the menu, or by choosing it in its list.
 * A link adds the page before it to the trail. The menu does too while there is a
 * trail, so that nothing is lost by looking elsewhere, but never starts one.
 * Choosing an entry after going to its list in the menu clears it. After following
 * a link to that list, the trail stays, because the choice is still part of what
 * the link was followed for.
 */
type By = 'link' | 'menu' | 'list'
/** More pages than anyone goes back through one at a time. */
const LONGEST = 30

/** The list an address belongs to, such as `#/schedules`. Equipment has two, and so do tasks. */
export function listOf(h: string): string {
  const list = /^#\/(equipment\/models|[^/]*)/.exec(pathOf(h)!)?.[0] ?? '#/'
  return list === '#/tasks' && /[?&]state=canceled(&|$)/.test(h) ? '#/tasks?state=canceled' : list
}
/** Whether an address is a list itself, with nothing chosen in it. */
const isList = (h: string) => pathOf(listOf(h)) === pathOf(h)
/** Whether two addresses are one page with other filters. */
export const samePage = (a: string, b: string) => pathOf(a) === pathOf(b) && (!isList(a) || listOf(a) === listOf(b))
/** Adds the page being left. Leaving it for itself, as after a form, adds nothing. */
function extended(trail: Crumb[], crumb: Crumb): Crumb[] {
  const last = trail.at(-1)
  const kept = last && samePage(last.hash, crumb.hash) ? trail.slice(0, -1) : trail
  return [...kept, crumb].slice(-LONGEST)
}
const CLEARED_KEY = 'shipkeeper:cleared'
let cleared = 0
try {
  cleared = Number(sessionStorage.getItem(CLEARED_KEY)) || 0
} catch {
  // Storage is blocked. It is then kept until the next reload.
}
/** There is one trail, so clearing it also clears what earlier pages in the browser's history remember of it. */
function clear() {
  cleared++
  try {
    sessionStorage.setItem(CLEARED_KEY, String(cleared))
  } catch {
    // As above.
  }
}
const live = (e: Entry): Entry => ((e.cleared ?? 0) === cleared ? e : { ...e, trail: [], led: false, cleared })
let named = { hash: '', name: '', standIn: false }
/** What the breadcrumb calls the open page. `standIn` says that its own name is not known yet. */
export const namePage = (name: string, standIn: boolean) => void (named = { hash, name, standIn })
const isNamed = () => named.name !== '' && samePage(named.hash, hash)
/** For a page left before it showed anything, the tab it is in. */
const tabOf = (h: string) => {
  const word = /^#\/([a-z]+)/.exec(h)?.[1] ?? 'dashboard'
  return word[0]!.toUpperCase() + word.slice(1)
}
const crumbHere = (): Crumb => ({ hash, index: at.index, title: isNamed() ? named.name : tabOf(hash) })
function arrive(to: string, by: By, afresh: boolean): Pick<Entry, 'trail' | 'led'> {
  if (afresh) return { trail: [], led: false }
  const before = at.trail ?? []
  // On a page of its own, the list is one of the places to go back to. Settings is no list.
  const crumb = { ...crumbHere(), ...(isList(hash) && listOf(to) === listOf(hash) && listOf(hash) !== '#/settings' ? { list: true } : {}) }
  if (by === 'list') return { trail: extended(at.led ? before : [], { ...crumb, chosen: true }), led: at.led }
  // A list that an entry was chosen from is only the way up, not a trail.
  if (by === 'menu' && !before.some((c) => !c.list)) return { trail: [], led: false }
  // More is only a longer menu, and there is nothing to go back to in a form that was saved.
  const trail = pathOf(hash) === '#/more' || at.done !== undefined ? before : extended(before, crumb)
  // Another page or filter of the open list changes nothing about how it was reached.
  return { trail, led: samePage(to, hash) ? at.led : by === 'link' && (at.led || listOf(to) !== listOf(hash) || isList(to)) }
}
const entry = () => history.state as Entry | null
/** The key of this history entry. A new entry, as from a clicked link, gets one now. */
function enter(index: number, by: By = 'link', afresh = false): Entry {
  const known = entry()
  if (known) return live(known)
  const made: Entry = { key: uuid().slice(0, 8), index, cleared, ...(index > 0 ? { from: hash, ...arrive(window.location.hash, by, afresh) } : {}) }
  history.replaceState(made, '')
  return made
}

let hash = window.location.hash
let at: Entry = { key: '', index: 0 }
const listeners = new Set<() => void>()
let cancelRestore = () => {}
let restored = false
/** Come back to this history entry, whether or not the page had been scrolled there. */
let returned = false
/** Whether the open page was returned to, so that it shows the place it was left at. */
export const wasRestored = () => restored
/** Where this list was when the open page was left, if it is returned to. */
export const listPlace = (listed: string) => (returned && places[at.key]?.listed === listed ? places[at.key] : undefined)
export const keepListPlace = (place: ListPlace) => void (places[at.key] = place)
/** Something else is listed at the same address, as in another order, so it does not start where the page was left. */
export function forgetPlace() {
  cancelRestore()
  restored = returned = false
}
/** Goes to the same place again when something else starts to scroll the page, as when the window changes size. */
export function keepPlace() {
  const known = positions[at.key]
  cancelRestore()
  if (known) cancelRestore = restoreScroll(known)
}

/** What scrolls the page: a list that is alone on it scrolls under its heading (D91). */
function scroller(): Element {
  const alone = document.querySelector('[data-list-alone]')
  if (!alone) return document.scrollingElement!
  return alone.hasAttribute('data-whole') ? alone : (alone.querySelector('[data-list-body]') ?? alone)
}

function moved(previous: string, returning: boolean) {
  agreed = false
  cancelRestore()
  const known = positions[at.key]
  returned = returning
  restored = returning && known !== undefined
  if (restored) cancelRestore = restoreScroll(known!)
  else if (!samePage(previous, hash)) window.scrollTo(0, 0)
  for (const listener of [...listeners]) listener()
}
const pathOf = (h: string) => h.split('?', 1)[0]

/** Scrolls once the page is tall enough, unless the user scrolls or presses something first. */
function restoreScroll(top: number): () => void {
  const attempt = () => {
    scroller().scrollTop = top
    if (Math.abs(scroller().scrollTop - top) < 2) stop()
  }
  const observer = new ResizeObserver(attempt)
  // A list that scrolls by itself can fill without changing the height of the page.
  const filled = new MutationObserver(attempt)
  // A press can open or close something, which must not move what was pressed.
  const USED = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  const stop = () => {
    observer.disconnect()
    filled.disconnect()
    for (const type of USED) window.removeEventListener(type, stop)
  }
  for (const type of USED) window.addEventListener(type, stop, { passive: true })
  observer.observe(document.body)
  filled.observe(document.body, { childList: true, subtree: true })
  return stop
}

export function startRouter() {
  history.scrollRestoration = 'manual'
  returned = entry() !== null
  at = enter(0)
  restored = positions[at.key] !== undefined
  if (restored) cancelRestore = restoreScroll(positions[at.key]!)
  window.addEventListener('popstate', () => {
    const previous = hash
    const returning = entry() !== null
    let next = enter(at.index + 1)
    if (next.key === at.key) return
    if (pageOf(window.location.hash) !== pageOf(hash) && !mayLeave(() => history.go(next.index - at.index))) return history.go(at.index - next.index)
    // Going forward again, another page may have taken the place of the one that led there.
    if (next.index === at.index + 1) next = { ...next, from: hash }
    const place = next.trail?.findIndex((c) => c.index === at.index) ?? -1
    if (place >= 0) {
      const crumb = next.trail![place]!
      const before = crumb.chosen && !at.led ? [] : (at.trail ?? [])
      next = { ...next, trail: [...extended(before, crumb.hash === hash && (!isNamed() || named.standIn) ? crumb : { ...crumb, ...crumbHere() }), ...next.trail!.slice(place + 1)] }
    }
    history.replaceState(next, '')
    at = next
    hash = window.location.hash
    moved(previous, returning)
  })
  window.addEventListener('scroll', () => void (positions[at.key] = scroller().scrollTop), { passive: true, capture: true })
  window.addEventListener('pagehide', () => {
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify(positions))
    sessionStorage.setItem(PLACES_KEY, JSON.stringify(places))
  })
}

/**
 * Goes to an address from `link`. `replace` leaves no entry to go back to.
 * `listed` says the list is beside it. `by` says how it was reached, and `afresh`
 * that nothing led there, as when the menu starts the open screen again. `reading`
 * opens a document over the page.
 */
export function navigate(to: string, { replace = false, listed = false, by = 'link', afresh = false, reading }: { replace?: boolean; listed?: boolean; by?: By; afresh?: boolean; reading?: Reading } = {}) {
  const clears = afresh || (by === 'list' && !at.led)
  if (to === (window.location.hash || '#/')) {
    // Already there. Choosing it again still says that this is where to start from.
    if (clears) clear()
    if (clears && replace) {
      at = live(at)
      history.replaceState(at, '')
      for (const listener of [...listeners]) listener()
    }
    return
  }
  const previous = hash
  if (pageOf(to) !== pageOf(hash) && !mayLeave(() => navigate(to, { replace, listed, by, afresh, reading }))) return
  if (clears) clear()
  if (replace) history.replaceState({ ...live(at), done: undefined, reading: undefined, ...(listed ? { listed } : {}) }, '', to)
  else history.pushState(null, '', to)
  at = enter(at.index + 1, by, afresh)
  if (reading) history.replaceState((at = { ...at, reading }), '')
  hash = window.location.hash
  moved(previous, false)
}
/** Opens a document over this page, or closes it. */
export function read(reading: Reading | undefined) {
  at = { ...at, reading }
  history.replaceState(at, '')
  for (const listener of [...listeners]) listener()
}
/** Notes where the open document is left, so that Back returns there. */
export const leaveAt = (left: Reading['left']) => at.reading && read({ ...at.reading, left })
/** The document that is open over this page, if any. */
export const useReading = () => useSyncExternalStore(subscribe, () => at.reading)
/** A click that follows a link here, not in a new tab or window. */
export const isPlain = (event: Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>) => !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
/**
 * For a link that chooses a screen, as in the menu. `current` says that screen is
 * open, so this starts its list again: in its place, or on phones as a new page.
 */
export function chooseScreen(event: MouseEvent, href: string, current: boolean, inPlace: boolean) {
  if (!isPlain(event)) return
  event.preventDefault()
  const replace = current && (inPlace || href === (window.location.hash || '#/'))
  navigate(href, { by: 'menu', afresh: current, replace })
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
  if (at.index > 0 && at.from !== undefined && samePage(at.from, home)) history.back()
  else navigate(home, { replace: true })
}
/**
 * The pages that led here, the first one first. `beside` says that the list is in
 * sight, so that it is no place to go back to.
 */
export function useTrail(beside: boolean): Crumb[] {
  const { trail = [] } = useSyncExternalStore(subscribe, () => at)
  const found = trail.filter((c) => !(beside && c.list))
  while (found.length && samePage(found.at(-1)!.hash, hash)) found.pop()
  return found
}
/** Goes back to a page of the trail. Asks first if entries would be lost. */
export const goBackTo = (crumb: Crumb) => history.go(crumb.index - at.index)
/**
 * Keeps what came of a form that stays open once it is saved. Coming back to it then
 * shows that instead of an empty form, and the breadcrumb leaves it out.
 */
export function finish(done: unknown) {
  at = { ...at, done }
  history.replaceState(at, '')
}
export const finished = () => at.done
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
const LEAVE = 'Leave without saving your entries?'
/** Asks in the page, where the browser may not: in a chart plotter's window it answers no by itself (D126). */
let askInPage: (question: string) => Promise<boolean> = () => Promise.resolve(false)
export const askLeaveWith = (ask: typeof askInPage) => void (askInPage = ask)
/** Said yes to, until the page has changed. */
let agreed = false
/** `again` repeats the move once someone agrees who had to be asked in the page. */
function mayLeave(again: () => void): boolean {
  if (agreed || !hasDraft()) return true
  if (allowed('allow-modals')) return window.confirm(LEAVE)
  void askInPage(LEAVE).then((yes) => {
    if (!yes) return
    agreed = true
    again()
  })
  return false
}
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
