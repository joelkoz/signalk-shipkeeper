import { Button, NativeSelect } from '@mantine/core'
import { IconDownload, IconFilter, IconPlus } from '@tabler/icons-react'
import { useState } from 'react'
import { ApiError } from '../../api/errors'
import { useOperation, useRecords } from '../../api/queries'
import type { Result } from '../../api/types'
import { useLayout } from '../../app/layout'
import { link, navigate } from '../../app/router'
import { LateInput } from '../../components/LateInput'
import { ActiveFilters } from '../../components/ListTools'
import { useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Pager } from '../../components/Pager'
import { Panel } from '../../components/Panel'
import { EmptyState, QueryState } from '../../components/states'
import { useSession } from '../../session/session'
import { LoadProblem, NAMES } from '../records/LoadProblem'
import { type Filters, type HistorySearch, describe, filtersOf, hasFilters, settle, toArguments } from './criteria'
import { FilterFields, FilterPanel } from './Filters'
import classes from './History.module.css'
import { HistoryRows } from './HistoryRows'
import { HistoryTable } from './HistoryTable'
import { SelectionBar } from './SelectionBar'
import { useSelection } from './selection'
import { missingText, services, totalText } from './ServiceText'

const SORTS = [
  { value: 'service', label: 'Newest service first' },
  { value: 'recorded', label: 'Newest entry first' }
]

export function HistoryList({ search, selected, beside, onExport }: { search: HistorySearch; selected: string | null; beside: boolean; onExport(): void }) {
  const layout = useLayout()
  const { canWrite } = useSession()
  const { data: parties } = useRecords('shipkeeperParties')
  const targets = useTargets()
  const history = useOperation('listServiceHistory', toArguments(search))
  const selection = useSelection()
  const [filtering, setFiltering] = useState(false)

  const filters = filtersOf(search)
  const active = describe(filters, { parties, targets })
  const table = layout === 'wide' && !beside
  const errors = history.error instanceof ApiError ? history.error.fields : undefined

  /** Stays on the open service, so changing the list beside it does not close it. */
  const to = (next: HistorySearch) => (selected ? link('service', { ...next, id: selected }) : link('history', next))
  const { sort, size } = search
  /** Changing what is listed starts again at the first page. */
  const filter = (next: Filters) => navigate(to({ sort, size, ...settle(next) }), { replace: true })
  const setSort = (next: string) => navigate(to({ ...search, page: undefined, sort: next === 'recorded' ? next : undefined }), { replace: true })

  return (
    <>
      {!beside && (
        <PageHeader
          title="History"
          actions={
            <>
              {canWrite && (
                <Button component="a" href={link('newService')} leftSection={<IconPlus size={18} aria-hidden />}>
                  Record past service
                </Button>
              )}
              <Button variant="default" onClick={onExport} leftSection={<IconDownload size={18} aria-hidden />}>
                Export
              </Button>
            </>
          }
        />
      )}
      <Panel flush>
        <div className={classes.tools}>
          <LateInput
            type="search"
            aria-label="Search work and equipment"
            value={search.search ?? ''}
            onCommit={(text) => filter({ ...filters, search: text.trim() || undefined })}
          />
          {!table && (
            <Button variant="default" onClick={() => setFiltering(true)} leftSection={<IconFilter size={18} aria-hidden />}>
              Filters{active.length ? ` (${active.length})` : ''}
            </Button>
          )}
          <NativeSelect aria-label="Order" className={classes.sortSelect} value={sort ?? 'service'} onChange={(event) => setSort(event.currentTarget.value)} data={SORTS} />
        </div>
        {table && (
          <div className={classes.tools}>
            <FilterFields value={filters} onChange={filter} errors={errors} />
          </div>
        )}
        <ActiveFilters filters={active.map(({ key, text }) => ({ key, text, remove: () => filter({ ...filters, [key]: undefined }) }))} onClear={() => filter({})} />
        <LoadProblem types={NAMES} what="names and units" />
        <QueryState query={history} what="the history" rows={6}>
          {(page) => (
            <>
              <Summary page={page} assembly={Boolean(filters.component && !filters.exact)} />
              {selection.size > 0 && <SelectionBar selection={selection} onExport={onExport} />}
              {page.items.length === 0 ? (
                <Nothing filtered={hasFilters(filters)} beyond={page.total > 0} first={to({ ...search, page: undefined })} />
              ) : table ? (
                <HistoryTable page={page} search={search} selection={selection} onSort={setSort} />
              ) : (
                <HistoryRows page={page} search={search} selection={selection} open={selected} />
              )}
              <Pager page={page.page} pageSize={page.pageSize} total={page.total} href={(n) => to({ ...search, page: n })} />
            </>
          )}
        </QueryState>
      </Panel>
      <FilterPanel
        opened={filtering && !table}
        onClose={() => setFiltering(false)}
        value={filters}
        onChange={filter}
        errors={errors}
        total={history.error ? undefined : history.data?.total}
      />
    </>
  )
}

/** Totals for every match, not only the rows on this page. */
function Summary({ page, assembly }: { page: Result<'listServiceHistory'>; assembly: boolean }) {
  return (
    <div className={classes.summary} role="status">
      <strong>{services(page.total)}</strong>
      {Object.keys(page.costs).length > 0 && <strong className="numbers">{totalText(page.costs)}</strong>}
      {page.missingCosts > 0 && <span>{missingText(page.missingCosts)}</span>}
      {page.undated > 0 && <span>{page.undated} undated</span>}
      {assembly && <span>Covers this unit and the parts on it now</span>}
    </div>
  )
}

function Nothing({ filtered, beyond, first }: { filtered: boolean; beyond: boolean; first: string }) {
  if (beyond) return <EmptyState title="Nothing on this page" action={<Button variant="default" component="a" href={first}>First page</Button>} />
  if (filtered) return <EmptyState title="No services match these filters" />
  return <EmptyState title="No service has been recorded">Completed tasks appear here, along with past service you enter.</EmptyState>
}
