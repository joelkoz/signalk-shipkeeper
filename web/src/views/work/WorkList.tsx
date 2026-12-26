import { Button, NativeSelect, Text } from '@mantine/core'
import { IconFilter, IconPlus } from '@tabler/icons-react'
import { useRef, useState } from 'react'
import { useGrowing } from '../../api/growing'
import { useRecords } from '../../api/queries'
import type { TaskItem } from '../../api/types'
import { here, link, listPlace, navigate } from '../../app/router'
import { GrowingList } from '../../components/GrowingList'
import { LateInput } from '../../components/LateInput'
import { ListBody } from '../../components/ListBody'
import { useFirstOpen } from '../../components/ListDetail'
import { ActiveFilters } from '../../components/ListTools'
import { useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { EmptyState, LoadingState, QueryState } from '../../components/states'
import { ViewControl } from '../../components/useNodes'
import { toNodes } from '../../lib/hierarchy'
import { useSession } from '../../session/session'
import { type Narrowing, type WorkSearch, describe, filtersOf, hasFilters, narrowingOf, toArguments } from './criteria'
import { FilterPanel } from './Filters'
import type { PreferencesState, WorkSort } from './preferences'
import { SavedFilters } from './SavedFilters'
import classes from './Work.module.css'
import { ORIGINS, type Roots, byOrigin, useRoots } from './roots'
import { useLastTask } from './useLastTask'
import { WorkRows } from './WorkRows'

const SORTS: { value: WorkSort; label: string }[] = [
  { value: 'priority', label: 'Priority first' },
  { value: 'due', label: 'Due status first' },
  { value: 'severity', label: 'Severity first' }
]

const idOf = (item: TaskItem) => item.task.id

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
  const args = toArguments(search, sort)
  const listed = JSON.stringify(args)
  const growing = useGrowing('listOutstandingTasks', args, idOf, () => listPlace(listed)?.count, { enabled: !waiting, keepPrevious: true })
  const work = growing.query
  const filters = filtersOf(search)
  const narrowing = narrowingOf(search)
  const active = describe(narrowing, { parties, targets })
  // Until the new answer comes, the rows are the old ones, open and closed as they were.
  const shownBy = useRef(narrowing)
  if (!work.isPlaceholderData) shownBy.current = narrowing
  const roots = useRoots(work.data, shownBy.current, search.view === 'flat')
  // The task viewed last can be further down than was read.
  const last = useLastTask(
    // With a root closed, the first one in sight may be yet to come.
    waiting || work.isPlaceholderData || !work.data || (typeof roots?.next === 'number' && !growing.failed) ? undefined : inSightFirst(work.data.items, roots).filter((i) => i.matches).map(idOf),
    !hasFilters(search),
    (task) => task.state === 'pending'
  )
  useFirstOpen(last.listed, (id) => link('task', { ...search, id }), last.elsewhere)

  /** Stays on the open task, so changing filters beside it does not close it. */
  const to = (next: WorkSearch) => here({ ...next, all: hasFilters(next) ? undefined : true })
  /** Filters are replaced as a whole. The search text stays unless `next` names it. */
  const go = (next: WorkSearch) => navigate(to({ view: search.view, saved: search.saved, search: narrowing.search, ...next }), { replace: true })
  const clear = () => go({ saved: undefined, search: undefined })
  const without = (key: keyof Narrowing) => {
    go({ ...filters, [key]: undefined, ...(key === 'target' ? { exact: undefined } : {}) })
  }
  const setSort = (next: WorkSort) => void preferences.update((p) => ({ ...p, sort: next }))

  const list = (
    <Panel flush fill>
      <div className={classes.tools}>
        <div className={classes.find}>
          <LateInput type="search" className={classes.search} aria-label="Search tasks" placeholder="Search titles, equipment and notes" value={narrowing.search ?? ''} onCommit={(text) => go({ ...filters, search: text || undefined })} />
          <Button variant="default" onClick={() => setFiltering(true)} leftSection={<IconFilter size={18} aria-hidden />}>
            Filters{active.length ? ` (${active.length})` : ''}
          </Button>
        </div>
        <SavedFilters search={search} preferences={preferences} onApply={go} />
        <NativeSelect
          aria-label="Sort"
          className={classes.sortSelect}
          value={sort}
          onChange={(event) => setSort(event.currentTarget.value as WorkSort)}
          data={SORTS}
        />
        <ViewControl view={search.view} onChange={(view) => navigate(to({ ...search, view }), { replace: true })} />
      </div>
      <ActiveFilters filters={active.map(({ key, text }) => ({ key, text, remove: () => without(key) }))} onClear={clear} />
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
              <ListBody listed={listed}>
                {page.items.length === 0 ? (
                  <NoTasks filtered={active.length > 0} onClear={clear} />
                ) : (
                  <GrowingList list={growing} listed={listed} what="tasks" next={roots?.next}>
                    <WorkRows page={page} roots={roots} narrowing={shownBy.current} old={work.isPlaceholderData} search={search} selected={selected} />
                  </GrowingList>
                )}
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

/** The first of these opens by itself, so those in a closed root come last. */
function inSightFirst(items: TaskItem[], roots: Roots | null) {
  if (!roots?.closed.size) return items
  const inside = byOrigin(toNodes(items))
  const [open, closed] = [ORIGINS.filter((o) => !roots.closed.has(o)), ORIGINS.filter((o) => roots.closed.has(o))]
  return [...open, ...closed].flatMap((o) => inside[o].map((n) => n.item))
}

function NoTasks({ filtered, onClear }: { filtered: boolean; onClear(): void }) {
  if (!filtered) return <EmptyState title="No outstanding tasks" />
  return <EmptyState title="No tasks match" action={<Button variant="default" onClick={onClear}>Show all outstanding tasks</Button>} />
}
