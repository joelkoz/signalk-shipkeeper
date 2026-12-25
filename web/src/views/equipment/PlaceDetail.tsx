import { Button, Menu } from '@mantine/core'
import { IconChevronDown } from '@tabler/icons-react'
import { useRef, useState } from 'react'
import { ApiError } from '../../api/errors'
import { useOperation, useRecords } from '../../api/queries'
import { link, navigate } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { pathNames, targetValue } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveNotice } from '../../components/SaveNotice'
import { ErrorState, QueryProblem, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useSave } from '../../components/useSave'
import { useEditInPlace } from '../../components/useEditInPlace'
import { WorkRow } from '../../components/WorkRow'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { RelatedDocuments } from '../documents/RelatedDocuments'
import classes from './Equipment.module.css'
import { type EditablePlace, PLACE, PlaceForm, usePlaces } from './places'
import type { EquipmentSearch, View } from './tree'
import { UnitRow, useSummaries } from './UnitRow'
import { IncidentsPanel } from '../incidents/IncidentsPanel'

const SHOWN = 10

/** A system or a location: its work and the equipment in it. */
export function PlaceDetail({ kind, id, search }: { kind: View; id: string; search: EquipmentSearch }) {
  const { query, places } = usePlaces(kind)
  const back = { label: 'Equipment', href: link('equipment', { ...search, view: kind }) }
  const edit = useEditInPlace()
  // While it is being edited, a removal elsewhere leaves the entries to be copied. Saving then says why it fails.
  const held = useRef<EditablePlace | undefined>(undefined)
  const found = places?.find((p) => p.id === id)
  if (found) held.current = found
  return (
    <QueryState<unknown> query={query} what={`this ${kind}`} header={<PageHeader title={PLACE[kind].name} back={back} />}>
      {() => {
        const place = found ?? (edit.editing ? held.current : undefined)
        if (place) return <Detail kind={kind} place={place} places={places!} back={back} edit={edit} />
        return (
          <>
            <PageHeader title={PLACE[kind].name} back={back} />
            <ErrorState error={new ApiError(404, { code: 'notFound', message: `This ${kind} no longer exists.` })} what={`this ${kind}`} />
          </>
        )
      }}
    </QueryState>
  )
}

function Detail({ kind, place, places, back, edit }: { kind: View; place: EditablePlace; places: EditablePlace[]; back: { label: string; href: string }; edit: ReturnType<typeof useEditInPlace> }) {
  const { canWrite } = useSession()
  const offline = useOffline()
  const confirm = useConfirm()
  const save = useSave()
  const { id, name } = place
  const above = places.find((p) => p.id === place.parentId)
  const path = above && pathNames(places, (p) => p.parentId).get(above.id)
  const target = targetValue({ kind, id })
  const work = useOperation('listOutstandingTasks', { targetKind: kind, targetId: id, view: 'flat', sort: 'due', pageSize: SHOWN })

  async function remove() {
    const sure = await confirm({ title: `Remove ${name}?`, body: `This works only if nothing uses this ${kind}.`, action: `Remove ${kind}`, danger: true })
    if (!sure) return
    if (await save.operation('removeRecord', { type: kind === 'system' ? 'systems' : 'locations', id, expectedRevision: place.revision })) {
      toast.success(`${name} was removed.`)
      navigate(link('equipment', { view: kind }), { replace: true })
    }
  }
  if (edit.editing) {
    return (
      <div className={classes.form} ref={edit.form}>
        <PageHeader title={`Edit ${name}`} name={name} />
        <Panel>
          <PlaceForm kind={kind} place={place} onCancel={edit.stop} onSaved={() => (edit.stop(), toast.success('Changes saved.'))} />
        </Panel>
      </div>
    )
  }
  return (
    <>
      <PageHeader
        title={name}
        subtitle={<>{PLACE[kind].name}{above && <> in <a className={classes.inText} href={link(kind, { id: above.id })}>{path}</a></>}</>}
        back={back}
        actions={
          canWrite && (
            <>
              <Button variant="default" ref={edit.button} onClick={edit.start}>Edit</Button>
              <Menu position="bottom-end" width={220}>
                <Menu.Target>
                  <Button variant="default" rightSection={<IconChevronDown size={16} aria-hidden />} loading={save.busy}>More</Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item color="red" mih={44} disabled={offline} onClick={() => void remove()}>Remove this {kind}…</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </>
          )
        }
      />
      <div className={classes.sections}>
        <SaveNotice save={save} />
        <Panel
          title="Outstanding tasks" count={work.data?.total} flush
          href={work.data?.total ? link('work', { target }) : undefined}
          fold="place/tasks" problem={<QueryProblem query={work} what="tasks" />}
          actions={canWrite && <Button variant="subtle" px="xs" component="a" href={link('newTask', { for: target })} aria-label="Add task">Add</Button>}
        >
          <QueryState query={work} what="tasks">
            {(page) =>
              page.total === 0 ? (
                <p className={classes.none}>Nothing outstanding for the {kind} itself.</p>
              ) : (
                <>
                  <ul className={rows.list} aria-label="Outstanding tasks">
                    {page.items.map((item) => <li key={item.task.id}><WorkRow item={item} href={link('task', { id: item.task.id })} /></li>)}
                  </ul>
                  {page.total > SHOWN && <a className={classes.more} href={link('work', { target })}>See all {page.total}</a>}
                </>
              )
            }
          </QueryState>
        </Panel>
        <Units kind={kind} id={id} />
        <IncidentsPanel query={kind === 'system' ? { systemId: id } : { locationId: id }} target={{ kind, id }} none={`Nothing went wrong here, as far as is recorded.`} all={link('incidents', { [kind]: id })} fold="place/incidents" />
        <RelatedDocuments target={{ kind, id }} fold="place/documents" />
      </div>
    </>
  )
}

