import { Button, Menu, NativeSelect, SegmentedControl } from '@mantine/core'
import { IconChevronDown, IconPlus } from '@tabler/icons-react'
import { useMemo } from 'react'
import { useOperation, useRecords } from '../../api/queries'
import { here, link, navigate } from '../../app/router'
import { LateInput } from '../../components/LateInput'
import { ListBody } from '../../components/ListBody'
import { useFirstOpen } from '../../components/ListDetail'
import { ListTotal, Tools } from '../../components/ListTools'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { EmptyState, ErrorState, PendingState } from '../../components/states'
import { useStore } from '../../lib/store'
import { useSession } from '../../session/session'
import classes from './Equipment.module.css'
import { useMeters } from '../../components/useMeters'
import { formatAmount } from '../../lib/units'
import { EquipmentTree } from './EquipmentTree'
import { PLACE, usePlaces } from './places'
import { Switcher } from './Switcher'
import { type EquipmentSearch, type Node, type TreeFilter, type View, allNodes, chosenRow, equipmentTree, narrows, rowId, trail, unitCount } from './tree'

/** Every unit with its parts, in the systems or the locations they belong to. */
export function EquipmentList({ search, view, selected, onAddPlace }: { search: EquipmentSearch; view: View; selected: string | null; onAddPlace(kind: View): void }) {
  const { canWrite } = useSession()
  const { query: placeList, places } = usePlaces(view)
  const unitList = useRecords('shipkeeperComponents')
  const units = unitList.data
  const summaries = useOperation('getMaintenanceSummaries', {})
  const marks = useMemo(() => summaries.data && new Map(summaries.data.map((s) => [s.componentId, s])), [summaries.data])
  // Each unit's own meters, so metered equipment stands out (D17).
  const meters = useMeters()
  const readings = useMemo(() => {
    const found = new Map<string, string>()
    for (const { meter, unit } of meters?.values() ?? []) {
      const text = meter.physicalReading === null ? 'no reading' : formatAmount(meter.physicalReading, unit)
      found.set(meter.componentId, [found.get(meter.componentId), text].filter(Boolean).join(', '))
    }
    return found
  }, [meters])
  const status = search.status ?? 'installed'
  const filter: TreeFilter = { search: search.search ?? '', status }
  // The open unit stays in sight, even when the status would leave it out.
  const open = selected !== null && !selected.includes('/') ? selected : undefined
  const tree = useMemo(() => places && units && equipmentTree(view, places, units, filter, open), [view, places, units, filter.search, status, open])
  const shown = { view, search: search.search, status: search.status }
  const href = (kind: Node['kind'], id: string) => (kind === 'component' ? link('component', { ...shown, id }) : link(kind === 'location' ? 'location' : 'system', { ...shown, id }))

  const chosen = useStore(chosenRow)
  const trailHere = useMemo(() => {
    if (!tree || selected === null) return []
    const fits = (n: Node) => rowId(n.kind, n.id) === selected
    const path = trail(tree, (n) => n.key === chosen && fits(n))
    return path.length ? path : trail(tree, fits)
  }, [tree, selected, chosen])

  const choices = useMemo(() => tree && new Map(allNodes(tree).filter((n) => n.kind !== 'none').map((n) => [rowId(n.kind, n.id), n])), [tree])
  useFirstOpen(choices && [...choices.keys()], (id) => {
    const node = choices!.get(id)!
    return href(node.kind, node.id)
  })

  /** Stays on what is open, so changing the list does not close it. A system has no row among the locations. */
  /** A system has no row among the locations, so another tree leaves it. */
  const to = (next: EquipmentSearch) => (selected?.split('/')[0] === (next.view === 'system' ? 'location' : 'system') ? link('equipment', next) : here(next))
  const change = (next: EquipmentSearch) => navigate(to({ ...shown, ...next }), { replace: true })

  const bare = places?.length === 0 && units?.length === 0
  return (
    <>
      <PageHeader title="Equipment" switcher={<Switcher at="equipment" />} actions={canWrite && <Add view={view} at={trailHere} search={shown} onAddPlace={onAddPlace} />} />
      <Panel flush fill>
        <div className={classes.browse}>
          <SegmentedControl
            fullWidth aria-label="Browse by" value={view} onChange={(next) => change({ view: next as View })}
            data={[{ value: 'system', label: 'System' }, { value: 'location', label: 'Location' }]}
          />
        </div>
        <Tools>
          <LateInput type="search" aria-label="Search equipment" value={search.search ?? ''} onCommit={(text) => change({ search: text || undefined })} />
          <NativeSelect
            aria-label="Status" className={classes.status} value={status}
            onChange={(event) => {
              const { value } = event.currentTarget
              change({ status: value === 'retired' || value === 'all' ? value : undefined })
            }}
            data={[{ value: 'installed', label: 'Installed' }, { value: 'retired', label: 'Retired' }, { value: 'all', label: 'All' }]}
          />
        </Tools>
        {!tree ? (
          <PendingState queries={[placeList, unitList]} what="equipment" />
        ) : bare ? (
          <EmptyState title="No equipment yet">
            Add each unit you maintain, such as an engine or a pump. Each one belongs to a system, such as Plumbing, and has a location, such as Engine Room. You can add
            these first, or as you go.
          </EmptyState>
        ) : (
          <>
            <ListTotal>{count(unitCount(tree))}</ListTotal>
            <ListBody listed={`${view} ${filter.search} ${status}`}>
              {summaries.error && !summaries.data && <ErrorState error={summaries.error} what="what needs attention" retry={() => void summaries.refetch()} />}
              {tree.length === 0 ? (
                <EmptyState title="No equipment matches" action={<Button variant="default" onClick={() => change({ search: undefined, status: undefined })}>Show all equipment</Button>} />
              ) : (
                <EquipmentTree key={`${view} ${filter.search} ${status}`} tree={tree} here={trailHere} unfolded={narrows(filter)} marks={marks} readings={readings} href={(n) => href(n.kind, n.id)} />
              )}
            </ListBody>
          </>
        )}
      </Panel>
    </>
  )
}
const count = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`

/** Adds a system or a location, or equipment where the selected row is. */
function Add({ view, at, search, onAddPlace }: { view: View; at: Node[]; search: EquipmentSearch; onAddPlace(kind: View): void }) {
  const place = at.filter((n) => n.kind === view).at(-1)
  return (
    <Menu position="bottom-end" width={200}>
      <Menu.Target>
        <Button leftSection={<IconPlus size={18} aria-hidden />} rightSection={<IconChevronDown size={16} aria-hidden />}>
          Add
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item mih={44} onClick={() => onAddPlace(view)}>{PLACE[view].name}</Menu.Item>
        <Menu.Item mih={44} component="a" href={link('newComponent', { ...search, [view]: place?.id })}>New component</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  )
}
