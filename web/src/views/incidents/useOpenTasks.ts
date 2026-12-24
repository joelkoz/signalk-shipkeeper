import { useRecords } from '../../api/queries'
import type { Incident } from '../../api/types'

/** How many tasks of an incident are still to be done. Undefined until that is known. */
export function useOpenTasks(): (incident: Pick<Incident, 'taskIds'>) => number | undefined {
  const { data: tasks } = useRecords('shipkeeperTasks')
  const open = tasks && new Set(tasks.filter((t) => t.state === 'pending' || t.state === 'returned').map((t) => t.id))
  return ({ taskIds }) => open && taskIds.filter((id) => open.has(id)).length
}
