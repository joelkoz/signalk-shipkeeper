// Turns the filters in the address into API arguments, saved criteria and
// labels.
import type { Args, Party, TaskTarget } from '../../api/types'
import type { Search } from '../../app/router'
import { parseTarget, targetValue } from '../../lib/targets'
import { CATEGORY, PRIORITY, SEVERITY, STATUS, UNASSESSED, UNASSIGNED, UNCLASSIFIED } from '../../lib/words'

export type WorkSearch = Search<'work'>
const KEYS = ['status', 'category', 'severity', 'priority', 'assignee', 'target', 'exact'] as const
/** The filters themselves, without paging, view or the saved filter they came from. */
export type Filters = Pick<WorkSearch, (typeof KEYS)[number]>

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
}

const clean = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
const fromNone = <T extends string>(v: T | undefined) => (v === 'none' ? null : (v as Exclude<T, 'none'> | undefined))
const toNone = <T extends string>(v: T | null | undefined) => (v === null ? ('none' as const) : v)

export const filtersOf = (search: WorkSearch): Filters => clean(Object.fromEntries(KEYS.map((k) => [k, search[k]])) as Filters)
export const hasFilters = (search: WorkSearch) => Object.keys(filtersOf(search)).length > 0
export const sameFilters = (a: Filters, b: Filters) => KEYS.every((k) => a[k] === b[k])

export const toCriteria = (f: Filters): Criteria =>
  clean({
    status: f.status,
    category: fromNone(f.category),
    severity: fromNone(f.severity),
    priority: f.priority,
    assigneeId: fromNone(f.assignee),
    target: parseTarget(f.target) ?? undefined,
    includeSubcomponents: f.exact ? false : undefined
  })
export const fromCriteria = (c: Criteria): Filters =>
  clean({
    status: c.status,
    category: toNone(c.category),
    severity: toNone(c.severity),
    priority: c.priority,
    assignee: toNone(c.assigneeId),
    target: c.target ? targetValue(c.target) : undefined,
    exact: c.includeSubcomponents === false ? true : undefined
  })

export const PAGE_SIZE = 50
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
    sort,
    view: search.view ?? ('hierarchy' as const),
    page: search.page ?? 1,
    pageSize: Math.min(search.size ?? PAGE_SIZE, 200)
  })
}

/** Canceled work has no due status, saved filters, sort or hierarchy. */
export function toCanceledArguments(search: WorkSearch): Args<'listCanceledTasks'> {
  const { status: _status, sort: _sort, view: _view, ...shared } = toArguments(search, 'priority')
  return clean({ ...shared, search: search.search })
}

/** Each active filter in words, for the removable labels. */
export function describe(f: Filters, names: { parties?: Party[]; targets?: { value: string; name: string }[] }) {
  const out: { key: keyof Filters; text: string }[] = []
  if (f.status) out.push({ key: 'status', text: STATUS[f.status] })
  if (f.severity) out.push({ key: 'severity', text: f.severity === 'none' ? UNASSESSED : SEVERITY[f.severity] })
  if (f.priority) out.push({ key: 'priority', text: `${PRIORITY[f.priority]} priority` })
  if (f.category) out.push({ key: 'category', text: f.category === 'none' ? UNCLASSIFIED : CATEGORY[f.category] })
  if (f.assignee) {
    const name = names.parties?.find((p) => p.id === f.assignee)?.displayName ?? '…'
    out.push({ key: 'assignee', text: f.assignee === 'none' ? UNASSIGNED : `Assigned to ${name}` })
  }
  if (f.target) out.push({ key: 'target', text: names.targets?.find((t) => t.value === f.target)?.name ?? '…' })
  if (f.exact) out.push({ key: 'exact', text: 'Without its parts' })
  return out
}
