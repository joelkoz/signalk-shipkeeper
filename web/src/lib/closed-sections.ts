// The sections that someone closed, by name. This browser remembers them for every
// record that has the section (D118).
import { Store } from './store'

const KEY = 'shipkeeper:closed-sections'
type Names = ReadonlySet<string>

/** Storage can be blocked, or hold anything. Everything is open then. */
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
  closed ? next.add(name) : next.delete(name)
  return next
}

export const closedSections = new Store<Names>(stored())
export function setClosed(name: string, closed: boolean) {
  closedSections.set(changed(closedSections.get(), name, closed))
  try {
    // Another tab may have closed others since. Those are kept, but don't move anything here.
    localStorage.setItem(KEY, JSON.stringify([...changed(stored(), name, closed)]))
  } catch {
    // It still holds until the page is loaded again.
  }
}
