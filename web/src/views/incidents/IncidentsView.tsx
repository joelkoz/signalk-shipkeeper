import { Button, Select, Stack } from '@mantine/core'
import { IconFilter, IconPlus } from '@tabler/icons-react'
import { useRef, useState } from 'react'
import { useRecords } from '../../api/queries'
import { type Search, here, link, navigate, useRoute } from '../../app/router'
import { FormDialog } from '../../components/FormDialog'
import { LateInput } from '../../components/LateInput'
import { ListBody } from '../../components/ListBody'
import { ListDetail, openAdded, useFirstOpen } from '../../components/ListDetail'
import { ActiveFilters, ListTotal, Tools } from '../../components/ListTools'
import { useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { TargetPicker } from '../../components/pickers'
import rows from '../../components/Row.module.css'
import { EmptyState, QueryState } from '../../components/states'
import { INCIDENT_STATUS, options } from '../../lib/words'
import { useSession } from '../../session/session'
import { IncidentDetail } from './IncidentDetail'
import { IncidentRow } from './IncidentRow'
import { LogIncident } from './LogIncident'
import { useOpenTasks } from './useOpenTasks'

type Filters = Search<'incidents'>
const text = (n: number) => `${n} ${n === 1 ? 'incident' : 'incidents'}`

/** What went wrong, beside one incident (D115). */
export default function IncidentsView() {
  const route = useRoute('incidents', 'incident')
  const selected = route.name === 'incident' ? route.params.id : null
  // Held here, so that a change of width, which can take the list away, leaves it open.
  const [logging, setLogging] = useState(false)
  return (
    <>
      <ListDetail label="Incidents" tab="incidents" routes={['incidents', 'incident']} selected={selected} list={<List filters={route.search} selected={selected} onLog={() => setLogging(true)} />}>
        {selected !== null && <IncidentDetail key={selected} id={selected} filters={route.search} />}
      </ListDetail>
      {logging && (
        <LogIncident
          onClose={() => setLogging(false)}
          onLogged={(id) => {
            setLogging(false)
            // The filters could leave the new one out.
            navigate(here({}), { replace: true })
            openAdded(link('incident', { id }))
          }}
        />
      )}
    </>
  )
}

function List({ filters, selected, onLog }: { filters: Filters; selected: string | null; onLog(): void }) {
  const { status, search, component, exact, system, location } = filters
  const incidents = useRecords('shipkeeperIncidents', {
    ...(status ? { status } : {}), ...(search ? { search } : {}), ...(component ? (exact ? { componentId: component } : { assemblyId: component }) : {}),
    ...(system ? { systemId: system } : {}), ...(location ? { locationId: location } : {})
  })
  const targets = useTargets()
  const openTasks = useOpenTasks()
  const { canWrite } = useSession()
  const [filtering, setFiltering] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const filter = (next: Filters) => navigate(here(next), { replace: true })
  // The collection comes by ID, and this is the order of the list.
  const shown = incidents.data && [...incidents.data].sort(byUrgency)
  useFirstOpen(shown?.map((i) => i.id), (id) => link('incident', { ...filters, id }))
  const place = component ? `component:${component}` : system ? `system:${system}` : location ? `location:${location}` : null
  const about = place && (targets?.find((t) => t.value === place)?.name ?? '…')
  const count = [status, place].filter(Boolean).length
  const filtered = count > 0 || search !== undefined
  return (
    <>
      <PageHeader title="Incidents" actions={canWrite && <Button onClick={onLog} leftSection={<IconPlus size={18} aria-hidden />}>Log incident</Button>} />
      <Panel flush fill>
        <Tools>
          <LateInput type="search" aria-label="Search incidents" placeholder="Search titles, causes and notes" value={search ?? ''} onCommit={(typed) => filter({ ...filters, search: typed.trim() || undefined })} />
          <Button ref={button} variant="default" onClick={() => setFiltering(true)} leftSection={<IconFilter size={18} aria-hidden />}>Filters{count ? ` (${count})` : ''}</Button>
        </Tools>
        <ActiveFilters
          filters={[
            ...(status ? [{ key: 'status', text: INCIDENT_STATUS[status], remove: () => (button.current?.focus(), filter({ ...filters, status: undefined })) }] : []),
            ...(about ? [{ key: 'place', text: exact ? `${about}, without its parts` : about, remove: () => (button.current?.focus(), filter({ status, search })) }] : [])
          ]}
          onClear={() => (button.current?.focus(), filter({}))}
        />
        <QueryState query={incidents} what="the incidents" rows={6}>
          {() => (
            <>
              <ListTotal>{text(shown!.length)}</ListTotal>
              <ListBody listed={JSON.stringify(filters)}>
                {shown!.length === 0 ? (
                  filtered ? (
                    <EmptyState title="No incidents match" action={<Button variant="default" onClick={() => filter({})}>Show all</Button>} />
                  ) : (
                    <EmptyState title="No incidents yet">Log what goes wrong aboard: what happened, how you looked into it and what the cause was. What there is to do about it goes on the task list.</EmptyState>
                  )
                ) : (
                  <ul className={rows.list} aria-label="Incidents">
                    {shown!.map((i) => <li key={i.id}><IncidentRow incident={i} href={link('incident', { ...filters, id: i.id })} selected={i.id === selected} openTasks={openTasks(i)} /></li>)}
                  </ul>
                )}
              </ListBody>
            </>
          )}
        </QueryState>
      </Panel>
      {filtering && (
        <FormDialog opened onClose={() => (setFiltering(false), button.current?.focus())} title="Filters">
          <Stack>
            <Select label="Status" placeholder="Any" clearable data={options(INCIDENT_STATUS)} value={status ?? null} onChange={(v) => filter({ ...filters, status: (v ?? undefined) as Filters['status'] })} />
            <TargetPicker
              label="Equipment or place" placeholder="Any" includeRetired value={place ? ({ kind: place.split(':')[0], id: place.split(':')[1] } as never) : null}
              onChange={(t) => filter({ status, search, ...(t?.kind === 'component' ? { component: t.id } : t?.kind === 'system' ? { system: t.id } : t?.kind === 'location' ? { location: t.id } : {}) })}
            />
            <Button onClick={() => (setFiltering(false), button.current?.focus())}>{shown ? `Show ${text(shown.length)}` : 'Show incidents'}</Button>
          </Stack>
        </FormDialog>
      )}
    </>
  )
}

const RANK = { open: 0, watching: 1, closed: 2 }
type Sorted = Parameters<typeof IncidentRow>[0]['incident']
/** As the server lists them: those that need someone first, and the latest first in each. */
function byUrgency(a: Sorted, b: Sorted): number {
  const later = (x: string | null, y: string | null) => (x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? 1 : -1)
  return RANK[a.status] - RANK[b.status] || later(a.startedOn, b.startedOn) || later(a.startedAt, b.startedAt) || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1)
}
