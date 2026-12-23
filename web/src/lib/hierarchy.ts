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

/** Whether each job the person opened or closed is open. The rest are as the list starts them. */
type Chosen = ReadonlyMap<string, boolean>
/** What was chosen under each set of filters. */
type Folds = ReadonlyMap<string, Chosen>
const NONE: Chosen = new Map()
export type FoldStore = Store<Folds>
/**
 * What the person has opened and closed in one list. It is kept until the browser tab is
 * closed, because the place in the list is too (D94). Each set of filters has its own, so
 * a search never undoes what was opened before it (D97).
 */
export function foldsOf(list: string): FoldStore {
  const key = `shipkeeper:folds:${list}`
  const store = new Store<Folds>(readFolds(key))
  store.subscribe((folds) => sessionStorage.setItem(key, JSON.stringify([...folds].map(([filters, jobs]) => [filters, [...jobs]]))))
  return store
}
function readFolds(key: string): Folds {
  try {
    const kept = JSON.parse(sessionStorage.getItem(key)!) as [string, [string, boolean][]][]
    return new Map(kept.map(([filters, jobs]) => [filters, new Map(jobs)]))
  } catch {
    return new Map()
  }
}
/** The jobs that are closed now. One without steps has nothing to close. */
export function closedIn<T extends Entry>(nodes: Node<T>[], folds: Folds, filters: string, startClosed: boolean): ReadonlySet<string> {
  const jobs = folds.get(filters) ?? NONE
  return new Set(nodes.filter((n) => n.children > 0 && !(jobs.get(n.item.task.id) ?? !startClosed)).map((n) => n.item.task.id))
}
export function setOpen(store: FoldStore, filters: string, id: string, open: boolean) {
  const folds = store.get()
  store.set(new Map(folds).set(filters, new Map(folds.get(filters)).set(id, open)))
}
