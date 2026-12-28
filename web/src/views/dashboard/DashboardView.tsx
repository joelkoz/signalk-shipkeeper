import { Button } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { type ReactNode, useState } from 'react'
import { useOperation } from '../../api/queries'
import type { Dashboard, TaskItem } from '../../api/types'
import { link, navigate } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { PageHeader, PageTop } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { QueryState } from '../../components/states'
import { WorkRow } from '../../components/WorkRow'
import { formatDate, formatMoment } from '../../lib/dates'
import { useSession } from '../../session/session'
import classes from './Dashboard.module.css'
import { GenerationNotice } from './GenerationNotice'
import { GettingStarted } from './GettingStarted'
import { IncidentRow } from '../incidents/IncidentRow'
import { LogIncident } from '../incidents/LogIncident'
import { useOpenTasks } from '../incidents/useOpenTasks'
import { ConflictRows, ForecastRow, MeterRow, RecentRow } from './rows'

const ROWS = 5

export default function DashboardView() {
  const dashboard = useOperation('getDashboard', { limit: ROWS })
  const vessel = useVessel()
  const { canWrite } = useSession()
  return (
    <>
      <PageTop>
        <PageHeader
          title="Dashboard"
          subtitle={dashboard.data && vessel && `${formatDate(dashboard.data.vesselDate)} · checked ${formatMoment(dashboard.data.evaluatedAt, vessel)}`}
          actions={
            canWrite && (
              <>
                <Button component="a" href={link('newTask')} leftSection={<IconPlus size={18} aria-hidden />}>
                  Add task
                </Button>
                <Button component="a" href={link('newService')} variant="default">
                  Record past service
                </Button>
              </>
            )
          }
        />
      </PageTop>
      <GenerationNotice ready={dashboard.data?.dueWithoutTask.total} />
      <QueryState query={dashboard} what="the dashboard" rows={8}>
        {(data) => (data.empty ? <GettingStarted /> : <Sections data={data} />)}
      </QueryState>
    </>
  )
}

function Sections({ data }: { data: Dashboard }) {
  const { conflicts, dueWithoutTask, uncertain, upcoming, recent, meters } = data
  const waiting = link('upcoming', { show: 'ready' })
  // What to do, what went wrong and was done, and what is still to come. In two columns the last is under the second.
  return (
    <div className={classes.columns}>
      <div className={classes.column}>
        <Work
          title="Critical issues" section={data.critical} href={link('work', { severity: 'critical' })} none="No critical issues." noTask="No task is marked critical."
          beyond={[
            { count: dueWithoutTask.critical, href: waiting, text: (n) => (n === 1 ? '1 critical schedule is due and has no task yet' : `${n} critical schedules are due and have no task yet`) },
            { count: data.unassessed, href: link('work', { severity: 'none' }), text: (n) => `${n} of ${data.outstanding} open ${data.outstanding === 1 ? 'task' : 'tasks'} ${n === 1 ? 'has' : 'have'} no severity yet` },
            { count: dueWithoutTask.unassessed, href: waiting, text: (n) => (n === 1 ? '1 due schedule has no severity yet' : `${n} due schedules have no severity yet`) }
          ]}
        />
        <Work
          title="Overdue" section={data.overdue} href={link('work', { status: 'overdue' })} none="Nothing is overdue." noTask="No task is overdue." hideStatus
          beyond={[{ count: dueWithoutTask.overdue, href: waiting, text: (n) => (n === 1 ? '1 overdue schedule has no task yet' : `${n} overdue schedules have no task yet`) }]}
        />
        <Work
          title="Due now" section={data.due} href={link('work', { status: 'due' })} none="Nothing is due now." noTask="No task is due now." hideStatus
          beyond={[{ count: dueWithoutTask.due, href: waiting, text: (n) => (n === 1 ? '1 schedule due now has no task yet' : `${n} schedules due now have no task yet`) }]}
        />
        {dueWithoutTask.total > 0 && (
          <Section
            title="Due, with no task yet" total={dueWithoutTask.total} href={waiting}
            // The heading says "due", and years can have passed since.
            about={dueWithoutTask.overdue > 0 && [`${dueWithoutTask.overdue} overdue`, dueWithoutTask.due > 0 && `${dueWithoutTask.due} due now`].filter(Boolean).join(' · ')}
          >
            {dueWithoutTask.items.map((i) => <ForecastRow key={i.forecast.definitionId} item={i} />)}
          </Section>
        )}
      </div>
      <div className={classes.column}>
        <Incidents section={data.incidents} />
        <Section title="Recent activity" href={link('history', { view: 'flat' })} none="No service has been recorded." total={recent.total}>
          {recent.items.map((i) => <RecentRow key={i.task.id} item={i} />)}
        </Section>
      </div>
      <div className={classes.column}>
        {conflicts.length > 0 && (
          <Section title="Needs your decision" total={conflicts.length}>
            <ConflictRows ids={conflicts} />
          </Section>
        )}
        <Section title="Upcoming maintenance" total={upcoming.total} href={link('upcoming', { show: 'future' })} none="Nothing is scheduled ahead.">
          {upcoming.items.map((i) => <ForecastRow key={i.forecast.definitionId} item={i} />)}
        </Section>
        {uncertain.total > 0 && (
          <Section title="Schedules missing information" total={uncertain.total} href={link('upcoming', { show: 'unclear' })}>
            {uncertain.items.map((i) => <ForecastRow key={i.forecast.definitionId} item={i} />)}
          </Section>
        )}
        <Section title="Meters" total={meters.length} none="No meters.">
          {meters.map((m) => <MeterRow key={m.id} meter={m} />)}
        </Section>
      </div>
    </div>
  )
}

