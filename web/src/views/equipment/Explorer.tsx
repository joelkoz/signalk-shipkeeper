import { Button, NativeSelect, SegmentedControl } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { useOperation, useRecords } from '../../api/queries'
import { link, navigate, useRoute } from '../../app/router'
import { LateInput } from '../../components/LateInput'
import { ActiveFilters, ListTotal, Tools } from '../../components/ListTools'
import { pathNames } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Pager } from '../../components/Pager'
import { Panel } from '../../components/Panel'
import rowClasses from '../../components/Row.module.css'
import { EmptyState, ErrorState, PendingState, QueryState } from '../../components/states'
import { useSession } from '../../session/session'
import { type Dimension, type EquipmentSearch, DIMENSIONS, assemblyBranches, locationBranches, systemBranches } from './branches'
import { Browser } from './Browser'
import classes from './Equipment.module.css'
import { UnitRow, useSummaries } from './UnitRow'

const FILTERS = ['system', 'location', 'assembly', 'search', 'status'] as const

export function Explorer({ search, selected, beside }: { search: EquipmentSearch; selected: string | null; beside: boolean }) {
  const { canWrite } = useSession()
  const route = useRoute('equipment', 'component')
  const systemList = useRecords('shipkeeperSystems')
  const locationList = useRecords('shipkeeperLocations')
  const unitList = useRecords('shipkeeperComponents')
  const [systems, locations, units] = [systemList.data, locationList.data, unitList.data]
  const status = search.status ?? 'installed'
  const found = useOperation(
    'exploreEquipment',
    {
      systemId: search.system, locationId: search.location, assemblyId: search.assembly, search: search.search, status,
      page: search.page ?? 1, pageSize: Math.min(search.size ?? 50, 200)
    }
  )
  const summaries = useSummaries(found.data?.items ?? [])
  const systemPaths = systems && pathNames(systems, (s) => s.parentSystemId)
  const places = locations && pathNames(locations, (l) => l.parentLocationId)

  const { exact } = route.search as { exact?: boolean }
  const to = (next: EquipmentSearch) => (selected ? link('component', { ...next, exact, id: selected }) : link('equipment', next))
  /** Any change to what is listed starts at the first page. */
  const change = (next: EquipmentSearch) => ({ ...search, page: undefined, ...next })
  const filters = FILTERS.flatMap((key) => {
    const value = search[key]
    if (!value) return []
    const text = {
      system: () => `System: ${systemPaths?.get(value) ?? '…'}`,
      location: () => `Location: ${places?.get(value) ?? '…'}`,
      assembly: () => `Assembly: ${units?.find((u) => u.id === value)?.displayName ?? '…'}`,
      search: () => `Search: ${value}`,
      status: () => (value === 'retired' ? 'Retired only' : 'Installed and retired')
    }[key]()
    return [{ key, text, remove: () => navigate(to(change({ [key]: undefined }))) }]
  })
  const clear = { view: search.view, size: search.size }
  const dimension: Dimension = search.view ?? 'system'
  const branches =
    dimension === 'system'
      ? systems && systemBranches(systems)
      : dimension === 'location'
        ? locations && locationBranches(locations)
        : units && assemblyBranches(units.filter((u) => status === 'all' || u.status === status))
  if (units?.length === 0 && !beside) return <FirstSteps places={Boolean(systems?.length && locations?.length)} />

  const results = (
    <Panel flush>
      <Tools>
        <LateInput type="search" aria-label="Search equipment" value={search.search ?? ''} onCommit={(text) => navigate(to(change({ search: text || undefined })), { replace: true })} />
        <NativeSelect
          aria-label="Status"
          value={status}
          onChange={(event) => {
            const value = event.currentTarget.value
            navigate(to(change({ status: value === 'retired' || value === 'all' ? value : undefined })))
          }}
          data={[
            { value: 'installed', label: 'Installed' },
            { value: 'retired', label: 'Retired' },
            { value: 'all', label: 'All' }
          ]}
        />
      </Tools>
      <ActiveFilters filters={filters} onClear={() => navigate(to(clear))} />
      <QueryState query={found} what="equipment" rows={6}>
        {(page) => (
          <>
            <ListTotal>
              {page.total} {page.total === 1 ? 'unit' : 'units'}
            </ListTotal>
            {page.items.length === 0 ? (
              <EmptyState
                title={page.total ? 'Nothing on this page' : 'No equipment matches'}
                action={
                  <Button variant="default" component="a" href={to(page.total ? { ...search, page: undefined } : clear)}>
                    {page.total ? 'First page' : 'Show all equipment'}
                  </Button>
                }
              />
            ) : (
              <div className={classes.units}>
                {locationList.error && !locations && <ErrorState error={locationList.error} what="where each unit is" retry={() => void locationList.refetch()} />}
                {summaries.error && (
                  <ErrorState error={summaries.error} what="what needs attention" retry={summaries.retry} />
                )}
                <ul className={rowClasses.list} aria-label="Equipment">
                  {page.items.map((unit) => (
                    <li key={unit.id}>
                      <UnitRow
                        unit={unit}
                        place={places?.get(unit.locationId ?? '')}
                        summary={summaries.data?.get(unit.id)}
                        href={link('component', { ...search, id: unit.id })}
                        selected={unit.id === selected}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <Pager page={page.page} pageSize={page.pageSize} total={page.total} href={(n) => to({ ...search, page: n })} />
          </>
        )}
      </QueryState>
    </Panel>
  )
  if (beside) return results
  return (
    <>
      <PageHeader title="Equipment" actions={<HeaderActions canWrite={canWrite} search={search} />} />
      <div className={classes.explorer}>
        <Panel flush>
          <div className={classes.browse}>
            <SegmentedControl
              fullWidth
              classNames={{ label: classes.dimension! }}
              aria-label="Browse by"
              value={dimension}
              onChange={(view) => navigate(link('equipment', { ...search, view: view === 'system' ? undefined : (view as Dimension) }), { replace: true })}
              data={DIMENSIONS.map(({ value, label }) => ({ value, label }))}
            />
          </div>
          {!branches ? (
            <PendingState queries={[{ system: systemList, location: locationList, assembly: unitList }[dimension]]} what={DIMENSIONS.find((d) => d.value === dimension)!.all.slice(4)} />
          ) : (
              <Browser dimension={dimension} branches={branches} selected={search[dimension]} href={(id) => link('equipment', change({ [dimension]: id }))} />
          )}
        </Panel>
        {results}
      </div>
    </>
  )
}

function HeaderActions({ canWrite, search }: { canWrite: boolean; search?: EquipmentSearch }) {
  return (
    <>
      {canWrite && (
        <Button
          component="a"
          href={link('newComponent', { system: search?.system, location: search?.location, parent: search?.assembly })}
          leftSection={<IconPlus size={18} aria-hidden />}
        >
          Add equipment
        </Button>
      )}
      <Button variant="default" component="a" href={link('models')}>
        Models
      </Button>
      <Button variant="default" component="a" href={link('places')}>
        Systems and locations
      </Button>
    </>
  )
}

function FirstSteps({ places }: { places: boolean }) {
  const { canWrite } = useSession()
  return (
    <>
      <PageHeader title="Equipment" actions={<HeaderActions canWrite={canWrite} />} />
      <Panel flush>
        <EmptyState title="No equipment yet">
          {places
            ? 'Add each unit you maintain, such as an engine or a pump. Parts can be added to a unit later.'
            : 'Each unit belongs to a system, such as Plumbing, and has a location, such as Engine Room. You can set these up first, or add them as you go.'}
        </EmptyState>
      </Panel>
    </>
  )
}
