import { Button, NativeSelect, SegmentedControl, Text } from '@mantine/core'
import { IconFilter, IconPlus } from '@tabler/icons-react'
import { useState } from 'react'
import { useOperation, useRecords } from '../../api/queries'
import { here, link, navigate } from '../../app/router'
import { ListBody } from '../../components/ListBody'
import { useFirstOpen } from '../../components/ListDetail'
import { ActiveFilters } from '../../components/ListTools'
import { useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Pager } from '../../components/Pager'
import { Panel } from '../../components/Panel'
import { EmptyState, LoadingState, QueryState } from '../../components/states'
import { useSession } from '../../session/session'
import { type Filters, type WorkSearch, describe, filtersOf, hasFilters, toArguments } from './criteria'
import { FilterPanel } from './Filters'
import type { PreferencesState, WorkSort } from './preferences'
import { SavedFilters } from './SavedFilters'
import classes from './Work.module.css'
import { useLastTask } from './useLastTask'
import { WorkRows } from './WorkRows'

const SORTS: { value: WorkSort; label: string }[] = [
  { value: 'priority', label: 'Priority first' },
  { value: 'due', label: 'Due status first' },
  { value: 'severity', label: 'Severity first' }
]

export function WorkList({ search, preferences, selected, waiting }: {
  search: WorkSearch
  preferences: PreferencesState
  selected: string | null
  /** The account's settings are still on their way. */
  waiting: boolean
}) {
  const { canWrite } = useSession()
  const { data: parties } = useRecords('shipkeeperParties')
  const targets = useTargets()
  const [filtering, setFiltering] = useState(false)
  const { sort } = preferences.value
  const work = useOperation('listOutstandingTasks', toArguments(search, sort), { enabled: !waiting, keepPrevious: true })
  const filters = filtersOf(search)
  const active = describe(filters, { parties, targets })
  // The task viewed last can be on another page.
  const last = useLastTask(
    waiting || work.isPlaceholderData ? undefined : work.data?.items.filter((i) => i.matches).map((i) => i.task.id),
    !hasFilters(search),
    (task) => task.state === 'pending'
  )
  useFirstOpen(last.listed, (id) => link('task', { ...search, id }), last.elsewhere)

  /** Stays on the open task, so changing filters beside it does not close it. */
  const to = (next: WorkSearch) => here({ ...next, all: hasFilters(next) ? undefined : true })
  /** Changing what is listed starts again at the first page. */
  const go = (next: WorkSearch) => navigate(to({ view: search.view, size: search.size, saved: search.saved, ...next }), { replace: true })
  const without = (key: keyof Filters) => {
    go({ ...filters, [key]: undefined, ...(key === 'target' ? { exact: undefined } : {}) })
  }
  const setSort = (next: WorkSort) => {
    void preferences.update((p) => ({ ...p, sort: next }))
    if (search.page) navigate(to({ ...search, page: undefined }), { replace: true })
  }

  const list = (
    <Panel flush fill>
      <div className={classes.tools}>
        <Button variant="default" onClick={() => setFiltering(true)} leftSection={<IconFilter size={18} aria-hidden />}>
          Filters{active.length ? ` (${active.length})` : ''}
        </Button>
        <SavedFilters search={search} preferences={preferences} onApply={go} />
        <NativeSelect
          aria-label="Sort"
          className={classes.sortSelect}
          value={sort}
          onChange={(event) => setSort(event.currentTarget.value as WorkSort)}
          data={SORTS}
        />
        <SegmentedControl
          aria-label="View"
          value={search.view ?? 'hierarchy'}
          onChange={(view) => navigate(to({ ...search, page: undefined, view: view === 'flat' ? 'flat' : undefined }), { replace: true })}
          data={[
            { value: 'hierarchy', label: 'Hierarchy' },
            { value: 'flat', label: 'Flat' }
          ]}
        />
      </div>
      <ActiveFilters filters={active.map(({ key, text }) => ({ key, text, remove: () => without(key) }))} onClear={() => go({ saved: undefined })} />
      {waiting ? (
        <LoadingState label="Loading tasks" rows={6} />
      ) : (
        <QueryState query={work} what="tasks" rows={6}>
          {(page) => (
            // Until the new answer comes these are the old rows, so they carry no count and cannot pass for matches.
            <div aria-busy={work.isPlaceholderData} className={work.isPlaceholderData ? `${classes.page} ${classes.stale}` : classes.page}>
              <Text className={classes.total} role="status" c="dimmed">
                {work.isPlaceholderData
                  ? 'Loading…'
                  : `${page.total} ${active.length ? 'matching' : 'outstanding'} ${page.total === 1 ? 'task' : 'tasks'}`}
              </Text>
              <ListBody listed={JSON.stringify(toArguments(search, sort))}>
                {page.items.length === 0 ? (
                  <NoTasks filtered={active.length > 0} beyond={page.total > 0} first={to({ ...search, page: undefined })} onClear={() => go({ saved: undefined })} />
                ) : (
                  <WorkRows page={page} search={search} selected={selected} />
                )}
                <Pager page={page.page} pageSize={page.pageSize} total={page.total} href={(n) => to({ ...search, page: n })} />
              </ListBody>
            </div>
          )}
        </QueryState>
      )}
    </Panel>
  )

  return (
    <>
      <PageHeader
        title="Tasks"
        actions={
          <>
            {canWrite && (
              <Button component="a" href={link('newTask', search)} leftSection={<IconPlus size={18} aria-hidden />}>
                Add task
              </Button>
            )}
            <Button variant="default" component="a" href={link('work', { state: 'canceled' })}>
              Canceled tasks
            </Button>
          </>
        }
      />
      {list}
      <FilterPanel
        opened={filtering}
        onClose={() => setFiltering(false)}
        value={filters}
        onChange={go}
        total={work.isPlaceholderData ? undefined : work.data?.total}
      />
    </>
  )
}

function NoTasks({ filtered, beyond, first, onClear }: { filtered: boolean; beyond: boolean; first: string; onClear(): void }) {
  if (beyond) {
    return <EmptyState title="Nothing on this page" action={<Button variant="default" component="a" href={first}>First page</Button>} />
  }
  if (!filtered) return <EmptyState title="No outstanding tasks" />
  return <EmptyState title="No tasks match these filters" action={<Button variant="default" onClick={onClear}>Show all outstanding tasks</Button>} />
}
