// The sections that someone closed or opened, by name. This browser remembers them for
// every record that has the section (D118).
import { Store, useStore } from './store'

const KEY = 'shipkeeper:closed-sections'
type Names = ReadonlySet<string>
/** These start closed, and all others open. What is stored are the ones that are not as they started, so never move a name in or out. */
const START_CLOSED: Names = new Set(['settings/runs'])

/** Storage can be blocked, or hold anything. Everything is as it started then. */
function stored(): Names {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return new Set(Array.isArray(kept) ? kept.filter((name) => typeof name === 'string') : [])
  } catch {
    return new Set()
  }
}
function changed(names: Names, name: string, closed: boolean): Names {
  const next = new Set(names)
  closed === START_CLOSED.has(name) ? next.delete(name) : next.add(name)
  return next
}

const moved = new Store<Names>(stored())
export const isClosed = (name: string) => moved.get().has(name) !== START_CLOSED.has(name)
/** Always false for a section without a name, which cannot be closed. */
export function useClosed(name: string | undefined): boolean {
  useStore(moved)
  return name !== undefined && isClosed(name)
}
export function setClosed(name: string, closed: boolean) {
  moved.set(changed(moved.get(), name, closed))
  try {
    // Another tab may have closed others since. Those are kept, but don't move anything here.
    localStorage.setItem(KEY, JSON.stringify([...changed(stored(), name, closed)]))
  } catch {
    // It still holds until the page is loaded again.
  }
}
