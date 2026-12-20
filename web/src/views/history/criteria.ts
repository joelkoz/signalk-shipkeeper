// Turns the history filters in the address into API arguments and labels.
import type { Args, ExportRequest, Party } from '../../api/types'
import type { Search } from '../../app/router'
import { formatDate } from '../../lib/dates'
import { CATEGORY, UNASSIGNED, UNCLASSIFIED } from '../../lib/words'

export type HistorySearch = Search<'history'>
const KEYS = ['search', 'from', 'through', 'undated', 'component', 'exact', 'category', 'performer', 'assignee'] as const
/** The filters themselves, without the order or the page. */
export type Filters = Pick<HistorySearch, (typeof KEYS)[number]>

const clean = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
export const filtersOf = (search: HistorySearch): Filters => clean(Object.fromEntries(KEYS.map((k) => [k, search[k]])) as Filters)
export const hasFilters = (filters: Filters) => Object.keys(filters).length > 0

/** Drops choices that depend on another filter once that one is cleared (D79). */
export function settle(filters: Filters): Filters {
  return clean({
    ...filters,
    undated: (filters.from || filters.through) && filters.undated ? true : undefined,
    exact: filters.component && filters.exact ? true : undefined
  })
}

export const PAGE_SIZE = 25
export const toArguments = (search: HistorySearch): Args<'listServiceHistory'> =>
  clean({
    ...common(search),
    category: search.category,
    assigneeId: search.assignee,
    performerId: search.performer,
    sort: search.sort ?? ('service' as const),
    page: search.page ?? 1,
    pageSize: Math.min(search.size ?? PAGE_SIZE, 200)
  })

/** The same criteria in an export request, where null means "without one". */
export function toExportFilters(search: HistorySearch): NonNullable<ExportRequest['filters']> {
  const orNull = <T extends string>(v: T | undefined) => (v === 'none' ? null : (v as Exclude<T, 'none'> | undefined))
  return clean({
    ...common(search),
    category: orNull(search.category),
    assigneeId: orNull(search.assignee),
    performerId: orNull(search.performer)
  })
}
const common = (search: HistorySearch) => ({
  componentId: search.component,
  includeSubcomponents: search.exact ? false : undefined,
  search: search.search,
  from: search.from,
  through: search.through,
  includeUndated: search.undated
})

/** Each active filter in words, for the removable labels. */
export function describe(f: Filters, names: { parties?: Party[]; targets?: { value: string; name: string }[] }) {
  const out: { key: keyof Filters; text: string }[] = []
  const party = (id: string) => names.parties?.find((p) => p.id === id)?.displayName ?? '…'
  const day = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) ? formatDate(date) : date)
  if (f.search) out.push({ key: 'search', text: `“${f.search}”` })
  if (f.from) out.push({ key: 'from', text: `From ${day(f.from)}` })
  if (f.through) out.push({ key: 'through', text: `Through ${day(f.through)}` })
  if (f.undated) out.push({ key: 'undated', text: 'With undated records' })
  if (f.component) out.push({ key: 'component', text: names.targets?.find((t) => t.value === `component:${f.component}`)?.name ?? '…' })
  if (f.exact) out.push({ key: 'exact', text: 'Without its parts' })
  if (f.category) out.push({ key: 'category', text: f.category === 'none' ? UNCLASSIFIED : CATEGORY[f.category] })
  if (f.performer) out.push({ key: 'performer', text: f.performer === 'none' ? 'Nobody recorded as doing it' : `Done by ${party(f.performer)}` })
  if (f.assignee) out.push({ key: 'assignee', text: f.assignee === 'none' ? UNASSIGNED : `Assigned to ${party(f.assignee)}` })
  return out
}
