import { useMemo } from 'react'
import { useGrowing } from '../api/growing'
import type { TaskItem } from '../api/types'
import { GrowingList } from '../components/GrowingList'
import { EmptyState, LoadingState, QueryState } from '../components/states'
import type { PreferencesState } from '../views/work/preferences'
import classes from './panel.module.css'
import { TaskRow } from './rows'

const idOf = (item: TaskItem) => item.task.id

/** Outstanding work, one row for each job. Its steps are on its page (D126). */
export function Tasks({ search, preferences, onOpen, onComplete }: { search: string; preferences: PreferencesState; onOpen(id: string): void; onComplete(id: string): void }) {
  const args = { sort: preferences.value.sort, view: 'hierarchy' as const, ...(search ? { search } : {}) }
  const listed = JSON.stringify(args)
  const growing = useGrowing('listOutstandingTasks', args, idOf, () => undefined, { enabled: preferences.ready, keepPrevious: true })
  const { items } = growing.query.data ?? {}
  // The steps come right after their job, and only as far as they match.
  const jobs = useMemo(() => {
    const found: { item: TaskItem; steps: TaskItem[] }[] = []
    const within = new Map<string, TaskItem[]>()
    for (const item of items ?? []) {
      const steps = within.get(item.task.parentTaskId ?? '')
      steps?.push(item)
      if (!steps) found.push({ item, steps: [] })
      within.set(item.task.id, steps ?? found.at(-1)!.steps)
    }
    return found
  }, [items])
  if (!preferences.ready) return <LoadingState label="Loading tasks" rows={6} />
  return (
    <QueryState query={growing.query} what="tasks" rows={6}>
      {() =>
        jobs.length === 0 ? (
          <EmptyState title={search ? 'No tasks match' : 'No outstanding tasks'} />
        ) : (
          <GrowingList list={growing} listed={listed} what="tasks">
            <ul className={classes.list} aria-label="Tasks">
              {jobs.map(({ item, steps }) => <TaskRow key={item.task.id} item={item} steps={steps} onOpen={onOpen} onComplete={onComplete} />)}
            </ul>
          </GrowingList>
        )
      }
    </QueryState>
  )
}
