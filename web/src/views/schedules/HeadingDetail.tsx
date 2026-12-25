// What the headings of the schedule list open: a model, one of its
// recommendations, or what schedules of the owner's own are for (D85).
import { Anchor, Button, Text } from '@mantine/core'
import type { ReactNode } from 'react'
import { ApiError } from '../../api/errors'
import { useRecord, useRecords } from '../../api/queries'
import type { Model, Recommendation, Schedule } from '../../api/types'
import { type Search, link } from '../../app/router'
import { Lookups, LookupsProblem } from '../../components/Lookups'
import { Tag } from '../../components/labels'
import { type NamedTarget, modelText, parseTarget, targetHref, targetValue, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { ErrorState, QueryProblem, QueryState } from '../../components/states'
import type { MeterInfo } from '../../components/useMeters'
import { termsText } from '../../lib/procedure'
import { useSession } from '../../session/session'
import { DocumentLinks } from '../equipment/DocumentLinks'
import { RecommendationPage } from '../equipment/RecommendationPage'
import classes from './Schedules.module.css'
import { type ScheduleStates, ScheduleState, useScheduleStates, useSchedules } from './states'

type ListSearch = Search<'schedules'>
interface Props {
  id: string
  search: ListSearch
}
const up = (search: ListSearch) => ({ label: 'Schedules', href: link('schedules', search) })
const byTitle = (a: { procedure: { title: string } }, b: { procedure: { title: string } }) => a.procedure.title.localeCompare(b.procedure.title)

/** A model's recommendations, each with how its units stand. */
export function ModelSchedules({ id, search }: Props) {
  const model = useRecord('shipkeeperModels', id)
  return (
    <>
      <QueryState query={model} what="this model" header={<PageHeader title="Model" back={up(search)} />}>
        {(m) => <OfModel model={m} search={search} />}
      </QueryState>
    </>
  )
}

function OfModel({ model, search }: { model: Model; search: ListSearch }) {
  const { canWrite } = useSession()
  const recommendations = useRecords('shipkeeperTemplates', { modelId: model.id })
  const { query, inUse, retired } = useSchedules()
  const states = useScheduleStates()
  return (
    <>
      <PageHeader
        title={modelText(model)}
        subtitle="Model"
        back={up(search)}
        actions={<Button variant="default" component="a" href={link('model', { id: model.id })}>Open the model</Button>}
      />
      <div className={classes.sections}>
        <Unknown states={states} />
        <Panel
          title="Recommended maintenance"
          count={recommendations.data?.length}
          flush
          fold="schedules-model/recommendations"
          problem={<><QueryProblem query={recommendations} what="recommendations" /><QueryProblem query={query} what="schedules" /></>}
          actions={canWrite && <Button variant="subtle" px="xs" component="a" href={link('newRecommendation', { model: model.id })} aria-label="Add recommendation">Add</Button>}
        >
          <QueryState query={recommendations} what="recommendations">
            {(list) => (
              <QueryState query={query} what="schedules">
                {() =>
                  list.length ? (
                    <ul className={rows.list} aria-label="Recommended maintenance">
                      {[...list].sort(byTitle).map((t) => {
                        const units = inUse!.filter((s) => s.templateId === t.id)
                        const ended = retired!.filter((s) => s.templateId === t.id).length
                        return (
                          <li key={t.id}>
                            <a className={rows.row} href={link('scheduleRule', { ...search, id: t.id })}>
                              <span className={rows.title}>{t.procedure.title}</span>
                              <span className={rows.target}>{termsText(t.procedure)}</span>
                              <span className={rows.target}>{states.pressing(units, units.length, 'unit')}{ended > 0 && ` · ${ended} retired`}</span>
                            </a>
                          </li>
                        )
                      })}
                    </ul>
                  ) : (
                    <p className={classes.none}>None yet. Each one you add gives every installed unit of this model its own schedule.</p>
                  )
                }
              </QueryState>
            )}
          </QueryState>
        </Panel>
      </div>
    </>
  )
}

/** One recommendation: what it asks for, and every unit it gives a schedule. */
export function RuleDetail({ id, search }: Props) {
  const template = useRecord('shipkeeperTemplates', id)
  return (
    <>
      <QueryState query={template} what="this recommendation" header={<PageHeader title="Recommended maintenance" back={up(search)} />}>
        {(t) => <Rule template={t} search={search} />}
      </QueryState>
    </>
  )
}

function Rule({ template, search }: { template: Recommendation; search: ListSearch }) {
  const { canWrite } = useSession()
  const { procedure } = template
  const { data: model } = useRecord('shipkeeperModels', template.modelId)
  const { query, inUse, retired } = useSchedules()
  const targets = useTargets()
  const states = useScheduleStates()
  const units = (list: Schedule[] | undefined) =>
    (list ?? [])
      .filter((s) => s.templateId === template.id)
      .map((s) => ({ s, name: targets?.find((t) => t.value === targetValue(s.target))?.name ?? '…' }))
      .sort((a, b) => a.name.localeCompare(b.name) || (a.s.id < b.s.id ? -1 : 1))
  const [current, ended] = [units(inUse), units(retired)]
  const list = (label: string, found: typeof current) => (
    <ul className={rows.list} aria-label={label}>
      {found.map(({ s, name }) => <Row key={s.id} schedule={s} states={states} search={search} title={name} />)}
    </ul>
  )
  return (
    <>
      <PageHeader
        title={procedure.title}
        subtitle={<>Recommended for every <Anchor inherit href={link('scheduleModel', { ...search, id: template.modelId })}>{model ? modelText(model) : '…'}</Anchor></>}
        back={up(search)}
        actions={canWrite && <Button variant="default" component="a" href={link('editRule', { ...search, id: template.id })}>Edit</Button>}
      />
      <div className={classes.sections}>
        <Unknown states={states} />
        <Panel title="What and how often">
          <Text>{termsText(procedure)}</Text>
          {procedure.description && <Text className={classes.prose} mt="xs">{procedure.description}</Text>}
        </Panel>
        <Panel
          title="Units" count={inUse && current.length} flush
          fold="schedules-rule/units" problem={<><QueryProblem query={query} what="the units this is for" /><LookupsProblem /></>}
        >
          <QueryState query={query} what="the units this is for">
            {() => <Lookups names>{() => (current.length ? list('Units', current) : <p className={classes.none}>No unit has a schedule for this.</p>)}</Lookups>}
          </QueryState>
        </Panel>
        {ended.length > 0 && (
          <Panel title="Retired" count={ended.length} flush fold="schedules-rule/retired" problem={<LookupsProblem />}>
            <Lookups names>{() => list('Retired', ended)}</Lookups>
          </Panel>
        )}
        <DocumentLinks title="Where this comes from" fold="schedules-rule/sources" ownerKind="template" ownerId={template.id} none="No source linked." sections />
      </div>
    </>
  )
}

/** The form for a recommendation, beside the list it was opened from. */
export function EditRule({ id, search }: Props) {
  const template = useRecord('shipkeeperTemplates', id)
  const [home, gone] = [link('scheduleRule', { ...search, id }), link('schedules', search)]
  return (
    <>
      <QueryState query={template} what="this recommendation" header={<PageHeader title="Recommended maintenance" back={up(search)} />}>
        {(t) => <RecommendationPage model={t.modelId} id={id} from={{ label: 'Recommendation', home, gone }} />}
      </QueryState>
    </>
  )
}

/** Every schedule of one unit, system or location, or of the vessel. */
export function TargetSchedules({ id, search }: Props) {
  const target = useTargets()?.find((t) => t.value === id)
  const href = target && targetHref(parseTarget(target.value)!)
  return (
    <>
      <PageHeader
        title={target?.name ?? 'Schedules'}
        subtitle={target && KIND[target.kind]}
        back={up(search)}
        actions={href && <Button variant="default" component="a" href={href}>Open the {target.kind === 'component' ? 'equipment' : target.kind}</Button>}
      />
      <Lookups names>
        {(meters) => (target ? <OfTarget target={target} meters={meters} search={search} /> : <ErrorState error={new ApiError(404, { code: 'notFound', message: 'This no longer exists.' })} />)}
      </Lookups>
    </>
  )
}

const KIND = { vessel: 'The boat as a whole', component: 'Equipment', system: 'System', location: 'Location' }

function OfTarget({ target, meters, search }: { target: NamedTarget; meters: Map<string, MeterInfo>; search: ListSearch }) {
  const { canWrite } = useSession()
  const { query, inUse, retired } = useSchedules()
  const { data: templates } = useRecords('shipkeeperTemplates')
  const states = useScheduleStates()
  const its = (list: Schedule[] | undefined) => (list ?? []).filter((s) => targetValue(s.target) === target.value).sort(byTitle)
  const [current, ended] = [its(inUse), its(retired)]
  const from = ({ templateId }: Schedule) => templateId && templates && (templates.some((t) => t.id === templateId) ? ' · Recommended for its model' : ' · Its recommendation was removed')
  const list = (label: string, found: Schedule[]) => (
    <ul className={rows.list} aria-label={label}>
      {found.map((s) => (
        <Row key={s.id} schedule={s} states={states} search={search} title={s.procedure.title}>
          <span className={rows.target}>
            {termsText(s.procedure, s.meterId ? meters.get(s.meterId)?.unit : null)}
            {from(s)}
          </span>
        </Row>
      ))}
    </ul>
  )
  return (
      <div className={classes.sections}>
        <Unknown states={states} />
        <Panel
          title="Schedules" count={inUse && current.length} flush
          fold="schedules-target/in-use" problem={<QueryProblem query={query} what="its schedules" />}
          actions={canWrite && !target.retired && <Button variant="subtle" px="xs" component="a" href={link('newSchedule', { ...search, target: target.value })} aria-label="Add schedule">Add</Button>}
        >
          <QueryState query={query} what="its schedules">
            {() => (current.length ? list('Its schedules', current) : <p className={classes.none}>No schedules in use.</p>)}
          </QueryState>
        </Panel>
        {ended.length > 0 && <Panel title="Retired" count={ended.length} flush fold="schedules-target/retired">{list('Retired', ended)}</Panel>}
      </div>
  )
}

/** One schedule in the details of a heading. */
function Row({ schedule: s, states, search, title, children }: { schedule: Schedule; states: ScheduleStates; search: ListSearch; title: string; children?: ReactNode }) {
  return (
    <li>
      <a className={rows.row} href={link('schedule', { ...search, id: s.id })}>
        <span className={rows.title}>{title} {s.status === 'suspended' && <Tag>Suspended</Tag>}</span>
        {children}
        <ScheduleState schedule={s} states={states} />
      </a>
    </li>
  )
}

/** Says so when what is due could not be loaded, so that no count is taken for a good one. */
function Unknown({ states }: { states: ScheduleStates }) {
  const failed = states.queries.filter((q) => q.error && !q.data)
  if (!failed.length) return null
  return <ErrorState error={failed[0]!.error} what="when these are due" retry={() => void Promise.all(failed.map((q) => q.refetch()))} />
}