/** The installed units here and in any smaller place within, each once. */
function Units({ kind, id }: { kind: View; id: string }) {
  const { canWrite } = useSession()
  const [size, setSize] = useState(SHOWN)
  const [retired, setRetired] = useState(false)
  const { data: locations } = useRecords('shipkeeperLocations')
  const where = { [kind === 'system' ? 'systemId' : 'locationId']: id }
  const found = useOperation('exploreEquipment', { ...where, status: retired ? 'all' : 'installed', page: 1, pageSize: size }, { keepPrevious: true })
  // Retired units still count when the place is removed, so they are a choice away.
  const old = useOperation('exploreEquipment', { ...where, status: 'retired', page: 1, pageSize: 1 })
  const more = old.data?.total ?? 0
  const summaries = useSummaries(found.data?.items ?? [])
  const paths = locations && pathNames(locations, (l) => l.parentLocationId)
  return (
    <Panel
      title="Equipment" count={found.data?.total} flush fold="place/equipment"
      problem={<>
        <QueryProblem query={found} what="its equipment" />
        {summaries.error && <ErrorState error={summaries.error} what="what needs attention" retry={summaries.retry} />}
      </>}
      actions={canWrite && <Button variant="subtle" px="xs" component="a" href={link('newComponent', { view: kind, [kind]: id })} aria-label="Add a component here">Add</Button>}
    >
      <QueryState query={found} what="its equipment">
        {(page) =>
          page.total === 0 ? (
            <>
              <p className={classes.none}>No equipment here.</p>
              {more > 0 && <Button variant="subtle" fullWidth onClick={() => setRetired(true)}>Show {more} retired {more === 1 ? 'unit' : 'units'}</Button>}
            </>
          ) : (
            <div className={classes.units}>
              {summaries.error && <ErrorState error={summaries.error} what="what needs attention" retry={summaries.retry} />}
              <ul className={rows.list} aria-label="Its equipment">
                {page.items.map((unit) => (
                  <li key={unit.id}>
                    <UnitRow unit={unit} place={paths?.get(unit.locationId ?? '')} summary={summaries.data?.get(unit.id)} href={link('component', { id: unit.id })} />
                  </li>
                ))}
              </ul>
              {page.total > page.items.length && (
                <Button variant="subtle" fullWidth onClick={() => setSize(Math.min(size + 50, 200))} loading={found.isPlaceholderData} disabled={size >= 200}>
                  Show more
                </Button>
              )}
              {!retired && more > 0 && <Button variant="subtle" fullWidth onClick={() => setRetired(true)}>Show {more} retired {more === 1 ? 'unit' : 'units'} too</Button>}
            </div>
          )
        }
      </QueryState>
    </Panel>
  )
}
