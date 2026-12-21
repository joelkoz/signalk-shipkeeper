import { Lookups } from '../../components/Lookups'
import { Button, Menu, NativeSelect, VisuallyHidden } from '@mantine/core'
import { IconChevronDown, IconChevronRight, IconPlus } from '@tabler/icons-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useStore } from '../../lib/store'
import { openGroups, setGroupsOpen } from './folds'
import { useOperation, useRecords } from '../../api/queries'
import { type Search, here, link, navigate } from '../../app/router'
import { DueText } from '../../components/DueText'
import { LateInput } from '../../components/LateInput'
import { useFirstOpen } from '../../components/ListDetail'
import { ActiveFilters, ListTotal, Tools } from '../../components/ListTools'
import { StatusLabel, Tag } from '../../components/labels'
import { modelText, targetValue, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { EmptyState, ErrorState, QueryState } from '../../components/states'
import { useMeters } from '../../components/useMeters'
import { termsText } from '../../lib/procedure'
import { REASON } from '../../lib/words'
import type { Model, Recommendation, Schedule } from '../../api/types'
import { useSession } from '../../session/session'
import classes from './Schedules.module.css'

interface Found {
  s: Schedule
  /** What it is for. */
  target: string
}
interface Rule {
  template: Recommendation
  rows: Found[]
}
interface ModelGroup {
  model: Model
  rules: Rule[]
}

const byName = (a: string, b: string) => a.localeCompare(b)

/**
 * A model's recommendation once, with each unit's schedule beneath it, and the
 * owner's own schedules by what they are for (D85).
 */
export function ScheduleList({ search, selected }: { search: Search<'schedules'>; selected: string | null }) {
  const { canWrite } = useSession()
  const schedules = useRecords('shipkeeperDefinitions')
  const templates = useRecords('shipkeeperTemplates')
  const models = useRecords('shipkeeperModels')
  const targets = useTargets()
  const meters = useMeters()
  const ahead = useOperation('listUpcoming', {})
  const upcoming = ahead.data
  // Upcoming leaves out work that is already due, because the work list has it.
  const open = useOperation('listOutstandingTasks', { view: 'flat', pageSize: 500 })
  const work = open.data
  const forecasts = new Map(upcoming?.map((i) => [i.forecast.definitionId, i.forecast]))
  const tasks = new Map(work?.items.flatMap((i) => (i.task.definitionId ? [[i.task.definitionId, i] as const] : [])))
  const status = search.status ?? 'active'
  const to = (next: Search<'schedules'>) => here(next)
  const named = (value: string) => targets?.find((t) => t.value === value)
  const words = (search.search ?? '').toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const component = search.component && named(`component:${search.component}`)
  const templateById = new Map(templates.data?.map((t) => [t.id, t]))
  const modelById = new Map(models.data?.map((m) => [m.id, m]))

  const found: Found[] = (schedules.data ?? [])
    .filter((s) => s.status === status && (!search.component || s.target.id === search.component))
    .map((s) => ({ s, target: named(targetValue(s.target))?.name ?? '' }))
    .filter(({ s, target }) => {
      const template = s.templateId ? templateById.get(s.templateId) : undefined
      const model = template && modelById.get(template.modelId)
      const text = `${s.procedure.title} ${target} ${model ? modelText(model) : ''}`.toLocaleLowerCase()
      return words.every((w) => text.includes(w))
    })

  // From models: one group per model, one rule per recommendation, the units beneath.
  const fromModels: ModelGroup[] = []
  const rules = new Map<string, Rule>()
  for (const f of found) {
    const template = f.s.templateId ? templateById.get(f.s.templateId) : undefined
    if (!template) continue
    let rule = rules.get(template.id)
    if (!rule) {
      rule = { template, rows: [] }
      rules.set(template.id, rule)
      const model = modelById.get(template.modelId)
      if (!model) continue
      let group = fromModels.find((g) => g.model.id === model.id)
      if (!group) fromModels.push((group = { model, rules: [] }))
      group.rules.push(rule)
    }
    rule.rows.push(f)
  }
  fromModels.sort((a, b) => byName(modelText(a.model), modelText(b.model)))
  for (const g of fromModels) {
    g.rules.sort((a, b) => byName(a.template.procedure.title, b.template.procedure.title))
    for (const r of g.rules) r.rows.sort((a, b) => byName(a.target, b.target) || (a.s.id < b.s.id ? -1 : 1))
  }
  // Your own: by what each is for. Two things with one name stay apart.
  const own = new Map<string, Found[]>()
  for (const f of found) if (!f.s.templateId) own.set(targetValue(f.s.target), [...(own.get(targetValue(f.s.target)) ?? []), f])
  const ownGroups = [...own].sort(([a, x], [b, y]) => byName(x[0]!.target, y[0]!.target) || byName(a, b))
  for (const [, rows] of ownGroups) rows.sort((a, b) => byName(a.s.procedure.title, b.s.procedure.title) || (a.s.id < b.s.id ? -1 : 1))

  const ordered = [...fromModels.flatMap((g) => g.rules.flatMap((r) => r.rows)), ...ownGroups.flatMap(([, rows]) => rows)]

  // Groups fold, so that a long list stays short. A search or a filter opens what it found.
  const kept = useStore(openGroups)
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  const narrowed = words.length > 0 || Boolean(search.component)
  const isOpen = (key: string) => (narrowed ? !folded.has(key) : kept.has(key))
  const fold = (key: string, open: boolean) => {
    if (!narrowed) return setGroupsOpen([key], open)
    const next = new Set(folded)
    open ? next.delete(key) : next.add(key)
    setFolded(next)
  }
  // The open schedule is always in sight: arriving at it opens what it is in.
  const holder = selected === null ? null : found.find(({ s }) => s.id === selected)
  const above = holder ? (holder.s.templateId ? [`model:${templateById.get(holder.s.templateId)?.modelId}`, `rule:${holder.s.templateId}`] : [`own:${targetValue(holder.s.target)}`]) : []
  useEffect(() => {
    if (above.length && !narrowed) setGroupsOpen(above, true)
  }, [above.join(' '), narrowed])
  useEffect(() => setFolded(new Set()), [search.search, search.component])
  const loaded = schedules.data && templates.data && models.data && targets
  useFirstOpen(loaded && ordered.map(({ s }) => s.id), (id) => link('schedule', { ...search, id }))

  const statusOf = ({ s }: Found) => (forecasts.get(s.id) ?? tasks.get(s.id)?.evaluation)?.status
  /** How many it holds, and how many of them are overdue or due, for a folded group. */
  const pressing = (within: Found[], noun: string, n: number) => {
    const overdue = within.filter((f) => statusOf(f) === 'overdue').length
    const due = within.filter((f) => statusOf(f) === 'due').length
    return [`${n} ${noun}`, overdue && `${overdue} overdue`, due && `${due} due`].filter(Boolean).join(' · ')
  }

  const row = ({ s, target }: Found, inherited: boolean) => {
    const forecast = forecasts.get(s.id)
    const task = tasks.get(s.id)
    const evaluation = forecast ?? task?.evaluation
    const due = forecast?.due ?? task?.task.due ?? null
    return (
      <li key={s.id}>
        <a className={rows.row} href={link('schedule', { ...search, id: s.id })} data-selected={s.id === selected || undefined} aria-current={s.id === selected ? 'true' : undefined}>
          {inherited ? (
            <span className={rows.title}>
              <VisuallyHidden>{s.procedure.title}, </VisuallyHidden>
              {target}
            </span>
          ) : (
            <>
              <span className={rows.title}>{s.procedure.title}</span>
              <span className={rows.target}>{termsText(s.procedure, s.meterId ? meters?.get(s.meterId)?.unit : null)}</span>
            </>
          )}
          {evaluation && due && (due.date || due.usage != null || due.dueNowAt) && (
            <span className={rows.due}>
              <DueText due={due} evaluation={evaluation} />
            </span>
          )}
          <span className={rows.marks}>
            {evaluation && evaluation.status !== 'upcoming' && <StatusLabel status={evaluation.status === 'undated' ? 'uncertain' : evaluation.status} />}
            {task && <Tag>Task open</Tag>}
            {forecast?.reasons.map((r) => <span key={r}>{REASON[r]}</span>)}
          </span>
        </a>
      </li>
    )
  }

  const list = (
    <Panel flush>
      <Tools>
        <LateInput type="search" aria-label="Search schedules" value={search.search ?? ''} onCommit={(text) => navigate(to({ ...search, search: text || undefined }), { replace: true })} />
        <NativeSelect
          aria-label="Status"
          value={status}
          onChange={(event) => {
            const value = event.currentTarget.value
            navigate(to({ ...search, status: value === 'active' ? undefined : (value as 'suspended' | 'retired') }), { replace: true })
          }}
          data={[
            { value: 'active', label: 'Active' },
            { value: 'suspended', label: 'Suspended' },
            { value: 'retired', label: 'Retired' }
          ]}
        />
      </Tools>
      <ActiveFilters
        filters={search.component ? [{ key: 'component', text: `For: ${component ? component.name : '…'}`, remove: () => navigate(to({ ...search, component: undefined }), { replace: true }) }] : []}
      />
      <QueryState query={schedules} what="schedules" rows={6}>
        {(all) => <Lookups names>{() => {
          if (!found.length) {
            return (
              <EmptyState title={all.length ? 'No schedules match' : 'No schedules yet'}>
                {all.length ? undefined : 'Add your own, or add recommended maintenance to a model to give every unit of it a schedule.'}
              </EmptyState>
            )
          }
          return (
            <>
              <ListTotal>
                {found.length} {found.length === 1 ? 'schedule' : 'schedules'}
              </ListTotal>
              {[ahead, open, templates, models].some((q) => q.error && !q.data) && (
                <ErrorState
                  error={ahead.error ?? open.error ?? templates.error ?? models.error}
                  what="how these schedules are grouped and when they are due"
                  retry={() => void Promise.all([ahead.refetch(), open.refetch(), templates.refetch(), models.refetch()])}
                />
              )}
              <ul className={classes.groups} aria-label="Schedules">
                {fromModels.length > 0 && <li className={classes.part}>From models</li>}
                {fromModels.map(({ model, rules }) => {
                  const key = `model:${model.id}`
                  const within = rules.flatMap((r) => r.rows)
                  return (
                    <li key={model.id} className={classes.group}>
                      <Fold open={isOpen(key)} onToggle={(open) => fold(key, open)} className={classes.groupHead} summary={pressing(within, rules.length === 1 ? 'recommendation' : 'recommendations', rules.length)}>
                        {modelText(model)}
                      </Fold>
                      {isOpen(key) &&
                        rules.map(({ template, rows: units }) => {
                          const ruleKey = `rule:${template.id}`
                          return (
                            <section key={template.id} className={classes.rule} aria-label={template.procedure.title}>
                              <Fold open={isOpen(ruleKey)} onToggle={(open) => fold(ruleKey, open)} className={classes.ruleHead} summary={pressing(units, units.length === 1 ? 'unit' : 'units', units.length)}>
                                <span className={rows.title}>{template.procedure.title}</span>
                                <span className={rows.target}>{termsText(template.procedure, null)}</span>
                              </Fold>
                              {isOpen(ruleKey) && <ul className={`${rows.list} ${classes.units}`}>{units.map((f) => row(f, true))}</ul>}
                            </section>
                          )
                        })}
                    </li>
                  )
                })}
                {ownGroups.length > 0 && <li className={classes.part}>Your own</li>}
                {ownGroups.map(([target, found]) => {
                  const key = `own:${target}`
                  return (
                    <li key={target} className={classes.group}>
                      <Fold open={isOpen(key)} onToggle={(open) => fold(key, open)} className={classes.groupHead} summary={pressing(found, found.length === 1 ? 'schedule' : 'schedules', found.length)}>
                        {found[0]!.target}
                      </Fold>
                      {isOpen(key) && <ul className={rows.list}>{found.map((f) => row(f, false))}</ul>}
                    </li>
                  )
                })}
              </ul>
            </>
          )
        }}</Lookups>}
      </QueryState>
    </Panel>
  )
  return (
    <>
      <PageHeader title="Schedules" actions={canWrite && <Add models={models.data} target={search.component && `component:${search.component}`} search={search} />} />
      {list}
    </>
  )
}

/** For every unit of a model, which adds a recommendation to it, or for one thing (D85). */
function Add({ models, target, search }: { models: Model[] | undefined; target: string | undefined; search: Search<'schedules'> }) {
  const sorted = [...(models ?? [])].sort((a, b) => byName(modelText(a), modelText(b)))
  return (
    <Menu position="bottom-end" width={280}>
      <Menu.Target>
        <Button leftSection={<IconPlus size={18} aria-hidden />} rightSection={<IconChevronDown size={16} aria-hidden />}>
          Add
        </Button>
      </Menu.Target>
      <Menu.Dropdown mah={420} style={{ overflowY: 'auto' }}>
        <Menu.Item mih={44} component="a" href={link('newSchedule', { ...search, target })}>
          For one thing
        </Menu.Item>
        <Menu.Divider />
        <Menu.Label>For every unit of a model</Menu.Label>
        {sorted.map((m) => (
          <Menu.Item key={m.id} mih={44} component="a" href={link('newRecommendation', { model: m.id })}>
            {modelText(m)}
          </Menu.Item>
        ))}
        {models && !sorted.length && (
          <Menu.Item mih={44} component="a" href={link('newModel', {})}>
            Add a model first
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  )
}

/** A group's heading, which opens and closes what is beneath it. */
function Fold({ open, onToggle, className, summary, children }: { open: boolean; onToggle(open: boolean): void; className?: string; summary: string; children: ReactNode }) {
  return (
    <button type="button" className={`${classes.fold} ${className ?? ''}`} aria-expanded={open} onClick={() => onToggle(!open)}>
      {open ? <IconChevronDown size={18} aria-hidden /> : <IconChevronRight size={18} aria-hidden />}
      <span className={classes.foldText}>
        <span className={classes.foldName}>{children}</span>
        <span className={classes.foldSummary}>{summary}</span>
      </span>
    </button>
  )
}
