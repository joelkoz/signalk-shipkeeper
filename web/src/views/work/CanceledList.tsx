import { Button } from '@mantine/core'
import { IconFilter } from '@tabler/icons-react'
import { useState } from 'react'
import { useOperation, useRecords } from '../../api/queries'
import type { Result } from '../../api/types'
import { here, link, navigate } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { LateInput } from '../../components/LateInput'
import { ListBody } from '../../components/ListBody'
import { useFirstOpen } from '../../components/ListDetail'
import { ActiveFilters, ListTotal, Tools } from '../../components/ListTools'
import { useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Pager } from '../../components/Pager'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { EmptyState, QueryState } from '../../components/states'
import { formatInstant } from '../../lib/dates'
import { type Filters, type WorkSearch, describe, filtersOf, toCanceledArguments } from './criteria'
import { FilterPanel } from './Filters'
import { CANCELED } from './TaskDetail'
import { useLastTask } from './useLastTask'

/** Work that was canceled, with the reason, apart from everything still to do (D07, D11). */
export function CanceledList({ search, selected }: { search: WorkSearch; selected: string | null }) {
  const { data: parties } = useRecords('shipkeeperParties')
  const targets = useTargets()
  const [filtering, setFiltering] = useState(false)
  const canceled = useOperation('listCanceledTasks', toCanceledArguments(search))
  const { status: _status, ...filters } = filtersOf(search)
  const text = search.search
  const last = useLastTask(canceled.data?.items.map((i) => i.task.id), !text && describe(filters, {}).length === 0, (task) => task.state === 'canceled')
  useFirstOpen(last.listed, (id) => link('task', { ...search, id }), last.elsewhere)

  /** Stays on the open task, so changing the list beside it does not close it. */
  const to = (next: WorkSearch) => here({ ...next, size: search.size, state: 'canceled' as const })
  /** Changing what is listed starts again at the first page. */
  const go = (next: WorkSearch) => navigate(to(next), { replace: true })
  const change = (next: Filters) => go({ ...next, search: text })
  const active = [
    ...(text ? [{ key: 'search', text: `“${text}”`, remove: () => go(filters) }] : []),
    ...describe(filters, { parties, targets }).map((f) => ({ ...f, remove: () => change({ ...filters, [f.key]: undefined, ...(f.key === 'target' ? { exact: undefined } : {}) }) }))
  ]
  const list = (
    <Panel flush fill>
      <Tools>
        <LateInput type="search" aria-label="Search title, reason or equipment" value={text ?? ''} onCommit={(next) => go({ ...filters, search: next || undefined })} />
        <Button variant="default" onClick={() => setFiltering(true)} leftSection={<IconFilter size={18} aria-hidden />}>
          Filters{active.length ? ` (${active.length})` : ''}
        </Button>
      </Tools>
      <ActiveFilters filters={active} onClear={() => go({})} />
      <QueryState query={canceled} what="canceled tasks" rows={6}>
        {(page) => (
          <>
            <ListTotal>
              {page.total} canceled {page.total === 1 ? 'task' : 'tasks'}
            </ListTotal>
            <ListBody listed={JSON.stringify(toCanceledArguments(search))}>
              {page.items.length ? (
                <ul className={rows.list}>
                  {page.items.map((item) => (
                    <li key={item.task.id}>
                      <Canceled item={item} href={link('task', { ...search, id: item.task.id })} selected={item.task.id === selected} />
                    </li>
                  ))}
                </ul>
              ) : page.total ? (
                <EmptyState title="Nothing on this page" action={<Button variant="default" component="a" href={to({ ...search, page: undefined })}>First page</Button>} />
              ) : (
                <EmptyState title={active.length ? 'No canceled tasks match' : 'No tasks have been canceled'} />
              )}
              <Pager page={page.page} pageSize={page.pageSize} total={page.total} href={(n) => to({ ...search, page: n })} />
            </ListBody>
          </>
        )}
      </QueryState>
    </Panel>
  )
  return (
    <>
      <PageHeader title="Canceled tasks" back={{ label: 'Tasks', href: link('work'), within: true }} />
      {list}
      <FilterPanel opened={filtering} onClose={() => setFiltering(false)} value={filters} onChange={change} total={canceled.error ? undefined : canceled.data?.total} canceled />
    </>
  )
}

function Canceled({ item: { task, targetName }, href, selected }: { item: Result<'listCanceledTasks'>['items'][number]; href: string; selected: boolean }) {
  const vessel = useVessel()
  const { reason, action, canceledAt } = task.cancellation!
  return (
    <a href={href} className={rows.row} data-selected={selected || undefined} aria-current={selected ? 'true' : undefined}>
      <span className={rows.title}>{task.title}</span>
      <span className={rows.target}>{targetName}</span>
      <span className={rows.due}>{reason ?? 'No reason given'}</span>
      <span className={rows.target}>
        {vessel && `Canceled ${formatInstant(canceledAt, vessel.timeZone)}`}
        {CANCELED[action] && ` · ${CANCELED[action]}`}
      </span>
    </a>
  )
}
