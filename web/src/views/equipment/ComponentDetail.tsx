import { Button, Checkbox, Menu, Switch, Text } from '@mantine/core'
import { IconChevronDown } from '@tabler/icons-react'
import type { ReactNode } from 'react'
import { useOperation, useRecord, useRecords } from '../../api/queries'
import type { Component, Result } from '../../api/types'
import { type Search, link, listPart, navigate } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { Facts } from '../../components/Facts'
import { Tag } from '../../components/labels'
import { modelText, pathNames, targetValue } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel, Shortened } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveNotice } from '../../components/SaveNotice'
import { SectionAction } from '../../components/SectionAction'
import { QueryProblem, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useSave } from '../../components/useSave'
import { WorkRow } from '../../components/WorkRow'
import { formatDate } from '../../lib/dates'
import { formatMoney } from '../../lib/money'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { ForecastRow } from '../dashboard/rows'
import { UnitDocuments } from '../documents/RelatedDocuments'
import { UnitMeters } from './UnitMeters'
import classes from './Equipment.module.css'
import { UnitLinks, UnitNotes } from './UnitNotes'
import { ServiceRow } from './ServiceRow'
import { sharedText } from '../history/ServiceText'
import { IncidentsPanel } from '../incidents/IncidentsPanel'

const SHOWN = 10

type DetailSearch = Search<'component'>

export function ComponentDetail({ id, search }: { id: string; search: DetailSearch }) {
  const component = useRecord('shipkeeperComponents', id)
  const filters = listPart('component', search)
  return (
    <QueryState query={component} what="this equipment" header={<PageHeader title="Equipment" back={{ label: 'Equipment', href: link('equipment', filters) }} />}>
      {(unit) => <Detail unit={unit} search={search} />}
    </QueryState>
  )
}

function Detail({ unit, search }: { unit: Component; search: DetailSearch }) {
  const { canWrite } = useSession()
  const { exact } = search
  const filters = listPart('component', search)
  const unitList = useRecords('shipkeeperComponents')
  const units = unitList.data
  const save = useSave()
  const identity = modelText(unit)
  return (
    <>
      <PageHeader
        title={unit.displayName}
        subtitle={
          <>
            {unit.status === 'retired' && <Tag>Retired</Tag>} {identity}
          </>
        }
        back={{ label: 'Equipment', href: link('equipment', filters) }}
        actions={canWrite && <Actions unit={unit} search={search} save={save} />}
      />
      <div className={classes.sections}>
        <SaveNotice save={save} />
        <Identity unit={unit} units={units} />
        <UnitMeters unit={unit} units={units} />
        <Subcomponents unit={unit} search={search} list={unitList} />
        <div className={classes.scope}>
          <Switch
            size="md"
            classNames={{ body: classes.switch!, label: classes.switchLabel! }}
            label="Include subcomponents"
            checked={!exact}
            onChange={(event) => navigate(link('component', { ...search, id: unit.id, exact: event.currentTarget.checked ? undefined : true }), { replace: true })}
          />
          <Text c="dimmed" size="sm">
            {exact ? `Only ${unit.displayName} itself` : 'Covers the assembly as it is now'}
          </Text>
        </div>
        <Related unit={unit} exact={exact === true} />
      </div>
    </>
  )
}

