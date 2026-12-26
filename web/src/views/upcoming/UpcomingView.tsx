import { Lookups } from '../../components/Lookups'
import { Alert, Anchor, Button, SegmentedControl, Text } from '@mantine/core'
import { useOperation } from '../../api/queries'
import type { UpcomingItem } from '../../api/types'
import { link, navigate, useRoute } from '../../app/router'
import { ActiveFilters } from '../../components/ListTools'
import { useTargets } from '../../components/names'
import { PageHeader, PageTop } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveNotice } from '../../components/SaveNotice'
import { EmptyState, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useMeters } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { ForecastRow } from '../dashboard/rows'
import classes from './Upcoming.module.css'

type Show = 'future' | 'ready' | 'unclear'
/** The same split as the dashboard's summaries. */
const groupOf = ({ forecast: { status } }: UpcomingItem): Show => (status === 'upcoming' ? 'future' : status === 'due' || status === 'overdue' ? 'ready' : 'unclear')

export default function UpcomingView() {
  const { search } = useRoute('upcoming')
  const { component, exact } = search
  const show = search.show ?? 'future'
  const upcoming = useOperation('listUpcoming', { componentId: component, includeSubcomponents: component ? !exact : undefined })
  const targets = useTargets()
  const count = (group: Show) => (upcoming.data ? ` (${upcoming.data.filter((i) => groupOf(i) === group).length})` : '')
  const unit = component && targets?.find((t) => t.value === `component:${component}`)
  return (
    <>
      <PageTop>
        <PageHeader title="Upcoming" subtitle="The next time each schedule comes round." />
        <div className={classes.controls}>
          <SegmentedControl
            className={classes.show}
            aria-label="Show"
            value={show}
            onChange={(value) => {
              navigate(link('upcoming', { ...search, show: value as Show }), { replace: true })
              window.scrollTo(0, 0)
            }}
            data={[
              { value: 'future', label: `Coming up${count('future')}` },
              { value: 'ready', label: `Due${count('ready')}` },
              { value: 'unclear', label: `Unclear${count('unclear')}` }
            ]}
          />
          <ActiveFilters
            filters={component ? [{ key: 'component', text: `For: ${unit ? unit.name : '…'}${exact ? '' : ' and its subcomponents'}`, remove: () => navigate(link('upcoming', { show: search.show })) }] : []}
          />
        </div>
      </PageTop>
      <div className={classes.sections}>
        <QueryState query={upcoming} what="upcoming maintenance" rows={6}>
          {(all) => (
            <Lookups>
              {() => {
                const group = (which: Show) => all.filter((i) => groupOf(i) === which)
                if (show === 'future') return <Future items={group('future')} />
                if (show === 'ready') return <Ready items={group('ready')} />
                if (show === 'unclear') return <Unclear items={group('unclear')} />
                if (!all.length) return <Future items={[]} />
                return (
                  <>
                    {group('ready').length > 0 && <Ready items={group('ready')} />}
                    {group('future').length > 0 && <Future items={group('future')} />}
                    {group('unclear').length > 0 && <Unclear items={group('unclear')} />}
                  </>
                )
              }}
            </Lookups>
          )}
        </QueryState>
      </div>
    </>
  )
}

const List = ({ items, label }: { items: UpcomingItem[]; label: string }) => (
  <ul className={rows.list} aria-label={label}>
    {items.map((i) => (
      <li key={i.forecast.definitionId}>
        <ForecastRow item={i} />
      </li>
    ))}
  </ul>
)

/** Dates and each meter are listed apart, because days and hours cannot be put in one order. */
function Future({ items }: { items: UpcomingItem[] }) {
  const meters = useMeters()
  if (!items.length) {
    return (
      <Panel flush>
        <EmptyState title="Nothing is coming up">Schedules appear here once they have a starting point.</EmptyState>
      </Panel>
    )
  }
  const dated = items.filter((i) => i.forecast.due.date !== null).sort((a, b) => a.forecast.due.date!.localeCompare(b.forecast.due.date!))
  const usage = new Map<string, UpcomingItem[]>()
  for (const i of items) {
    if (i.forecast.due.date !== null || i.forecast.due.meterId === null) continue
    usage.set(i.forecast.due.meterId, [...(usage.get(i.forecast.due.meterId) ?? []), i])
  }
  const name = (id: string) => meters?.get(id)?.meter.displayName ?? '…'
  return (
    <>
      {dated.length > 0 && (
        <Panel title="By date" count={dated.length} flush>
          <List items={dated} label="By date" />
        </Panel>
      )}
      {[...usage].sort(([a], [b]) => name(a).localeCompare(name(b))).map(([id, list]) => (
        <Panel key={id} title={`By ${name(id)}`} count={list.length} flush>
          <List items={list.sort((a, b) => (a.forecast.due.usage ?? 0) - (b.forecast.due.usage ?? 0))} label={`By ${name(id)}`} />
        </Panel>
      ))}
    </>
  )
}

/** Due by its terms, with no task. Says why, and offers to create it. */
function Ready({ items }: { items: UpcomingItem[] }) {
  const { data: generation } = useOperation('getGenerationStatus', {})
  const { canWrite } = useSession()
  const offline = useOffline()
  const save = useSave()
  if (!items.length) {
    return (
      <Panel flush>
        <EmptyState title="Everything due has a task" action={<Button variant="default" component="a" href={link('work')}>Open the work list</Button>} />
      </Panel>
    )
  }
  async function create(item: UpcomingItem) {
    const done = await save.operation('createNextOccurrence', { definitionId: item.forecast.definitionId })
    if (done) toast.success(<>Task created. <Anchor href={link('task', { id: done.task.id! })}>Open it</Anchor></>)
  }
  return (
    <>
      {generation && (
        <Alert color="gray" title="Why there is no task">
          {generation.failure
            ? 'The last check for due tasks failed, so some are missing. '
            : generation.settings.enabled
              ? 'A task is created at the next check, unless something below needs your attention first. '
              : 'Automatic tasks are off, so nothing is created by itself. Turn them on or choose Run now in Settings, or create a task here. '}
          <Anchor inherit href={link('settings')}>Open Settings</Anchor>
        </Alert>
      )}
      <SaveNotice save={save} />
      <Panel title="Due, with no task yet" count={items.length} flush>
        <ul className={rows.list} aria-label="Due, with no task yet">
          {items.map((i) => (
            <li key={i.forecast.definitionId} className={classes.ready}>
              <ForecastRow item={i} />
              {i.forecast.reasons.includes('conflictUnresolved') ? (
                <Button variant="default" component="a" href={link('reviewConflict', { id: i.forecast.definitionId })}>Review</Button>
              ) : (
                canWrite && (
                  <Button variant="default" disabled={offline || save.busy} onClick={() => void create(i)} aria-label={`Create task: ${i.procedure.title}, ${i.targetName}`}>
                    Create task
                  </Button>
                )
              )}
            </li>
          ))}
        </ul>
      </Panel>
    </>
  )
}

function Unclear({ items }: { items: UpcomingItem[] }) {
  if (!items.length) {
    return (
      <Panel flush>
        <EmptyState title="Every schedule has what it needs" />
      </Panel>
    )
  }
  return (
    <>
      <Text>It is not clear when these are due. Open one to see what is missing. No task is created until then.</Text>
      <Panel title="Not clear when due" count={items.length} flush>
        <List items={items} label="Not clear when due" />
      </Panel>
    </>
  )
}
