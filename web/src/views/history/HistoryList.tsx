import { Button, NativeSelect, VisuallyHidden } from '@mantine/core'
import { IconDownload, IconFilter, IconPlus } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/errors'
import { useGrowing } from '../../api/growing'
import { useRecords } from '../../api/queries'
import type { HistoryItem, Result } from '../../api/types'
import { here, link, listPlace, navigate } from '../../app/router'
import { GrowingList, viewOf } from '../../components/GrowingList'
import { LateInput } from '../../components/LateInput'
import { ListBody } from '../../components/ListBody'
import { useFirstOpen } from '../../components/ListDetail'
import { ActiveFilters } from '../../components/ListTools'
import { useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { EmptyState, QueryState } from '../../components/states'
import { ViewControl } from '../../components/useNodes'
import { useSession } from '../../session/session'
import { LoadProblem, NAMES } from '../records/LoadProblem'
import { type Filters, type HistorySearch, describe, filtersOf, hasFilters, settle, toArguments } from './criteria'
import { FilterPanel } from './Filters'
import classes from './History.module.css'
import { HistoryRows, SelectAll } from './HistoryRows'
import { SelectionBar } from './SelectionBar'
import { justAsked, usePicking } from './selection'
import { missingText, services, sharedText, totalText } from './ServiceText'
import { useLastTask } from '../work/useLastTask'

const SORTS = [
  { value: 'service', label: 'Newest service first' },
  { value: 'recorded', label: 'Newest entry first' }
]

const idOf = (item: HistoryItem) => item.task.id

export function HistoryList({ search, selected, onExport }: { search: HistorySearch; selected: string | null; onExport(): void }) {
  const { canWrite, identity } = useSession()
  const { data: parties } = useRecords('shipkeeperParties')
  const targets = useTargets()
  const args = toArguments(search)
  const listed = JSON.stringify(args)
  const list = useGrowing('listServiceHistory', args, idOf, () => listPlace(listed)?.count)
  const history = list.query
  const picking = usePicking()
  const bar = useRef<HTMLDivElement>(null)
  const exportButton = useRef<HTMLButtonElement>(null)
  const [said, setSaid] = useState('')
  const was = useRef(picking !== null)
  // Goes to what appeared, or back to the button that brought it.
  useEffect(() => {
    const stopped = was.current && !picking
    was.current = picking !== null
    const asked = (picking || stopped) && justAsked()
    if (picking && asked) {
      // After the page has moved the focus to its heading, if this came with a new page.
      setTimeout(() => {
        if (!bar.current) return
        bar.current.focus({ preventScroll: true })
        // On a phone the list is still below the heading and the filters.
        const { scroller, top } = viewOf(bar.current)
        scroller.scrollTop += Math.max(0, bar.current.getBoundingClientRect().top - top)
      })
      setSaid('Each service has a check box now.')
    } else if (stopped) {
      // The question about stopping can still be fading, with the focus in it.
      if (asked || document.activeElement === document.body) exportButton.current?.focus({ preventScroll: true })
      setSaid('Selecting has ended. The check boxes are hidden.')
    }
  })
  const [filtering, setFiltering] = useState(false)

  const filters = filtersOf(search)
  const active = describe(filters, { parties, targets })
  // The service viewed last can be further down than was read, or gone since.
  const last = useLastTask(history.data?.items.filter((i) => i.matches).map(idOf), !hasFilters(filters), (task) => task.completion !== null)
  useFirstOpen(last.listed, (id) => link('service', { ...search, id }), last.elsewhere)
  const errors = history.error instanceof ApiError ? history.error.fields : undefined

  /** Stays on the open service, so changing the list beside it does not close it. */
  const to = (next: HistorySearch) => here(next)
  const { sort, view } = search
  const filter = (next: Filters) => navigate(to({ sort, view, ...settle(next) }), { replace: true })
  const setSort = (next: string) => navigate(to({ ...search, sort: next === 'recorded' ? next : undefined }), { replace: true })

  return (
    <>
      <PageHeader
        title="History"
        actions={
          <>
            {canWrite && (
              <Button component="a" href={link('newService', search)} leftSection={<IconPlus size={18} aria-hidden />}>
                Record past service
              </Button>
            )}
            <Button ref={exportButton} data-list-aside variant="default" onClick={onExport} leftSection={<IconDownload size={18} aria-hidden />}>
              Export
            </Button>
          </>
        }
      />
      <Panel flush fill>
        <div className={classes.tools}>
          <LateInput
            type="search"
            aria-label="Search tasks, equipment and notes"
            value={search.search ?? ''}
            onCommit={(text) => filter({ ...filters, search: text.trim() || undefined })}
          />
          <Button variant="default" onClick={() => setFiltering(true)} leftSection={<IconFilter size={18} aria-hidden />}>
            Filters{active.length ? ` (${active.length})` : ''}
          </Button>
          <NativeSelect aria-label="Order" className={classes.sortSelect} value={sort ?? 'service'} onChange={(event) => setSort(event.currentTarget.value)} data={SORTS} />
          <ViewControl view={view} onChange={(next) => navigate(to({ ...search, view: next }), { replace: true })} />
        </div>
        <ActiveFilters filters={active.map(({ key, text }) => ({ key, text, remove: () => filter({ ...filters, [key]: undefined }) }))} onClear={() => filter({})} />
        <LoadProblem types={NAMES} what="names and units" />
        {/* Not with the results: it stays while others load, and when there are none. */}
        {picking && <SelectionBar picking={picking} bar={bar} onExport={onExport} />}
        <VisuallyHidden role="status">{said}</VisuallyHidden>
        <QueryState query={history} what="the history" rows={6}>
          {(page) => (
            <>
              <Summary page={page} assembly={Boolean(filters.component && !filters.exact)} />
              <ListBody listed={listed}>
                {page.items.length === 0 ? (
                  <Nothing filtered={hasFilters(filters)} />
                ) : (
                  <GrowingList list={list} listed={listed} what="services" boxes={picking !== null}>
                    {picking && <SelectAll key={`${identity} ${picking.cleared ?? 0}`} list={list} selection={picking.items} />}
                    <HistoryRows items={page.items} search={search} selection={picking?.items ?? null} open={selected} />
                  </GrowingList>
                )}
              </ListBody>
            </>
          )}
        </QueryState>
      </Panel>
      <FilterPanel
        opened={filtering}
        onClose={() => setFiltering(false)}
        value={filters}
        onChange={filter}
        errors={errors}
        total={history.error ? undefined : history.data?.total}
      />
    </>
  )
}

/** Totals for every match, not only those read so far. */
function Summary({ page, assembly }: { page: Result<'listServiceHistory'>; assembly: boolean }) {
  return (
    <div className={classes.summary} role="status">
      <strong>{services(page.total)}</strong>
      {Object.keys(page.costs).length > 0 && <strong className="numbers">{totalText(page.costs)}</strong>}
      {page.missingCosts > 0 && <span>{missingText(page.missingCosts)}</span>}
      {page.sharedJobs.total > 0 && <span>{sharedText(page.sharedJobs)}</span>}
      {page.undated > 0 && <span>{page.undated} undated</span>}
      {assembly && <span>Covers this unit and the subcomponents on it now</span>}
    </div>
  )
}

function Nothing({ filtered }: { filtered: boolean }) {
  if (filtered) return <EmptyState title="No services match these filters" />
  return <EmptyState title="No service has been recorded">Completed tasks appear here, along with past service you enter.</EmptyState>
}
