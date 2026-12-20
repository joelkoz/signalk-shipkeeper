import { Button, NativeSelect } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { useRecords } from '../../api/queries'
import { type Search, link, navigate, useRoute } from '../../app/router'
import { Tools } from '../../components/ListTools'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { EmptyState, QueryState } from '../../components/states'
import { ListDetail } from '../../components/ListDetail'
import { useSession } from '../../session/session'
import { MeterRow } from '../dashboard/rows'
import { MeterDetail } from './MeterDetail'

/** Every meter, one of them, or both when there is room. */
export default function MetersView() {
  const route = useRoute('meters', 'meter')
  const selected = route.name === 'meter' ? route.params.id : null
  return (
    <ListDetail label="Meter list" selected={selected} list={(beside) => <MeterList search={route.search} selected={selected} beside={beside} />}>
      {selected && <MeterDetail key={selected} id={selected} />}
    </ListDetail>
  )
}

const STATUS = [
  { value: '', label: 'All meters' },
  { value: 'current', label: 'Up to date' },
  { value: 'stale', label: 'Old reading' },
  { value: 'missing', label: 'No reading' },
  { value: 'review', label: 'Needs review' }
]

function MeterList({ search, selected, beside }: { search: Search<'meters'>; selected: string | null; beside: boolean }) {
  const { canWrite } = useSession()
  const meters = useRecords('shipkeeperMeters')
  const { status } = search
  const to = (next: Search<'meters'>) => (selected ? link('meter', { ...next, id: selected }) : link('meters', next))
  const list = (
    <Panel flush>
      <QueryState query={meters} what="meters">
        {(all) => {
          if (!all.length) return <EmptyState title="No meters yet">Add one for each counter you go by, such as engine hours.</EmptyState>
          const found = all
            .filter((m) => !status || (status === 'review' ? m.reviewPending : m.freshness === status))
            .sort((a, b) => a.displayName.localeCompare(b.displayName) || (a.id < b.id ? -1 : 1))
          return (
            <>
              <Tools>
                <NativeSelect
                  aria-label="Status"
                  value={status ?? ''}
                  onChange={(event) => navigate(to({ status: (event.currentTarget.value || undefined) as typeof status }))}
                  data={STATUS}
                />
              </Tools>
              {found.length ? (
                <ul className={rows.list} aria-label="Meters">
                  {found.map((m) => (
                    <li key={m.id}>
                      <MeterRow meter={m} href={link('meter', { ...search, id: m.id })} selected={m.id === selected} />
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="No meters match" action={<Button variant="default" component="a" href={to({})}>Show all meters</Button>} />
              )}
            </>
          )
        }}
      </QueryState>
    </Panel>
  )
  if (beside) return list
  return (
    <>
      <PageHeader
        title="Meters"
        actions={canWrite && <Button component="a" href={link('newMeter')} leftSection={<IconPlus size={18} aria-hidden />}>Add meter</Button>}
      />
      {list}
    </>
  )
}
