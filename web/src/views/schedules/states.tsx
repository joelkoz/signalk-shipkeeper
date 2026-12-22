import { useOperation, useRecords } from '../../api/queries'
import type { DueEvaluation, Schedule } from '../../api/types'
import { DueText } from '../../components/DueText'
import { StatusLabel, Tag } from '../../components/labels'
import rows from '../../components/Row.module.css'
import { REASON } from '../../lib/words'

/** When every schedule is due, for lists of them. */
export function useScheduleStates() {
  const ahead = useOperation('listUpcoming', {})
  // Upcoming leaves out work that is already due, because the work list has it.
  const open = useOperation('listOutstandingTasks', { view: 'flat', pageSize: 500 })
  const forecasts = new Map(ahead.data?.map((i) => [i.forecast.definitionId, i.forecast]))
  const tasks = new Map(open.data?.items.flatMap((i) => (i.task.definitionId ? [[i.task.definitionId, i] as const] : [])))
  const of = (id: string) => {
    const forecast = forecasts.get(id)
    const task = tasks.get(id)
    const evaluation: DueEvaluation | undefined = forecast ?? task?.evaluation
    return { evaluation, due: forecast?.due ?? task?.task.due ?? null, task, reasons: forecast?.reasons ?? [] }
  }
  return {
    queries: [ahead, open],
    of,
    /** How many there are, and how many of the schedules are overdue or due. */
    pressing(schedules: Schedule[], n: number, one: string) {
      const many = (status: string) => schedules.filter((s) => of(s.id).evaluation?.status === status).length
      const [overdue, due] = [many('overdue'), many('due')]
      // Until that is known, nothing may look as if it were not due.
      const waiting = [ahead, open].some((q) => q.data === undefined && !q.error)
      return [`${n} ${one}${n === 1 ? '' : 's'}`, overdue && `${overdue} overdue`, due && `${due} due`, waiting && '…'].filter(Boolean).join(' · ')
    }
  }
}
export type ScheduleStates = ReturnType<typeof useScheduleStates>

/** When one schedule is due, and what is known about it, inside its row. */
export function ScheduleState({ schedule, states }: { schedule: Schedule; states: ScheduleStates }) {
  const { evaluation, due, task, reasons } = states.of(schedule.id)
  return (
    <>
      {evaluation && due && (due.date || due.usage != null || due.dueNowAt) && (
        <span className={rows.due}>
          <DueText due={due} evaluation={evaluation} />
        </span>
      )}
      <span className={rows.marks}>
        {evaluation && evaluation.status !== 'upcoming' && <StatusLabel status={evaluation.status === 'undated' ? 'uncertain' : evaluation.status} />}
        {task && <Tag>Task open</Tag>}
        {reasons.map((r) => <span key={r}>{REASON[r]}</span>)}
      </span>
    </>
  )
}

/** Every schedule, those in use apart from the retired ones. */
export function useSchedules() {
  const query = useRecords('shipkeeperDefinitions')
  return { query, inUse: query.data?.filter((s) => s.status !== 'retired'), retired: query.data?.filter((s) => s.status === 'retired') }
}