/** The units it is made of. Those that were retired are there when someone asks (D118). */
function Subcomponents({ unit, search, list }: { unit: Component; search: DetailSearch; list: ReturnType<typeof useRecords<'shipkeeperComponents'>> }) {
  const { canWrite } = useSession()
  const all = list.data?.filter((u) => u.parentComponentId === unit.id).sort((a, b) => a.displayName.localeCompare(b.displayName))
  const retired = all?.filter((p) => p.status === 'retired').length ?? 0
  const parts = search.retiredParts ? all : all?.filter((p) => p.status !== 'retired')
  return (
    <Panel
      title="Subcomponents"
      count={parts?.length}
      flush
      // Its first name, "Parts", stays in what browsers and addresses hold.
      fold="unit/parts"
      shorten
      problem={<QueryProblem query={list} what="its subcomponents" />}
      option={
        retired > 0 && (
          // Kept in the address, so that coming back from one of them finds the list as it was.
          <Checkbox
            label="Show removed/retired"
            checked={search.retiredParts ?? false}
            onChange={(event) => navigate(link('component', { ...search, id: unit.id, retiredParts: event.currentTarget.checked || undefined }), { replace: true })}
          />
        )
      }
      actions={
        canWrite && unit.status === 'installed' && (
          <SectionAction label="Add component" href={link('newComponent', { parent: unit.id })}>
            <Shortened short="Add">Add component</Shortened>
          </SectionAction>
        )
      }
    >
      <QueryState query={list} what="its subcomponents">
        {() =>
          parts!.length > 0 ? (
            <ul className={rows.list} aria-label="Subcomponents">
              {parts!.map((p) => (
                <li key={p.id}>
                  <a className={rows.row} href={link('component', { id: p.id })}>
                    <span className={rows.title}>{p.displayName}</span>
                    <span className={rows.target}>
                      {p.status === 'retired' && <Tag>Retired</Tag>} {[modelText(p), p.serialNumber && `S/N ${p.serialNumber}`].filter(Boolean).join(' · ')}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className={classes.none}>{retired === 0 ? 'No subcomponents recorded.' : retired === 1 ? '1 retired subcomponent is hidden.' : `${retired} retired subcomponents are hidden.`}</p>
          )
        }
      </QueryState>
    </Panel>
  )
}

function Identity({ unit, units }: { unit: Component; units: Component[] | undefined }) {
  const { data: systems } = useRecords('shipkeeperSystems')
  const { data: locations } = useRecords('shipkeeperLocations')
  const systemPaths = systems && pathNames(systems, (s) => s.parentSystemId)
  const places = locations && pathNames(locations, (l) => l.parentLocationId)
  const named = (other: string | null | undefined) =>
    other && <a href={link('component', { id: other })}>{units?.find((u) => u.id === other)?.displayName ?? '…'}</a>
  const successor = units?.find((u) => u.replacesId === unit.id)
  return (
    <Panel title="Details">
      <Facts
        items={[
          ['Model', unit.modelId && <a href={link('model', { id: unit.modelId })}>{modelText(unit)}</a>],
          ['Serial number', unit.serialNumber],
          ['Location', unit.locationId && <a href={link('location', { id: unit.locationId })}>{places?.get(unit.locationId) ?? '…'}</a>],
          [
            unit.systemIds.length === 1 ? 'System' : 'Systems',
            unit.systemIds.length > 0 &&
              unit.systemIds.map((id) => (
                <div key={id}>
                  <a href={link('system', { id })}>{systemPaths?.get(id) ?? '…'}</a>
                </div>
              ))
          ],
          ['Part of', named(unit.parentComponentId)],
          ['Installed', unit.installedOn && formatDate(unit.installedOn)],
          ['Removed', unit.status === 'retired' && (unit.removedOn ? formatDate(unit.removedOn) : 'Date not recorded')],
          ['Replaced', named(unit.replacesId)],
          ['Replaced by', named(successor?.id)]
        ]}
      />
      <UnitNotes notes={unit.notes} />
      <UnitLinks links={unit.links} />
    </Panel>
  )
}

/** Work, forecasts, history, documents and costs, all for the same units (D57). */
function Related({ unit, exact }: { unit: Component; exact: boolean }) {
  const { canWrite } = useSession()
  const scope = { includeSubcomponents: !exact }
  const work = useOperation('listOutstandingTasks', { targetKind: 'component', targetId: unit.id, ...scope, view: 'flat', sort: 'due', pageSize: SHOWN })
  const upcoming = useOperation('listUpcoming', { componentId: unit.id, ...scope })
  const history = useOperation('listServiceHistory', { componentId: unit.id, ...scope, pageSize: SHOWN })
  const onlyThis = exact || undefined
  const target = targetValue({ kind: 'component', id: unit.id })
  const installed = unit.status === 'installed'
  return (
    <>
      <Listing
        title="Outstanding tasks" fold="unit/tasks" query={work} what="tasks" total={work.data?.total} none="Nothing outstanding."
        all={link('work', { target, exact: onlyThis })}
        action={canWrite && installed && { short: 'Add', label: 'Add task', href: link('newTask', { for: target }) }}
      >
        {work.data?.items.map((item) => <WorkRow key={item.task.id} item={item} href={link('task', { id: item.task.id })} />)}
      </Listing>
      <Listing
        title="Upcoming maintenance" fold="unit/upcoming" query={upcoming} what="upcoming maintenance" total={upcoming.data?.length} none="Nothing coming up."
        all={link('upcoming', { show: 'all', component: unit.id, exact: onlyThis })}
        also={{ label: 'All schedules of this unit itself', href: link('schedules', { component: unit.id }) }}
        action={canWrite && installed && { short: 'Add', label: 'Add schedule', href: link('newSchedule', { target }) }}
      >
        {upcoming.data?.slice(0, SHOWN).map((item) => <ForecastRow key={item.forecast.definitionId} item={item} />)}
      </Listing>
      <Listing
        title="Service history" fold="unit/history" query={history} what="service history" total={history.data?.total} none="No service has been recorded."
        all={link('history', { component: unit.id, exact: onlyThis })}
        action={canWrite && { short: 'Record', label: 'Record past service', href: link('newService', { target }) }}
      >
        {history.data?.items.map(({ task, targetName }) => <ServiceRow key={task.id} task={task} targetName={targetName} />)}
      </Listing>
      <IncidentsPanel
        query={exact ? { componentId: unit.id } : { assemblyId: unit.id }} target={{ kind: 'component', id: unit.id }}
        none="Nothing went wrong with it, as far as is recorded." all={link('incidents', { component: unit.id, exact: onlyThis })}
        fold="unit/incidents"
      />
      {/* Also for a retired unit, whose papers can turn up later. */}
      <UnitDocuments key={unit.id} unit={unit} exact={exact} canEdit={canWrite} fold="unit/documents" />
      <Panel title="Costs" fold="unit/costs" problem={<QueryProblem query={history} what="costs" />}>
        <QueryState query={history} what="costs" rows={1}>
          {({ costs, missingCosts, total, sharedJobs }) => (
            <>
              {Object.keys(costs).length > 0 ? (
                <ul className={classes.totals}>
                  {Object.entries(costs).map(([currency, amount]) => <li key={currency}>{formatMoney(amount, currency)}</li>)}
                </ul>
              ) : (
                <Text c="dimmed">{sharedJobs.total > 0 ? 'No costs recorded for these services themselves.' : 'No costs recorded.'}</Text>
              )}
              {total > 0 && (
                <Text c="dimmed">
                  {total} {total === 1 ? 'service' : 'services'}
                  {missingCosts > 0 && `, ${missingCosts} with no cost recorded`}
                </Text>
              )}
              {sharedJobs.total > 0 && <SharedJobs jobs={sharedJobs} />}
            </>
          )}
        </QueryState>
      </Panel>
    </>
  )
}

/** Jobs for something else that work on this unit was part of. The same one is shown for every unit it covered (D121). */
function SharedJobs({ jobs }: { jobs: Result<'listServiceHistory'>['sharedJobs'] }) {
  const more = jobs.total - jobs.items.length
  return (
    <>
      <Text mt="sm">{sharedText(jobs)}. {jobs.total === 1 ? 'It' : 'They'} can also cover other work.</Text>
      <ul className={classes.shared} aria-label="Jobs not included">
        {jobs.items.map((job) => (
          <li key={job.taskId}>
            <a href={link('service', { id: job.taskId })}>{job.title}</a>
            <span>{job.targetName} · {job.serviceDate ? formatDate(job.serviceDate) : 'Date unknown'} · <span className="numbers">{formatMoney(job.cost, job.currency)}</span></span>
          </li>
        ))}
      </ul>
      {more > 0 && <Text c="dimmed">and {more} more</Text>}
    </>
  )
}

function Listing({ title, fold, query, what, total, none, all, also, action, children }: {
  title: string
  fold: string
  query: Parameters<typeof QueryState<unknown>>[0]['query']
  what: string
  total: number | undefined
  none: string
  all: string
  /** A related list, offered even when this one is empty. */
  also?: { label: string; href: string }
  action?: false | { short: string; label: string; href: string }
  children?: ReactNode[]
}) {
  return (
    <Panel
      title={title}
      count={total}
      href={total ? all : undefined}
      flush
      fold={fold}
      problem={<QueryProblem query={query} what={what} />}
      actions={action && <SectionAction label={action.label} href={action.href}>{action.short}</SectionAction>}
    >
      <QueryState query={query} what={what}>
        {() =>
          total === 0 ? (
            <p className={classes.none}>{none}</p>
          ) : (
            <>
              <ul className={rows.list} aria-label={title}>
                {children?.map((child, i) => <li key={i}>{child}</li>)}
              </ul>
              {total! > SHOWN && (
                <a className={classes.more} href={all}>
                  See all {total}
                </a>
              )}
            </>
          )
        }
      </QueryState>
      {also && (
        <a className={classes.more} href={also.href}>
          {also.label}
        </a>
      )}
    </Panel>
  )
}

function Actions({ unit, search, save }: { unit: Component; search: DetailSearch; save: ReturnType<typeof useSave> }) {
  const confirm = useConfirm()
  const offline = useOffline()
  const { id } = unit
  const item = (label: string, href: string) => (
    <Menu.Item key={label} component="a" href={href} mih={44}>
      {label}
    </Menu.Item>
  )
  async function remove() {
    const sure = await confirm({
      title: `Delete ${unit.displayName}?`,
      body: 'Delete a unit only if it was entered by mistake. To keep the record of equipment that was really aboard, retire it instead. Its schedules are deleted too.',
      action: 'Delete unit',
      danger: true
    })
    if (!sure) return
    if (await save.operation('removeRecord', { type: 'components', id, expectedRevision: unit.revision })) {
      toast.success(`${unit.displayName} was deleted.`)
      navigate(link('equipment'), { replace: true })
    }
  }
  return (
    <>
      <Button component="a" href={link('editComponent', { ...search, id })} variant="default">
        Edit
      </Button>
      <Menu position="bottom-end" width={240}>
        <Menu.Target>
          <Button variant="default" rightSection={<IconChevronDown size={16} aria-hidden />} loading={save.busy}>
            More
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          {unit.status === 'installed' && [
            item(unit.modelId ? 'Change model' : 'Choose a model', link('changeModel', { id })),
            item('Replace with a new unit', link('replace', { id })),
            item('Retire', link('retire', { id })),
            <Menu.Divider key="line" />
          ]}
          <Menu.Item color="red" mih={44} disabled={offline} onClick={() => void remove()}>
            Delete…
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </>
  )
}