/** What somebody still has in mind (D115). One line while there is nothing. */
function Incidents({ section }: { section: Dashboard['incidents'] }) {
  const { canWrite } = useSession()
  const openTasks = useOpenTasks()
  const [logging, setLogging] = useState(false)
  return (
    <Panel
      title="Incidents" count={section.total} href={link('incidents')} flush
      actions={canWrite && <Button variant="subtle" onClick={() => setLogging(true)} leftSection={<IconPlus size={18} aria-hidden />}>Log incident</Button>}
    >
      {section.total > 0 && (
        <ul className={rows.list}>{section.items.map((i) => <li key={i.id}><IncidentRow incident={i} href={link('incident', { id: i.id })} openTasks={openTasks(i)} /></li>)}</ul>
      )}
      {logging && <LogIncident onClose={() => setLogging(false)} onLogged={(id) => (setLogging(false), navigate(link('incident', { id })))} />}
    </Panel>
  )
}

/** A summary of one list. The total covers every match, not just the rows shown. */
function Section({ title, total, href, none, about, beyond, children }: {
  title: string
  total: number
  href?: string
  none?: string
  /** What the total leaves open, before the rows. */
  about?: ReactNode
  /** Links to what the total does not count, after the rows. */
  beyond?: ReactNode
  children: ReactNode[] | ReactNode
}) {
  const shown = Array.isArray(children) ? children : [children]
  return (
    <Panel title={title} count={total} href={href} flush>
      {about && <p className={classes.about}>{about}</p>}
      {total === 0 ? (
        <p className={classes.none}>{none}</p>
      ) : (
        <ul className={rows.list}>{shown.map((child, i) => <li key={i}>{child}</li>)}</ul>
      )}
      {beyond}
    </Panel>
  )
}

/**
 * Tasks of one kind. `beyond` is what belongs to the same question without being
 * such a task. While there is any, an empty list only says so of tasks (D121).
 */
function Work({ section, hideStatus, none, noTask, beyond, ...props }: {
  title: string
  section: { total: number; items: TaskItem[] }
  href: string
  none: string
  noTask: string
  beyond: { count: number; href: string; text(count: number): string }[]
  hideStatus?: boolean
}) {
  const more = beyond.filter(({ count }) => count > 0)
  return (
    <Section
      {...props} total={section.total} none={more.length ? noTask : none}
      beyond={more.map(({ count, href, text }) => <a key={text(count)} className={classes.beyond} href={href}>{text(count)}</a>)}
    >
      {section.items.map((item) => (
        <WorkRow key={item.task.id} item={item} href={link('task', { id: item.task.id })} hideStatus={hideStatus} />
      ))}
    </Section>
  )
}
