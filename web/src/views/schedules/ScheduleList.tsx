import { Lookups } from '../../components/Lookups'
import { Button, NativeSelect } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { useOperation, useRecords } from '../../api/queries'
import { type Search, link, navigate } from '../../app/router'
import { DueText } from '../../components/DueText'
import { LateInput } from '../../components/LateInput'
import { ActiveFilters, ListTotal, Tools } from '../../components/ListTools'
import { StatusLabel, Tag } from '../../components/labels'
import { targetValue, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { EmptyState, ErrorState, QueryState } from '../../components/states'
import { useMeters } from '../../components/useMeters'
import { termsText } from '../../lib/procedure'
import { REASON } from '../../lib/words'
import { useSession } from '../../session/session'

export function ScheduleList({ search, selected, beside }: { search: Search<'schedules'>; selected: string | null; beside: boolean }) {
  const { canWrite } = useSession()
  const schedules = useRecords('shipkeeperDefinitions')
  const targets = useTargets()
  const meters = useMeters()
  const ahead = useOperation('listUpcoming', {})
  const upcoming = ahead.data
  // Upcoming leaves out work that is already due, because the work list has it.
  const open = useOperation('listWork', { view: 'flat', pageSize: 500 })
  const work = open.data
  const forecasts = new Map(upcoming?.map((i) => [i.forecast.definitionId, i.forecast]))
  const tasks = new Map(work?.items.flatMap((i) => (i.task.definitionId ? [[i.task.definitionId, i] as const] : [])))
  const status = search.status ?? 'active'
  const to = (next: Search<'schedules'>) => (selected ? link('schedule', { ...next, id: selected }) : link('schedules', next))
  const named = (value: string) => targets?.find((t) => t.value === value)
  const words = (search.search ?? '').toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const component = search.component && named(`component:${search.component}`)

  const list = (
    <Panel flush>
      <Tools>
        <LateInput type="search" aria-label="Search schedules" value={search.search ?? ''} onCommit={(text) => navigate(to({ ...search, search: text || undefined }), { replace: true })} />
        <NativeSelect
          aria-label="Status"
          value={status}
          onChange={(event) => {
            const value = event.currentTarget.value
            navigate(to({ ...search, status: value === 'active' ? undefined : (value as 'suspended' | 'retired') }))
          }}
          data={[
            { value: 'active', label: 'Active' },
            { value: 'suspended', label: 'Suspended' },
            { value: 'retired', label: 'Retired' }
          ]}
        />
      </Tools>
      <ActiveFilters
        filters={search.component ? [{ key: 'component', text: `For: ${component ? component.name : '…'}`, remove: () => navigate(to({ ...search, component: undefined })) }] : []}
      />
      <QueryState query={schedules} what="schedules" rows={6}>
        {(all) => <Lookups names>{() => {
          const found = all
            .filter((s) => s.status === status && (!search.component || s.target.id === search.component))
            .map((s) => ({ s, target: named(targetValue(s.target))?.name ?? '' }))
            .filter(({ s, target }) => words.every((w) => `${s.procedure.title} ${target}`.toLocaleLowerCase().includes(w)))
            .sort((a, b) => a.s.procedure.title.localeCompare(b.s.procedure.title) || a.target.localeCompare(b.target) || (a.s.id < b.s.id ? -1 : 1))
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
              {[ahead, open].some((q) => q.error && !q.data) && (
                <ErrorState error={ahead.error ?? open.error} what="when these are due" retry={() => void Promise.all([ahead.refetch(), open.refetch()])} />
              )}
              <ul className={rows.list} aria-label="Schedules">
                {found.map(({ s, target }) => {
                  const forecast = forecasts.get(s.id)
                  const task = tasks.get(s.id)
                  const evaluation = forecast ?? task?.evaluation
                  const due = forecast?.due ?? task?.task.due ?? null
                  return (
                    <li key={s.id}>
                      <a className={rows.row} href={link('schedule', { ...search, id: s.id })} data-selected={s.id === selected || undefined} aria-current={s.id === selected ? 'true' : undefined}>
                        <span className={rows.title}>{s.procedure.title}</span>
                        <span className={rows.target}>
                          {target} · {termsText(s.procedure, s.meterId ? meters?.get(s.meterId)?.unit : null)}
                        </span>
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
                })}
              </ul>
            </>
          )
        }}</Lookups>}
      </QueryState>
    </Panel>
  )
  if (beside) return list
  return (
    <>
      <PageHeader
        title="Schedules"
        actions={
          canWrite && (
            <Button component="a" href={link('newSchedule', search.component ? { target: `component:${search.component}` } : {})} leftSection={<IconPlus size={18} aria-hidden />}>
              Add schedule
            </Button>
          )
        }
      />
      {list}
    </>
  )
}
