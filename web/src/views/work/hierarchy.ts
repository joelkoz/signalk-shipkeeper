import type { TaskItem } from '../../api/types'
import { Store } from '../../lib/store'

export interface Node {
  item: TaskItem
  depth: number
  /** Rows directly under it, of those read so far. */
  children: number
}
/** Adds depth to the provider's order, where every parent comes before its steps. */
export function toNodes(items: TaskItem[]): Node[] {
  const nodes = new Map<string, Node>()
  for (const item of items) {
    const parent = nodes.get(item.task.parentTaskId ?? '')
    if (parent) parent.children++
    nodes.set(item.task.id, { item, depth: parent ? parent.depth + 1 : 0, children: 0 })
  }
  return [...nodes.values()]
}
/** Hides everything beneath a closed job. Counts come from the provider and never change here. */
export function visible(nodes: Node[], closed: ReadonlySet<string>): Node[] {
  let hiddenBelow = Infinity
  return nodes.filter(({ item, depth }) => {
    if (depth > hiddenBelow) return false
    hiddenBelow = closed.has(item.task.id) ? depth : Infinity
    return true
  })
}

interface Closed {
  filters: string
  jobs: ReadonlySet<string>
}
const NONE: ReadonlySet<string> = new Set()
/** Jobs the person has closed, kept while moving around the app. New filters open everything again (D63). */
export const closedJobs = new Store<Closed>({ filters: '', jobs: NONE })
export const closedFor = (state: Closed, filters: string) => (state.filters === filters ? state.jobs : NONE)
export function toggle(filters: string, id: string) {
  const jobs = new Set(closedFor(closedJobs.get(), filters))
  if (!jobs.delete(id)) jobs.add(id)
  closedJobs.set({ filters, jobs })
}
