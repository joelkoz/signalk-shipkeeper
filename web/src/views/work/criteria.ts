// Turns the filters in the address into API arguments, saved criteria and
// labels.
import type { Args, Party, TaskTarget } from '../../api/types'
import type { Search } from '../../app/router'
import { parseTarget, targetValue } from '../../lib/targets'
import { CATEGORY, PRIORITY, SEVERITY, STATUS, UNASSESSED, UNASSIGNED, UNCLASSIFIED } from '../../lib/words'

export type WorkSearch = Search<'work'>
const KEYS = ['status', 'category', 'severity', 'priority', 'assignee', 'target', 'exact'] as const
/** The filters themselves, without the view or the saved filter they came from. */
export type Filters = Pick<WorkSearch, (typeof KEYS)[number]>
/** Everything that narrows the list: the filters, and the text searched for on top of them. */
export type Narrowing = Filters & Pick<WorkSearch, 'search'>

/**
 * The criteria of a saved filter (D60, D63). Each one given narrows the list,
 * and one left out matches everything. For the nullable ones, null matches
 * work that is unclassified, unassessed or unassigned.
 */
export interface Criteria {
  status?: Filters['status']
  category?: Exclude<Filters['category'], 'none' | undefined> | null
  severity?: Exclude<Filters['severity'], 'none' | undefined> | null
  priority?: Filters['priority']
  assigneeId?: string | null
  target?: TaskTarget
  /** Component targets only. Context rows shown for a match never count. */
  includeSubcomponents?: boolean
  /** Only if the search text was saved too. Applying the filter then fills the search box. */
  search?: string
}

const clean = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
const fromNone = <T extends string>(v: T | undefined) => (v === 'none' ? null : (v as Exclude<T, 'none'> | undefined))
const toNone = <T extends string>(v: T | null | undefined) => (v === null ? ('none' as const) : v)

export const filtersOf = (search: WorkSearch): Filters => clean(Object.fromEntries(KEYS.map((k) => [k, search[k]])) as Filters)
export const narrowingOf = (search: WorkSearch): Narrowing => clean({ ...filtersOf(search), search: search.search?.trim() || undefined })
/** Whether anything narrows the list, be it only the search text. */
export const hasFilters = (search: WorkSearch) => Object.keys(narrowingOf(search)).length > 0
export const sameFilters = (a: Narrowing, b: Narrowing) => a.search === b.search && KEYS.every((k) => a[k] === b[k])

export const toCriteria = (f: Narrowing): Criteria =>
  clean({
    status: f.status,
    category: fromNone(f.category),
    severity: fromNone(f.severity),
    priority: f.priority,
    assigneeId: fromNone(f.assignee),
    target: parseTarget(f.target) ?? undefined,
    includeSubcomponents: f.exact ? false : undefined,
    search: f.search
  })
export const fromCriteria = (c: Criteria): Narrowing =>
  clean({
    status: c.status,
    category: toNone(c.category),
    severity: toNone(c.severity),
    priority: c.priority,
    assignee: toNone(c.assigneeId),
    target: c.target ? targetValue(c.target) : undefined,
    exact: c.includeSubcomponents === false ? true : undefined,
    // It comes from storage, where anything can be.
    search: (typeof c.search === 'string' && c.search.trim()) || undefined
  })

/** What a saved filter is compared with and updated to. The text counts only for one that has a text itself. */
export const comparable = (current: Narrowing, saved: Narrowing): Narrowing => (saved.search === undefined ? filtersOf(current) : current)
/**
 * What the list is narrowed by once a saved filter is applied. Text that someone
 * typed stays, unless the filter has its own. Text that came with the filter
 * applied before goes with it.
 */
export const applied = (next: Narrowing, current: Narrowing, before: Narrowing): Narrowing => ({
  ...next,
  search: next.search ?? (current.search === before.search ? undefined : current.search)
})

/** What the list asks for. `useGrowing` adds the pages. */
export function toArguments(search: WorkSearch, sort: NonNullable<Args<'listOutstandingTasks'>['sort']>): Args<'listOutstandingTasks'> {
  const target = parseTarget(search.target)
  return clean({
    status: search.status,
    category: search.category,
    severity: search.severity,
    priority: search.priority,
    assigneeId: search.assignee,
    targetKind: target?.kind,
    targetId: target?.id,
    includeSubcomponents: search.exact ? false : undefined,
    search: search.search,
    sort,
    view: search.view ?? ('hierarchy' as const),
    // The scheduled jobs are under one root and the others under another (D123).
    origins: search.view === 'flat' ? undefined : true
  })
}

/** Canceled work has no due status, saved filters, sort or hierarchy. */
export function toCanceledArguments(search: WorkSearch): Args<'listCanceledTasks'> {
  const { status: _status, sort: _sort, view: _view, origins: _origins, ...shared } = toArguments(search, 'priority')
  return shared
}

/** Each active filter in words, for the removable labels. */
export function describe(f: Narrowing, names: { parties?: Party[]; targets?: { value: string; name: string }[] }) {
  const out: { key: keyof Narrowing; text: string }[] = []
  if (f.search) out.push({ key: 'search', text: `“${f.search}”` })
  if (f.status) out.push({ key: 'status', text: STATUS[f.status] })
  if (f.severity) out.push({ key: 'severity', text: f.severity === 'none' ? UNASSESSED : SEVERITY[f.severity] })
  if (f.priority) out.push({ key: 'priority', text: `${PRIORITY[f.priority]} priority` })
  if (f.category) out.push({ key: 'category', text: f.category === 'none' ? UNCLASSIFIED : CATEGORY[f.category] })
  if (f.assignee) {
    const name = names.parties?.find((p) => p.id === f.assignee)?.displayName ?? '…'
    out.push({ key: 'assignee', text: f.assignee === 'none' ? UNASSIGNED : `Assigned to ${name}` })
  }
  if (f.target) out.push({ key: 'target', text: names.targets?.find((t) => t.value === f.target)?.name ?? '…' })
  if (f.exact) out.push({ key: 'exact', text: 'Without its subcomponents' })
  return out
}
