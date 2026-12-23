// Jobs with their steps beneath them, in a list that is read from the provider in that order (D62, D97).
import { Store } from './store'

interface Entry {
  task: { id: string; parentTaskId: string | null }
}
export interface Node<T> {
  item: T
  depth: number
  /** Rows directly under it, of those read so far. */
  children: number
}
/** Adds depth to the provider's order, where every parent comes before its steps. */
export function toNodes<T extends Entry>(items: T[]): Node<T>[] {
  const nodes = new Map<string, Node<T>>()
  for (const item of items) {
    const parent = nodes.get(item.task.parentTaskId ?? '')
    if (parent) parent.children++
    nodes.set(item.task.id, { item, depth: parent ? parent.depth + 1 : 0, children: 0 })
  }
  return [...nodes.values()]
}
/** Hides everything beneath a closed job. Counts come from the provider and never change here. */
export function visible<T extends Entry>(nodes: Node<T>[], closed: ReadonlySet<string>): Node<T>[] {
  let hiddenBelow = Infinity
  return nodes.filter(({ item, depth }) => {
    if (depth > hiddenBelow) return false
    hiddenBelow = closed.has(item.task.id) ? depth : Infinity
    return true
  })
}
/** For each closed job in sight, how many of the rows it hides pass the test. */
export function hiddenIn<T extends Entry>(nodes: Node<T>[], closed: ReadonlySet<string>, test: (id: string) => boolean): Map<string, number> {
  const found = new Map<string, number>()
  let job: { id: string; depth: number } | null = null
  for (const { item: { task }, depth } of nodes) {
    if (job && depth > job.depth) {
      if (test(task.id)) found.set(job.id, (found.get(job.id) ?? 0) + 1)
    } else job = closed.has(task.id) ? { id: task.id, depth } : null
  }
  return found
}
/**
 * Undated services form their own group, unless the list is ordered by entry (D42).
 * Steps stay with their job. A job without a service of its own goes where the
 * first of its steps does, as in the provider's order (D97).
 */
export function groupsOf<T extends Entry & { task: { completion: { serviceDate: string | null } | null } }>(nodes: Node<T>[], byEntry: boolean): { undated: boolean; ids: ReadonlySet<string> }[] {
  const groups = [new Set<string>(), new Set<string>()] as const
  let above: string[] = []
  let undated: boolean | null = null
  for (const { item: { task }, depth } of nodes) {
    if (depth === 0) undated = null
    above.push(task.id)
    if (task.completion) undated ??= !byEntry && task.completion.serviceDate === null
    if (undated === null) continue
    for (const id of above) groups[undated ? 1 : 0].add(id)
    above = []
  }
  return [{ undated: false, ids: groups[0] }, { undated: true, ids: groups[1] }].filter((g) => g.ids.size)
}

interface Closed {
  filters: string
  jobs: ReadonlySet<string>
}
const NONE: ReadonlySet<string> = new Set()
export type ClosedJobs = Store<Closed>
/**
 * Jobs the person has closed in one list. They are kept until the browser tab is
 * closed, because the place in the list is too (D94). New filters open everything again (D63).
 */
export function closedJobs(list: string): ClosedJobs {
  const key = `shipkeeper:closed:${list}`
  const store = new Store<Closed>(readClosed(key))
  store.subscribe(({ filters, jobs }) => sessionStorage.setItem(key, JSON.stringify({ filters, jobs: [...jobs] })))
  return store
}
function readClosed(key: string): Closed {
  try {
    const { filters, jobs } = JSON.parse(sessionStorage.getItem(key)!) as { filters: string; jobs: string[] }
    return { filters, jobs: new Set(jobs) }
  } catch {
    return { filters: '', jobs: NONE }
  }
}
export const closedFor = (state: Closed, filters: string) => (state.filters === filters ? state.jobs : NONE)
export function toggle(store: ClosedJobs, filters: string, id: string) {
  const jobs = new Set(closedFor(store.get(), filters))
  if (!jobs.delete(id)) jobs.add(id)
  store.set({ filters, jobs })
}
