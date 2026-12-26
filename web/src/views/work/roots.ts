// The two roots of the hierarchy in Tasks, over all the jobs (D123). The provider
// puts the jobs in this order and counts them, because the list is read in blocks.
import type { Result, Task } from '../../api/types'
import { BLOCK, counted } from '../../lib/blocks'
import { type Node, foldsOf } from '../../lib/hierarchy'
import { useStore } from '../../lib/store'
import type { Narrowing } from './criteria'

export type Origin = 'scheduled' | 'oneOff'
export const ORIGINS: readonly Origin[] = ['scheduled', 'oneOff']
type Page = Result<'listOutstandingTasks'>
type Counts = NonNullable<Page['origins']>
type Entry = { task: Pick<Task, 'id' | 'parentTaskId' | 'definitionId'> }

/** What is open and closed among the tasks: jobs by their ID, and roots by their name. */
export const folds = foldsOf('tasks')
/** Each set of filters keeps its own. */
export const foldKey = (narrowing: Narrowing) => JSON.stringify(narrowing)

/** The nodes under each root. The top of a job decides, and its steps come right after it. */
export function byOrigin<T extends Entry>(nodes: Node<T>[]): Record<Origin, Node<T>[]> {
  const found: Record<Origin, Node<T>[]> = { scheduled: [], oneOff: [] }
  let origin: Origin = 'scheduled'
  for (const node of nodes) {
    if (node.depth === 0) origin = node.item.task.definitionId === null ? 'oneOff' : 'scheduled'
    found[origin].push(node)
  }
  return found
}

/** Whether a root has its place in the list yet. The second one comes once all above it has been read, or is closed. */
export const placed = (origin: Origin, counts: Counts, loaded: number, closed: ReadonlySet<Origin>) =>
  origin === 'scheduled' || closed.has('scheduled') || loaded >= counts.scheduled

/**
 * How far to read to have more to show: undefined for the next block, and null if all
 * that is left is in a closed root. What is hidden is read only to get past it.
 */
export function readTo(counts: Counts, loaded: number, closed: ReadonlySet<Origin>): number | null | undefined {
  const last = closed.has('oneOff') || counts.oneOff === 0
  if (loaded >= counts.scheduled) return last ? null : undefined
  if (!closed.has('scheduled')) return undefined
  return last ? null : counts.scheduled + BLOCK
}

/** The roots of what was read and is narrowed by this, or null where there are none, as in Flat. */
export function useRoots(page: Page | undefined, narrowing: Narrowing, flat: boolean) {
  const chosen = useStore(folds).get(foldKey(narrowing))
  if (!page?.origins || flat) return null
  const counts = page.origins
  const loaded = counted(page.items)
  const closed = new Set(ORIGINS.filter((o) => counts[o] > 0 && chosen?.get(o) === false))
  return { counts, closed, placed: ORIGINS.filter((o) => placed(o, counts, loaded, closed)), next: readTo(counts, loaded, closed) }
}
export type Roots = NonNullable<ReturnType<typeof useRoots>>
